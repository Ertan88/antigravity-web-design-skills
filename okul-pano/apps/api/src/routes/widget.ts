import { classDisplayName, mainClassProgram, relativeDayWord } from '@okulpano/shared';
import { widgetDays } from '@okulpano/shared/widgetLessons';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { accessUser, schoolGuard } from '../context.ts';
import { classGroups, memberships, schools, screens, widgetTokens } from '../db/schema.ts';
import { randomToken, sha256 } from '../lib/crypto.ts';
import { forbidden, parse, unauthorized } from '../lib/errors.ts';
import { activeCoverDate, coverDay } from './covers.ts';
import { meToday } from './me.ts';

/*
 * Telefonun ana ekranındaki "Okul durumu" widget'ı (okul müdürü ve müdür yardımcısı). Widget uygulama açık değilken
 * 30 dakikada bir sunucudan okur; bunun için oturum anahtarı değil, yalnızca bu özeti okuyabilen ayrı bir anahtar
 * kullanılır. Özet yalnızca sayıdır: kişi adı, ders ya da sınıf bilgisi yoktur (ekranı başkası görebilir).
 * Anahtar oturuma bağlıdır: çıkış yapılınca ya da oturum silinince anahtar da silinir.
 *
 * "Bugünkü derslerim" widget'ı (öğretmen) de aynı yolla kendisi yenilenir: anahtarın türü `lessons`tır ve yalnızca
 * anahtar sahibinin kendi derslerini ve nöbet yerini okur (görev dersinde izinli öğretmenin adı yoktur).
 */

const HEADER = 'x-widget-token';
const ROLES = new Set(['owner', 'admin']);

export async function widgetRoutes(app: FastifyInstance) {
  const deps = app.deps;
  const { db, bus } = deps;

  /** Widget anahtarı: aynı oturum, okul ve tür için öncekinin yerine yenisi verilir */
  app.post('/api/schools/:schoolId/widget-token', { preHandler: [app.authenticate, schoolGuard()], config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const user = accessUser(req);
    if (!user.sid) throw unauthorized();
    const { kind } = parse(tokenBody, req.body ?? {});
    if (kind === 'status' && (req.ctx.isSupport || !ROLES.has(req.ctx.role))) throw forbidden('Okul durumu widget\'ı yalnızca okul müdürü ve müdür yardımcısı içindir.');
    if (kind === 'lessons' && (req.ctx.isSupport || !req.ctx.teacherId)) throw forbidden('Derslerim widget\'ı yalnızca ders programında adı olan öğretmenler içindir.');
    const token = randomToken('wgt');
    await db
      .delete(widgetTokens)
      .where(and(eq(widgetTokens.sessionId, user.sid), eq(widgetTokens.schoolId, req.ctx.schoolId), eq(widgetTokens.kind, kind)));
    await db.insert(widgetTokens).values({ userId: user.sub, schoolId: req.ctx.schoolId, sessionId: user.sid, tokenHash: sha256(token), kind });
    return { token };
  });

  /** Anahtarı bırak (widget kaldırıldı ya da başka okula geçildi) */
  app.delete('/api/widget/token', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const token = headerToken(req);
    if (token) await db.delete(widgetTokens).where(eq(widgetTokens.tokenHash, sha256(token)));
    return reply.status(204).send();
  });

  /** Okul durumu: izinli öğretmen, boş ders, boş nöbet yeri, kapalı pano sayıları */
  app.get('/api/widget/summary', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const token = headerToken(req);
    if (!token) throw unauthorized();
    const [row] = await db.select().from(widgetTokens).where(and(eq(widgetTokens.tokenHash, sha256(token)), eq(widgetTokens.kind, 'status')));
    if (!row) throw unauthorized();
    // Üyelik ve rol her okumada yeniden denetlenir: görevden alınan kişinin widget'ı hemen kapanır
    const [[m], [school]] = await Promise.all([
      db
        .select({ role: memberships.role })
        .from(memberships)
        .where(and(eq(memberships.userId, row.userId), eq(memberships.schoolId, row.schoolId))),
      db.select().from(schools).where(eq(schools.id, row.schoolId)),
    ]);
    if (!m || !ROLES.has(m.role) || !school?.isActive) {
      await db.delete(widgetTokens).where(eq(widgetTokens.id, row.id));
      throw unauthorized();
    }
    const active = await activeCoverDate(db, school);
    const [day, screenRows] = await Promise.all([
      coverDay(deps, school, active.date, active.today),
      db.select({ id: screens.id }).from(screens).where(eq(screens.schoolId, school.id)),
    ]);
    await db.update(widgetTokens).set({ lastUsedAt: new Date() }).where(eq(widgetTokens.id, row.id));
    return {
      date: day.date,
      /** "Bugün", "Yarın" ya da gün adı */
      dayWord: relativeDayWord(day.date, day.today),
      holiday: day.holiday,
      emergency: Boolean(school.emergency),
      absent: day.holiday ? 0 : day.absent.length,
      openLessons: day.holiday ? 0 : day.lessons.filter((l) => !l.cover).length,
      openDuties: day.holiday ? 0 : day.duties.filter((d) => !d.substitute).length,
      screensOffline: screenRows.filter((s) => !bus.isOnline(s.id)).length,
      screensTotal: screenRows.length,
      updatedAt: new Date().toISOString(),
    };
  });

  /** Bugünkü derslerim: önümüzdeki günlerin dersleri (art arda aynı ders tek blok) ve nöbet yeri */
  app.get('/api/widget/lessons', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const token = headerToken(req);
    if (!token) throw unauthorized();
    const [row] = await db.select().from(widgetTokens).where(and(eq(widgetTokens.tokenHash, sha256(token)), eq(widgetTokens.kind, 'lessons')));
    if (!row) throw unauthorized();
    // Üyelik her okumada yeniden denetlenir: okuldan çıkarılan ya da programdan adı kaldırılan kişinin widget'ı kapanır
    const [[m], [school]] = await Promise.all([
      db
        .select({ teacherId: memberships.teacherId })
        .from(memberships)
        .where(and(eq(memberships.userId, row.userId), eq(memberships.schoolId, row.schoolId))),
      db.select().from(schools).where(eq(schools.id, row.schoolId)),
    ]);
    if (!m?.teacherId || !school?.isActive) {
      await db.delete(widgetTokens).where(eq(widgetTokens.id, row.id));
      throw unauthorized();
    }
    const [data, classRows] = await Promise.all([
      meToday(db, school, m.teacherId),
      db.select({ name: classGroups.name }).from(classGroups).where(eq(classGroups.schoolId, school.id)),
    ]);
    const main = mainClassProgram(classRows.map((c) => c.name));
    const days = widgetDays(
      data,
      {
        schedules: data.bellSchedules,
        holidays: data.holidays,
        halfDays: data.halfDays,
        halfDayEnd: data.halfDayEnd,
        lessonCounts: data.lessonCounts,
        bellClasses: data.bellClasses,
        overrides: data.bellOverrides,
        dualShift: data.dualShift,
      },
      (name) => classDisplayName(name, main),
    );
    await db.update(widgetTokens).set({ lastUsedAt: new Date() }).where(eq(widgetTokens.id, row.id));
    return { tz: data.timezone, days, updatedAt: new Date().toISOString() };
  });
}

const tokenBody = z.object({ kind: z.enum(['status', 'lessons']).default('status') });

function headerToken(req: FastifyRequest): string | null {
  const v = req.headers[HEADER];
  return typeof v === 'string' && v.startsWith('wgt') && v.length < 200 ? v : null;
}
