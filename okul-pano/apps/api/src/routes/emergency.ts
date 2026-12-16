import { EMERGENCY_INFO, emergencySchema, schoolFullName } from '@okulpano/shared';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { audit, schoolGuard } from '../context.ts';
import { boards, schools, screens, users } from '../db/schema.ts';
import { boardHub } from '../lib/boards.ts';
import { parse } from '../lib/errors.ts';
import { schoolMembers, tell } from '../lib/push.ts';

/**
 * Acil durum modu: başlatılınca okulun bütün panoları anında (SSE) tam ekran kırmızı uyarıya geçer,
 * bitirilene kadar da öyle kalır. Paneldeki herkes uyarının yayında olduğunu görür.
 */
export async function emergencyRoutes(app: FastifyInstance) {
  const { db, bus } = app.deps;
  const base = '/api/schools/:schoolId/emergency';
  const manage = { preHandler: [app.authenticate, schoolGuard('emergency.manage')] };

  app.get(base, { preHandler: [app.authenticate, schoolGuard()] }, async (req) => req.ctx.school.emergency ?? null);

  app.post(base, manage, async (req) => {
    const body = parse(emergencySchema, req.body);
    const [user] = await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, req.ctx.userId));
    const emergency = {
      type: body.type,
      message: body.message?.trim() || null,
      sound: body.sound,
      startedAt: new Date().toISOString(),
      startedBy: user?.fullName ?? null,
    };
    await db.update(schools).set({ emergency }).where(eq(schools.id, req.ctx.schoolId));
    await audit(req, 'publish', 'Acil durum', req.ctx.schoolId, EMERGENCY_INFO[body.type].label);
    bus.contentChanged(req.ctx.schoolId);
    // Okuldaki herkesin telefonuna: uyarıyı başlatan hariç
    await tell(app.deps, req.ctx.schoolId, (await schoolMembers(app.deps, req.ctx.schoolId)).filter((id) => id !== req.ctx.userId), {
      kind: 'emergency',
      title: `ACİL DURUM: ${EMERGENCY_INFO[body.type].label}`,
      body: emergency.message ?? `${schoolFullName(req.ctx.school.name, req.ctx.school.settings?.schoolType)} panolarında acil durum uyarısı başlatıldı.`,
      to: '/',
      url: '/acil',
    });
    // Ulaşılan panolar ve tahtalar (KURALLAR 3.8): bağlı olmayanlar bağlanınca uyarıyı gösterir
    const scr = await db.select({ id: screens.id }).from(screens).where(and(eq(screens.schoolId, req.ctx.schoolId), isNotNull(screens.tokenHash)));
    const brd = await db.select({ id: boards.id }).from(boards).where(and(eq(boards.schoolId, req.ctx.schoolId), isNotNull(boards.tokenHash)));
    const reach = {
      screens: { total: scr.length, online: scr.filter((x) => app.deps.bus.isOnline(x.id)).length },
      boards: { total: brd.length, online: brd.filter((x) => boardHub.isOnline(x.id)).length },
    };
    return { ...emergency, reach };
  });

  app.delete(base, manage, async (req) => {
    const prev = req.ctx.school.emergency;
    await db.update(schools).set({ emergency: null }).where(eq(schools.id, req.ctx.schoolId));
    if (prev) await audit(req, 'unpublish', 'Acil durum', req.ctx.schoolId, EMERGENCY_INFO[prev.type].label);
    bus.contentChanged(req.ctx.schoolId);
    return null;
  });
}
