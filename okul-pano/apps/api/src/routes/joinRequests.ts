import { schoolFullName, tokenSchema } from '@okulpano/shared';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { schoolGuard } from '../context.ts';
import { auditLogs, membershipRequests, memberships, ownerChanges, schools, teachers, userInvites, users } from '../db/schema.ts';
import { sha256 } from '../lib/crypto.ts';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/errors.ts';
import { objectOwnerChange } from '../lib/ownerChange.ts';
import { transferOwnership } from '../lib/ownership.ts';
import { PLATFORM_MEMBER_ERROR } from '../lib/platformAccount.ts';
import { tell } from '../lib/push.ts';
import { INVITE_PENDING } from './members.ts';
import { inviteRole, newInviteToken } from './signup.ts';

const answerSchema = tokenSchema.extend({ accept: z.boolean() });
const EXPIRED = 'Bağlantı geçersiz ya da süresi dolmuş.';

/**
 * E-postadaki onay bağlantıları (giriş gerekmez; bağlantı yalnızca kişinin kendi e-postasına gider):
 *  - var olan hesabı okula ekleme isteği: onayla ya da reddet
 *  - platformun istediği müdür değişikliği: okul müdürü itiraz eder
 */
export async function joinRequestRoutes(app: FastifyInstance) {
  const { db } = app.deps;
  const limit = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });

  async function loadJoin(token: string) {
    const [row] = await db
      .select({ request: membershipRequests, user: users, school: schools })
      .from(membershipRequests)
      .innerJoin(users, eq(users.id, membershipRequests.userId))
      .innerJoin(schools, eq(schools.id, membershipRequests.schoolId))
      .where(and(eq(membershipRequests.tokenHash, sha256(token)), gt(membershipRequests.expiresAt, new Date())));
    return row;
  }
  async function loadChange(token: string) {
    const [row] = await db
      .select({ change: ownerChanges, school: schools })
      .from(ownerChanges)
      .innerJoin(schools, eq(schools.id, ownerChanges.schoolId))
      .where(eq(ownerChanges.tokenHash, sha256(token)));
    return row;
  }

  app.get('/api/join/:token', limit(30), async (req) => {
    const { token } = parse(tokenSchema, req.params);
    const join = await loadJoin(token);
    if (join) {
      return {
        kind: 'join' as const,
        email: join.user.email,
        fullName: join.user.fullName,
        schoolName: schoolFullName(join.school.name, join.school.settings?.schoolType),
        role: inviteRole(join.request).label,
      };
    }
    const c = await loadChange(token);
    if (!c) throw notFound(EXPIRED);
    return {
      kind: 'owner-change' as const,
      schoolName: schoolFullName(c.school.name, c.school.settings?.schoolType),
      newOwner: c.change.fullName,
      effectiveAt: c.change.effectiveAt.toISOString(),
      objected: Boolean(c.change.objectedAt),
    };
  });

  app.post('/api/join/answer', limit(10), async (req) => {
    const { token, accept } = parse(answerSchema, req.body);
    const row = await loadJoin(token);
    if (!row) throw notFound(EXPIRED);
    const { request: r, user, school } = row;
    if (user.isSuperAdmin) throw badRequest(PLATFORM_MEMBER_ERROR);
    const schoolName = schoolFullName(school.name, school.settings?.schoolType);

    if (accept) {
      if (r.role === 'owner') {
        // Müdürlüğü devreden kişi bu arada müdür olmaktan çıktıysa istek geçersizdir
        const [by] = r.createdBy
          ? await db.select({ sa: users.isSuperAdmin, role: memberships.role }).from(users).leftJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.schoolId, r.schoolId))).where(eq(users.id, r.createdBy))
          : [];
        if (!by || !(by.sa || by.role === 'owner')) throw conflict('Bu devir isteği artık geçerli değil. Okuldan yeni istek göndermesini isteyin.');
        await transferOwnership(app.deps, {
          schoolId: r.schoolId,
          byUserId: r.createdBy,
          input: { email: user.email, fullName: user.fullName, keep: r.keep ?? 'admin' },
          byPlatform: by.sa,
          consented: true,
        });
      } else {
        if (r.teacherId) {
          const [taken] = await db.select({ id: memberships.id }).from(memberships).where(and(eq(memberships.schoolId, r.schoolId), eq(memberships.teacherId, r.teacherId)));
          if (taken) throw conflict('Kadrodaki kaydınız için bu okulda başka bir hesap açılmış. Okul yöneticinizle görüşün.');
        }
        await db
          .insert(memberships)
          .values({ userId: user.id, schoolId: r.schoolId, role: r.role, permissions: r.permissions, teacherId: r.teacherId, teacherLinkManual: Boolean(r.teacherId) })
          .onConflictDoNothing();
      }
    }
    await db.delete(membershipRequests).where(eq(membershipRequests.id, r.id));
    await db.insert(auditLogs).values({ schoolId: r.schoolId, userId: user.id, action: accept ? 'create' : 'delete', entity: 'Kullanıcı onayı', entityId: user.id, summary: `${user.fullName} okula eklenmeyi ${accept ? 'onayladı' : 'reddetti'}` });

    // İsteği gönderene sonuç (hâlâ okuldaysa; platform yöneticisine okuldaki işlem gösterilmez)
    const [sender] = r.createdBy ? await db.select({ id: memberships.userId }).from(memberships).where(and(eq(memberships.userId, r.createdBy), eq(memberships.schoolId, r.schoolId))) : [];
    if (sender) {
      const [t] = r.teacherId ? await db.select({ fullName: teachers.fullName }).from(teachers).where(eq(teachers.id, r.teacherId)) : [];
      const title = accept ? 'Ekleme isteği onaylandı' : 'Ekleme isteği reddedildi';
      await tell(app.deps, r.schoolId, [sender.id], {
        kind: 'enroll',
        title,
        body: `${t?.fullName ?? user.fullName} okula eklenmeyi ${accept ? 'onayladı; hesabını artık okulunuzda kullanabilir' : 'reddetti'}.`,
        to: '/kullanicilar',
        url: '/kullanicilar',
        push: { body: accept ? 'Bir kişi okula eklenmeyi onayladı.' : 'Bir kişi okula eklenmeyi reddetti.' },
      });
    }
    if (!accept) return { email: user.email, setPassword: null };

    // Kişinin eski, başkasında da duran şifre bağlantıları geçersiz olur. Şifresini hiç belirlememiş ya da başkasının
    // verdiği geçici şifreyi hâlâ kullanan kişi (e-postasının sahibi olduğu görüldü) burada kendi şifresini belirler.
    await db.delete(userInvites).where(and(eq(userInvites.userId, user.id), isNull(userInvites.usedAt)));
    const setPassword = user.passwordHash === INVITE_PENDING || user.mustChangePassword ? await newInviteToken(db, { userId: user.id, schoolId: r.schoolId, createdBy: null }) : null;
    return { email: user.email, schoolName, setPassword };
  });

  app.post('/api/join/object', limit(10), async (req) => {
    const { token } = parse(tokenSchema, req.body);
    const row = await loadChange(token);
    if (!row) throw notFound('Bağlantı geçersiz ya da değişiklik zaten uygulanmış.');
    await objectOwnerChange(app.deps, row.change.id, null);
    return { ok: true };
  });

  /** Panelde müdürün gördüğü şerit */
  app.get('/api/schools/:schoolId/owner-change', { preHandler: [app.authenticate, schoolGuard()] }, async (req) => {
    if (req.ctx.role !== 'owner' || req.ctx.isSupport) return { change: null };
    const [c] = await db.select().from(ownerChanges).where(and(eq(ownerChanges.schoolId, req.ctx.schoolId), isNull(ownerChanges.objectedAt)));
    return { change: c ? { newOwner: c.fullName, effectiveAt: c.effectiveAt.toISOString() } : null };
  });

  app.post('/api/schools/:schoolId/owner-change/object', { preHandler: [app.authenticate, schoolGuard()] }, async (req) => {
    if (req.ctx.role !== 'owner' || req.ctx.isSupport) throw forbidden('İtirazı yalnızca okul müdürü yapabilir.');
    const [c] = await db.select().from(ownerChanges).where(and(eq(ownerChanges.schoolId, req.ctx.schoolId), isNull(ownerChanges.objectedAt)));
    if (!c) throw notFound('Bekleyen bir müdür değişikliği yok.');
    await objectOwnerChange(app.deps, c.id, req.ctx.userId);
    return { ok: true };
  });
}
