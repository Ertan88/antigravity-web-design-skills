import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { membershipEnd, planStatus, PURGE_WARN_DAYS, purgeDateFor, schoolFullName, trialStatus } from '@okulpano/shared';
import { and, eq, inArray, isNotNull, lte } from 'drizzle-orm';
import type { AppDeps } from '../context.ts';
import { memberships, schools, users } from '../db/schema.ts';
import { trySendMail } from './mailer.ts';

/*
 * Üyeliği biten okulun verileri kendiliğinden silinir: denemesi dolan ya da aboneliği kapatılan okulda 30 gün sonra,
 * ücretli paketi dolan okulda 31 Ekim'de (purgeDateFor).
 * Süre, okul müdürüne haber e-postası gidince başlar; silinmeden en az 7 gün önce bir hatırlatma daha gider. Haber
 * verilemeyen okul silinmez: e-posta her saat yeniden denenir. Üyelik yeniden başlarsa tarih kalkar (schools.ts).
 */

const DAY = 86400_000;
const dayText = (d: Date) => new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Istanbul' }).format(d);

type School = typeof schools.$inferSelect;

/**
 * Okulu bütün verileri ve dosyalarıyla siler; başka okulda üyeliği kalmayan hesaplar da silinir. `dueBefore` verilirse
 * yalnızca silme tarihi hâlâ geçmişse siler (o sırada abonelik yeniden açıldıysa dokunmaz). Silinmediyse null.
 */
export async function deleteSchool({ db, env, bus }: AppDeps, id: string, dueBefore?: Date): Promise<{ removedUsers: number } | null> {
  const memberIds = (await db.select({ userId: memberships.userId }).from(memberships).where(eq(memberships.schoolId, id))).map((m) => m.userId);
  // Okula bağlı her şey (öğretmenler, öğrenciler, duyurular, görseller, kayıtlar…) yabancı anahtarla birlikte silinir
  const gone = await db
    .delete(schools)
    .where(dueBefore ? and(eq(schools.id, id), lte(schools.purgeAt, dueBefore), isNotNull(schools.purgeWarnedAt)) : eq(schools.id, id))
    .returning({ id: schools.id });
  if (!gone.length) return null;
  let removedUsers = 0;
  if (memberIds.length) {
    const still = new Set((await db.select({ userId: memberships.userId }).from(memberships).where(inArray(memberships.userId, memberIds))).map((m) => m.userId));
    const orphans = (await db.select({ id: users.id, sa: users.isSuperAdmin }).from(users).where(inArray(users.id, memberIds))).filter((u) => !u.sa && !still.has(u.id));
    if (orphans.length) {
      await db.delete(users).where(inArray(users.id, orphans.map((u) => u.id)));
      removedUsers = orphans.length;
    }
  }
  await rm(join(resolve(env.UPLOAD_DIR), id), { recursive: true, force: true });
  // Bu okulun panoları yeniden yüklenip eşleştirme ekranına düşer
  bus.publish(id, { type: 'command', command: 'reload', screenId: null });
  return { removedUsers };
}

/** Müdürlere haber verir; en az birine gittiyse (ya da haber verilecek kimse yoksa) true */
async function tellOwners(deps: AppDeps, s: School, subject: (school: string) => string, body: (school: string) => string): Promise<boolean> {
  const school = schoolFullName(s.name, s.settings?.schoolType);
  const owners = await deps.db
    .select({ email: users.email, fullName: users.fullName })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.schoolId, s.id), eq(memberships.role, 'owner')));
  if (!owners.length) return true;
  let sent = false;
  for (const o of owners) {
    const ok = await sendPurgeMail(deps, { to: o.email, subject: subject(school), text: `Merhaba ${o.fullName},\n\n${body(school)}\n` });
    sent ||= ok;
  }
  return sent;
}

type Mail = Parameters<typeof trySendMail>[1];
let sender = (deps: AppDeps, msg: Mail) => trySendMail(deps.env, msg);
const sendPurgeMail = (deps: AppDeps, msg: Mail) => sender(deps, msg);
/** Testte e-posta gönderimi yerine geçer */
export function setPurgeMailer(fn: typeof sender) {
  sender = fn;
}

