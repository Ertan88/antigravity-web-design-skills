import { schoolFullName, type OwnershipTransferInput } from '@okulpano/shared';
import { and, eq, isNull, lte } from 'drizzle-orm';
import type { AppDeps } from '../context.ts';
import { auditLogs, memberships, ownerChanges, schools, users } from '../db/schema.ts';
import { INVITE_PENDING } from '../routes/members.ts';
import { addToInbox } from '../routes/notifications.ts';
import { randomToken, sha256 } from './crypto.ts';
import { badRequest, conflict, HttpError, notFound } from './errors.ts';
import { mailConfigured, trySendMail } from './mailer.ts';
import { needsConsent } from './joinRequest.ts';
import { transferOwnership, type TransferOutcome } from './ownership.ts';
import { PLATFORM_MEMBER_ERROR } from './platformAccount.ts';
import { tell } from './push.ts';

/** Platformun istediği müdür değişikliği bu kadar bekler; okul müdürü bu sürede itiraz edebilir */
export const OWNER_CHANGE_WAIT_MS = 48 * 3600_000;

const when = (d: Date, timeZone: string) => new Intl.DateTimeFormat('tr-TR', { timeZone, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);

/**
 * Platform yöneticisi müdürü değiştirmek ister. Hesabını kullanan bir müdür varsa hemen değişmez: müdüre bildirim ve
 * e-posta gider, 48 saat beklenir. Müdürü olmayan ya da müdürü davetini hiç açmamış okulda beklenecek kimse yoktur.
 */
export async function requestOwnerChange(
  deps: AppDeps,
  opts: { schoolId: string; byUserId: string; input: OwnershipTransferInput },
): Promise<TransferOutcome & { effectiveAt: string | null }> {
  const { db, env } = deps;
  const { schoolId, input } = opts;
  const [school] = await db.select().from(schools).where(eq(schools.id, schoolId));
  if (!school) throw notFound('Okul bulunamadı.');
  const email = input.email!.toLowerCase();
  const current = await db
    .select({ id: users.id, email: users.email, fullName: users.fullName, passwordHash: users.passwordHash })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.schoolId, schoolId), eq(memberships.role, 'owner')));
  if (current.some((o) => o.email === email)) throw conflict('Bu kişi zaten okul müdürü.');
  const [target] = await db.select().from(users).where(eq(users.email, email));
  if (target?.isSuperAdmin) throw badRequest(PLATFORM_MEMBER_ERROR);

  const active = current.filter((o) => o.passwordHash !== INVITE_PENDING);
  if (!active.length) {
    await db.delete(ownerChanges).where(eq(ownerChanges.schoolId, schoolId));
    return { ...(await transferOwnership(deps, { ...opts, byPlatform: true })), effectiveAt: null };
  }
  if (target && !mailConfigured(env) && (await needsConsent(db, target))) {
    const [m] = await db.select({ id: memberships.id }).from(memberships).where(and(eq(memberships.userId, target.id), eq(memberships.schoolId, schoolId)));
    if (!m) throw badRequest('Bu kişinin Okulyayın hesabı var; kendi onayı gerekir. Onay e-postası için önce e-posta ayarını yapın.');
  }

  const token = randomToken('oc');
  const effectiveAt = new Date(Date.now() + OWNER_CHANGE_WAIT_MS);
  const row = { email, fullName: input.fullName!, keep: input.keep, tokenHash: sha256(token), requestedBy: opts.byUserId, effectiveAt, objectedAt: null, createdAt: new Date() };
  // Yeni istek öncekinin yerine geçer; süre baştan başlar
  await db.insert(ownerChanges).values({ ...row, schoolId }).onConflictDoUpdate({ target: ownerChanges.schoolId, set: row });
  await db.insert(auditLogs).values({
    schoolId,
    userId: opts.byUserId,
    action: 'update',
    entity: 'Okul müdürlüğü',
    summary: `Platform yöneticisi müdür değişikliği istedi: ${input.fullName} (${when(effectiveAt, school.timezone)} tarihinde geçerli olur)`.slice(0, 200),
  });
  const name = schoolFullName(school.name, school.settings?.schoolType);
  const title = 'Okul müdürü değiştirilmek isteniyor';
  const keep = input.keep === 'leave' ? 'Siz okuldan çıkarsınız; hesabınız silinmez.' : 'Siz müdür yardımcısı olarak kalırsınız.';
  await tell(
    deps,
    schoolId,
    active.map((o) => o.id),
    {
      kind: 'owner',
      title,
      body: `Platform yöneticisi ${name} müdürünü ${input.fullName} olarak değiştirmek istiyor. İtiraz etmezseniz değişiklik ${when(effectiveAt, school.timezone)} tarihinde geçerli olur. ${keep} İtiraz için web paneli açın ya da e-postanızdaki bağlantıyı kullanın.`,
      to: '/',
      url: '/',
      push: { body: `İtiraz etmezseniz değişiklik ${when(effectiveAt, school.timezone)} tarihinde geçerli olur. Ayrıntı bildirim kutunuzda.` },
    },
  );
  for (const o of active) {
    await trySendMail(env, {
      to: o.email,
      subject: `${name} · ${title}`,
      text: [
        `Merhaba ${o.fullName},`,
        '',
        `Platform yöneticisi ${name} müdürünü ${input.fullName} (${email}) olarak değiştirmek istiyor.`,
        `İtiraz etmezseniz değişiklik ${when(effectiveAt, school.timezone)} tarihinde geçerli olur. ${keep}`,
        '',
        'Bu değişikliği kabul etmiyorsanız bağlantıyı açıp itiraz edin:',
        `${env.PUBLIC_URL.replace(/\/$/, '')}/admin/davet?token=${encodeURIComponent(token)}`,
        '',
      ].join('\n'),
    });
  }
  return { newOwner: { fullName: input.fullName!, email }, invite: null, awaitingConsent: false, effectiveAt: effectiveAt.toISOString() };
}

