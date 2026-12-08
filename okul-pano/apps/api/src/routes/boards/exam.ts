import { EXAM_KINDS } from '@okulpano/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { boardEvents, boards, examSchedule, schools, users } from '../../db/schema.ts';
import { activeExam, boardDay, boardHub, EXAM_MAX_MIN, periodNow, todayAt, type Board } from '../../lib/boards.ts';
import { badRequest, forbidden, parse } from '../../lib/errors.ts';
import type { Ctx } from './context.ts';

export function examRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, nowFor, base, member, isAdmin, loadBoard, canStartExam } = ctx;

  const examSchema = z.object({
    minutes: z.number().int().min(1).max(EXAM_MAX_MIN).optional(),
    /** Dersin bitiş ziline kadar */
    toBell: z.boolean().optional(),
    title: z.string().trim().max(80).nullable().optional(),
    note: z.string().trim().max(140).nullable().optional(),
    endNote: z.string().trim().max(140).nullable().optional(),
  });










  /** Değiştirme ve bitirme: sınavı başlatan, idare, bugünün nöbetçisi */
  async function canManageExam(req: FastifyRequest, b: Board) {
    if (isAdmin(req) || (b.exam?.byUserId && b.exam.byUserId === req.ctx.userId)) return true;
    const day = await boardDay(db, req.ctx.school as typeof schools.$inferSelect, b, nowFor(req));
    return Boolean(req.ctx.teacherId && day.dutyTeacherIds.includes(req.ctx.teacherId));
  }

  const examMessage = (b: Board, now: Date) => boardHub.send(b.id, { type: 'exam', exam: activeExam(b, now) });

  /** Sayacın durumu ve bugünkü sınav takviminden ad önerileri (tahtanın sınıfı) */
  app.get(`${base}/:id/exam`, member, async (req) => {
    const b = await loadBoard(req);
    const school = req.ctx.school as typeof schools.$inferSelect;
    const now = nowFor(req);
    const day = await boardDay(db, school, b, now);
    const rows = b.classGroupId
      ? await db
          .select({ subject: examSchedule.subject, kind: examSchedule.kind, periodNo: examSchedule.periodNo })
          .from(examSchedule)
          .where(and(eq(examSchedule.schoolId, school.id), eq(examSchedule.date, day.date), eq(examSchedule.classGroupId, b.classGroupId)))
          .orderBy(asc(examSchedule.periodNo))
      : [];
    const p = periodNow(day);
    return {
      exam: activeExam(b, now),
      options: [...new Set(rows.map((r) => `${r.subject} · ${EXAM_KINDS[r.kind] ?? 'Sınav'}`))],
      lessonEnd: p?.end ?? null,
      canManage: await canManageExam(req, b),
    };
  });

  app.post(`${base}/:id/exam`, member, async (req) => {
    const b = await loadBoard(req);
    const body = parse(examSchema, req.body);
    if (!(await canStartExam(req, b))) throw forbidden('Sınav sayacını dersin öğretmeni, nöbetçi ya da idare başlatır.');
    const school = req.ctx.school as typeof schools.$inferSelect;
    const now = nowFor(req);
    let until: Date;
    if (body.toBell) {
      const p = periodNow(await boardDay(db, school, b, now));
      if (!p) throw badRequest('Şu an ders saati değil; süreyi dakika olarak seçin.');
      until = todayAt(now, school.timezone, p.end);
    } else {
      if (!body.minutes) throw badRequest('Sınav süresini seçin.');
      until = new Date(now.getTime() + body.minutes * 60_000);
    }
    const [me] = await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, req.ctx.userId));
    const exam = { title: body.title || null, note: body.note || null, endNote: body.endNote || null, startedAt: now.toISOString(), until: until.toISOString(), byUserId: req.ctx.userId, byName: me?.fullName ?? null };
    const [updated] = await db.update(boards).set({ exam }).where(eq(boards.id, b.id)).returning();
    examMessage(updated!, now);
    await db.insert(boardEvents).values({ schoolId: b.schoolId, boardId: b.id, userId: req.ctx.userId, action: 'exam-start', note: [exam.title, `${Math.round((until.getTime() - now.getTime()) / 60_000)} dk`].filter(Boolean).join(' · ') });
    return { ok: true, exam: activeExam(updated!, now), delivered: boardHub.isOnline(b.id) };
  });

  /** Süreyi değiştir (± dakika); en az 1 dakika kalır */
  app.post(`${base}/:id/exam/adjust`, member, async (req) => {
    const b = await loadBoard(req);
    const { deltaMin } = parse(z.object({ deltaMin: z.number().int().min(-60).max(60).refine((n) => n !== 0) }), req.body);
    const now = nowFor(req);
    if (!activeExam(b, now) || !b.exam) throw badRequest('Bu tahtada süren sınav yok.');
    if (!(await canManageExam(req, b))) throw forbidden('Sınavı başlatan öğretmen, nöbetçi ya da idare değiştirir.');
    const until = new Date(Math.max(Date.parse(b.exam.until) + deltaMin * 60_000, now.getTime() + 60_000));
    const maxUntil = Date.parse(b.exam.startedAt) + EXAM_MAX_MIN * 60_000;
    const exam = { ...b.exam, until: new Date(Math.min(until.getTime(), maxUntil)).toISOString() };
    const [updated] = await db.update(boards).set({ exam }).where(eq(boards.id, b.id)).returning();
    examMessage(updated!, now);
    return { ok: true, exam: activeExam(updated!, now) };
  });

  app.post(`${base}/:id/exam/stop`, member, async (req) => {
    const b = await loadBoard(req);
    if (!b.exam) return { ok: true };
    if (!(await canManageExam(req, b))) throw forbidden('Sınavı başlatan öğretmen, nöbetçi ya da idare bitirir.');
    const [updated] = await db.update(boards).set({ exam: null }).where(eq(boards.id, b.id)).returning();
    examMessage(updated!, nowFor(req));
    await db.insert(boardEvents).values({ schoolId: b.schoolId, boardId: b.id, userId: req.ctx.userId, action: 'exam-stop' });
    return { ok: true };
  });

  /* ---------- Dosya gönderme ---------- */
}
