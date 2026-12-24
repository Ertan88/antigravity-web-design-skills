import { schoolFullName } from '@okulpano/shared';
import { and, count, eq } from 'drizzle-orm';
import type { AppDeps } from '../context.ts';
import { membershipRequests, memberships, users } from '../db/schema.ts';
import { INVITE_PENDING } from '../routes/members.ts';
import { INVITE_TTL_MS, inviteRole } from '../routes/signup.ts';
import { randomToken, sha256 } from './crypto.ts';
import { badRequest } from './errors.ts';
import { trySendMail } from './mailer.ts';

type User = typeof users.$inferSelect;
type Db = Pick<AppDeps['db'], 'select'>;

export const membershipCount = async (db: Db, userId: string) => (await db.select({ n: count() }).from(memberships).where(eq(memberships.userId, userId)))[0]!.n;

/**
 * Var olan hesap okula ancak kişinin kendi onayıyla eklenir. Hiç kullanılmamış (şifresi belirlenmemiş) ve hiçbir okula
 * bağlı olmayan hesap yeni hesap sayılır.
 */
export const needsConsent = async (db: Db, user: User) => user.passwordHash !== INVITE_PENDING || (await membershipCount(db, user.id)) > 0;

/** Okul bu hesabın şifresini kendisi sıfırlayabilir mi: hesabı bu okul açmış ve kişi başka okula bağlı değil */
export async function schoolControls(db: Db, userId: string, schoolId: string): Promise<boolean> {
  const [u] = await db.select({ openedBy: users.openedBySchoolId, sa: users.isSuperAdmin }).from(users).where(eq(users.id, userId));
  return Boolean(u && !u.sa && u.openedBy === schoolId && (await membershipCount(db, userId)) === 1);
}

/**
 * Onay isteği: kişinin kendi e-postasına bağlantı gider, üyelik onaydan sonra açılır. Bağlantı isteyene hiçbir zaman
 * gösterilmez (yoksa kişinin yerine kendisi onaylayabilir); e-posta gitmezse istek açılmaz.
 */
export async function requestJoin(
  deps: AppDeps,
  opts: {
    user: Pick<User, 'id' | 'email' | 'fullName'>;
    schoolId: string;
    school: { name: string; settings?: { schoolType?: string | null } | null };
    role: 'owner' | 'admin' | 'editor';
    permissions?: string[];
    teacherId?: string | null;
    keep?: 'admin' | 'leave';
    createdBy: string | null;
  },
): Promise<void> {
  const token = randomToken('jr');
  const name = schoolFullName(opts.school.name, opts.school.settings?.schoolType);
  const role = inviteRole({ role: opts.role, permissions: opts.permissions, teacherId: opts.teacherId }).label;
  const row = {
    role: opts.role,
    permissions: opts.permissions ?? [],
    teacherId: opts.teacherId ?? null,
    keep: opts.keep ?? null,
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    createdBy: opts.createdBy,
  };
  await deps.db
    .insert(membershipRequests)
    .values({ ...row, userId: opts.user.id, schoolId: opts.schoolId })
    .onConflictDoUpdate({ target: [membershipRequests.userId, membershipRequests.schoolId], set: row });
  const sent = await trySendMail(deps.env, {
    to: opts.user.email,
    subject: `${name} · Okulyayın onayı`,
    text: [
      `Merhaba ${opts.user.fullName},`,
      '',
      `${name} idaresi sizi Okulyayın'a ${role} olarak eklemek istiyor. Onayınız olmadan eklenmezsiniz.`,
      '',
      'Onaylamak ya da reddetmek için bağlantıyı açın (7 gün geçerli):',
      `${deps.env.PUBLIC_URL.replace(/\/$/, '')}/admin/davet?token=${encodeURIComponent(token)}`,
      '',
      'Bu okulu tanımıyorsanız e-postayı yok sayabilirsiniz; hesabınızda hiçbir şey değişmez.',
      '',
    ].join('\n'),
  });
  if (!sent) {
    await deps.db.delete(membershipRequests).where(and(eq(membershipRequests.userId, opts.user.id), eq(membershipRequests.schoolId, opts.schoolId)));
    throw badRequest(
      `Bu e-postanın Okulyayın hesabı var; okula yalnızca kişinin kendi onayıyla eklenir, ancak onay e-postası gönderilemedi.${opts.teacherId ? ' Öğretmene giriş kodu verin; kendi şifresiyle katılır.' : ' Daha sonra yeniden deneyin.'}`,
    );
  }
}