/** Müdürün itirazı: değişiklik uygulanmaz, platform yöneticilerine bildirilir */
export async function objectOwnerChange(deps: AppDeps, changeId: string, userId: string | null): Promise<void> {
  const { db } = deps;
  const [c] = await db.update(ownerChanges).set({ objectedAt: new Date() }).where(and(eq(ownerChanges.id, changeId), isNull(ownerChanges.objectedAt))).returning();
  if (!c) return;
  const [school] = await db.select().from(schools).where(eq(schools.id, c.schoolId));
  await db.insert(auditLogs).values({ schoolId: c.schoolId, userId, action: 'update', entity: 'Okul müdürlüğü', summary: 'Müdür değişikliğine itiraz edildi; müdür değişmedi' });
  const admins = (await db.select({ id: users.id }).from(users).where(eq(users.isSuperAdmin, true))).map((a) => a.id);
  await addToInbox(db, admins, {
    key: `owner-objection:${c.id}:${c.createdAt.getTime()}`,
    kind: 'owner',
    title: 'Müdür değişikliğine itiraz edildi',
    body: `${school ? schoolFullName(school.name, school.settings?.schoolType) : 'Okul'} müdürü değişikliğe itiraz etti. Müdür değişmedi.`,
    to: '/platform',
  });
}

/** Süresi dolan ve itiraz edilmeyen değişiklikler geçerli olur */
export async function runOwnerChanges(deps: AppDeps, now = new Date()): Promise<number> {
  const { db } = deps;
  const due = await db.select().from(ownerChanges).where(and(isNull(ownerChanges.objectedAt), lte(ownerChanges.effectiveAt, now)));
  let done = 0;
  for (const c of due) {
    // Bu sırada gelen itiraz ya da yeni istek kazansın: satır, okunduğu hâliyle duruyorsa alınır
    const [mine] = await db.delete(ownerChanges).where(and(eq(ownerChanges.id, c.id), isNull(ownerChanges.objectedAt), lte(ownerChanges.effectiveAt, now))).returning();
    if (!mine) continue;
    try {
      const input = { email: mine.email, fullName: mine.fullName, keep: mine.keep };
      await transferOwnership(deps, { schoolId: mine.schoolId, byUserId: mine.requestedBy, input, byPlatform: true });
      done++;
    } catch (err) {
      // Kişi bu arada müdür olmuşsa yapılacak iş kalmamıştır; diğer hatalarda (ör. e-posta gitmedi) sonra yeniden denenir
      if (!(err instanceof HttpError && err.statusCode === 409)) {
        await db.insert(ownerChanges).values(mine).onConflictDoNothing();
        console.warn('Müdür değişikliği uygulanamadı, yeniden denenecek:', (err as Error).message);
      }
    }
  }
  return done;
}