/** Sunucu saatte bir çalıştırır. Bir okuldaki hata ötekileri durdurmaz. */
export async function runSchoolPurge(deps: AppDeps, now = Date.now()): Promise<{ scheduled: number; warned: number; deleted: number }> {
  const { db } = deps;
  const done = { scheduled: 0, warned: 0, deleted: 0 };
  for (const s of await db.select().from(schools)) {
    try {
      const end = membershipEnd(s, now);
      if (!end) {
        if (s.purgeAt || s.purgeWarnedAt) await db.update(schools).set({ purgeAt: null, purgeWarnedAt: null }).where(eq(schools.id, s.id));
        continue;
      }
      // Panelden dışa aktarma yalnızca deneme ya da paket süresi dolunca açık kalır; kapatılan abonelikte panele girilemez
      const keep =
        end !== 'closed'
          ? 'O tarihe kadar verilerinizi panelden dışa aktarabilirsiniz. Üyeliğinizi sürdürürseniz hiçbir şey silinmez; bunun için bize yazın.'
          : 'Verilerinizi almak ya da devam etmek isterseniz o tarihten önce bize yazın.';
      if (!s.purgeAt) {
        // Panolar ve tahtalar üyeliğin bittiğini hemen öğrenir
        deps.bus.contentChanged(s.id);
        const at = purgeDateFor(s, now);
        const ended = (trialStatus(s, now) ?? planStatus(s, now))?.endsAt;
        const ok = await tellOwners(
          deps,
          s,
          (n) => (end !== 'closed' ? `${n} · Okulyayın ${end === 'plan' ? 'abonelik' : 'deneme'} süreniz doldu` : `${n} · Okulyayın aboneliği kapatıldı`),
          (n) =>
            (end !== 'closed'
              ? `${n} için Okulyayın ${end === 'plan' ? 'abonelik' : 'deneme'} süresi ${dayText(new Date(ended!))} tarihinde doldu. Panel salt okunur, panolarda içerik gösterilmiyor, akıllı tahtalar kilitlenmiyor.`
              : `${n} için Okulyayın aboneliği kapatıldı. Panolar ve panel girişi durdu, akıllı tahtalar kilitlenmiyor.`) + `\n\nOkulunuzun bütün verileri ${dayText(at)} tarihinde kalıcı olarak silinecek. ${keep}`,
        );
        if (!ok) continue;
        await db.update(schools).set({ purgeAt: at, purgeWarnedAt: null }).where(eq(schools.id, s.id));
        done.scheduled++;
      } else if (!s.purgeWarnedAt) {
        if (s.purgeAt.getTime() - now > PURGE_WARN_DAYS * DAY) continue;
        // Hatırlatma geciktiyse (sunucu kapalıydı, e-posta gitmedi) silme de ertelenir: arada her zaman en az 7 gün olur
        const at = new Date(Math.max(s.purgeAt.getTime(), now + PURGE_WARN_DAYS * DAY));
        const ok = await tellOwners(
          deps,
          s,
          (n) => `${n} · Verilerinizin silinmesine ${PURGE_WARN_DAYS} gün kaldı`,
          (n) => `${n} için Okulyayın'daki bütün veriler ${dayText(at)} tarihinde kalıcı olarak silinecek ve geri getirilemeyecek. ${keep}`,
        );
        if (!ok) continue;
        await db.update(schools).set({ purgeAt: at, purgeWarnedAt: new Date(now) }).where(and(eq(schools.id, s.id), isNotNull(schools.purgeAt)));
        done.warned++;
      } else if (s.purgeAt.getTime() <= now) {
        const r = await deleteSchool(deps, s.id, new Date(now));
        if (!r) continue;
        done.deleted++;
        console.warn(`[üyelik] ${s.id} kimlikli okulun üyeliği bitti; verileri silindi (${r.removedUsers} hesap)`);
      }
    } catch (err) {
      console.error(`[üyelik] ${s.id} kimlikli okul için silme adımı tamamlanamadı:`, err instanceof Error ? err.message : err);
    }
  }
  return done;
}
