import { relativeDayWord } from '@okulpano/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { accessUser, schoolGuard } from '../context.ts';
import { memberships, schools, screens, widgetTokens } from '../db/schema.ts';
import { randomToken, sha256 } from '../lib/crypto.ts';
import { forbidden, unauthorized } from '../lib/errors.ts';
import { activeCoverDate, coverDay } from './covers.ts';

/*
 * Telefonun ana ekranındaki "Okul durumu" widget'ı (okul müdürü ve müdür yardımcısı). Widget uygulama açık değilken
 * 30 dakikada bir sunucudan okur; bunun için oturum anahtarı değil, yalnızca bu özeti okuyabilen ayrı bir anahtar
 * kullanılır. Özet yalnızca sayıdır: kişi adı, ders ya da sınıf bilgisi yoktur (ekranı başkası görebilir).
 * Anahtar oturuma bağlıdır: çıkış yapılınca ya da oturum silinince anahtar da silinir.
 */

const HEADER = 'x-widget-token';
const ROLES = new Set(['owner', 'admin']);

export async function widgetRoutes(app: FastifyInstance) {
  const deps = app.deps;
  const { db, bus } = deps;

  /** Widget anahtarı: aynı oturum ve okul için öncekinin yerine yenisi verilir */
  app.post('/api/schools/:schoolId/widget-token', { preHandler: [app.authenticate, schoolGuard()], config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const user = accessUser(req);
    if (!user.sid) throw unauthorized();
    if (req.ctx.isSupport || !ROLES.has(req.ctx.role)) throw forbidden('Okul durumu widget\'ı yalnızca okul müdürü ve müdür yardımcısı içindir.');
    const token = randomToken('wgt');
    await db.delete(widgetTokens).where(and(eq(widgetTokens.sessionId, user.sid), eq(widgetTokens.schoolId, req.ctx.schoolId)));
    await db.insert(widgetTokens).values({ userId: user.sub, schoolId: req.ctx.schoolId, sessionId: user.sid, tokenHash: sha256(token) });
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
    const [row] = await db.select().from(widgetTokens).where(eq(widgetTokens.tokenHash, sha256(token)));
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
}

function headerToken(req: FastifyRequest): string | null {
  const v = req.headers[HEADER];
  return typeof v === 'string' && v.startsWith('wgt') && v.length < 200 ? v : null;
}
