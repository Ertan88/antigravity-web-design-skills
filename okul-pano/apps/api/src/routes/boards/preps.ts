import { classBell, dayBells, classDisplayName, zonedParts } from '@okulpano/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { UUID_RE } from '../../context.ts';
import { lessonPreps, boardFiles, boardFileTargets, schools } from '../../db/schema.ts';
import { BOARD_FILE_MAX_MB, uploadedBoardFileName } from '../../lib/boards.ts';
import { badRequest, notFound, parse } from '../../lib/errors.ts';
import { loadExamContext } from '../../lib/examSchedule.ts';
import { boardLink } from './common.ts';
import type { Ctx } from './context.ts';

export function prepsRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, nowFor, base, member } = ctx;

  /** Öğretmenin o günkü dersleri (ders programı ve zil), tatilde boş */
  async function myLessons(req: FastifyRequest, date: string) {
    const teacherId = req.ctx.teacherId;
    if (!teacherId) return [];
    const school = req.ctx.school as typeof schools.$inferSelect;
    const ctx = await loadExamContext(db, school, date, date);
    const weekday = zonedParts(new Date(`${date}T12:00:00Z`), 'UTC').weekday;
    const bells = dayBells(date, ctx.cal);
    return ctx.lessons
      .filter((l) => l.teacherId === teacherId && l.weekday === weekday)
      .flatMap((l) => {
        const cls = ctx.classes.find((c) => c.id === l.classGroupId);
        const period = classBell(bells, l.classGroupId, cls?.shift ?? null)?.periods.find((x) => x.no === l.periodNo);
        if (!cls || !period) return [];
        return [{ periodNo: l.periodNo, classGroupId: l.classGroupId, className: classDisplayName(cls.name, ctx.mainProgram), subject: l.subject, start: period.start }];
      })
      .sort((a, b) => a.start.localeCompare(b.start) || a.periodNo - b.periodNo);
  }

  const prepDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  /** Bugünden itibaren bir hafta içindeki dersler hazırlanabilir */
  const checkPrepDate = (req: FastifyRequest, date: string) => {
    const today = zonedParts(nowFor(req), (req.ctx.school as typeof schools.$inferSelect).timezone).isoDate;
    const max = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86400_000).toISOString().slice(0, 10);
    if (date < today || date > max) throw badRequest('Bugünden itibaren bir hafta içindeki derslere içerik eklenir.');
  };
  const prepTarget = z.object({ date: prepDate, periodNo: z.coerce.number().int().min(0).max(20), classGroupId: z.string().regex(UUID_RE) });
  async function checkLesson(req: FastifyRequest, t: z.infer<typeof prepTarget>) {
    checkPrepDate(req, t.date);
    const ok = (await myLessons(req, t.date)).some((l) => l.periodNo === t.periodNo && l.classGroupId === t.classGroupId);
    if (!ok) throw badRequest('Bu ders sizin ders programınızda yok.');
  }

  /** Yarınki (ya da seçilen gün) derslerim ve eklenen içerik */
  app.get(`${base}/preps`, member, async (req) => {
    const { date } = parse(z.object({ date: prepDate }), req.query);
    checkPrepDate(req, date);
    const lessons = await myLessons(req, date);
    const preps = await db.select().from(lessonPreps).where(and(eq(lessonPreps.userId, req.ctx.userId), eq(lessonPreps.schoolId, req.ctx.schoolId), eq(lessonPreps.date, date)));
    return lessons.map((l) => ({
      ...l,
      items: preps.filter((p) => p.periodNo === l.periodNo && p.classGroupId === l.classGroupId).map((p) => ({ id: p.id, kind: p.kind, name: p.name, url: p.url, sent: Boolean(p.sentAt) })),
    }));
  });

  /** Gün sonunda silinir (dosya ve hazırlık birlikte) */
  const prepExpiry = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 36 * 3600_000);

  app.post(`${base}/preps/file`, { ...member, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const t = parse(prepTarget, req.query);
    await checkLesson(req, t);
    let file;
    try {
      file = await req.file({ limits: { fileSize: BOARD_FILE_MAX_MB * 1024 * 1024, files: 1 } });
    } catch {
      throw badRequest('Dosya okunamadı.');
    }
    if (!file) throw badRequest('Dosya bulunamadı.');
    const meta = uploadedBoardFileName(file);
    if (!meta) throw badRequest('Bu dosya türü eklenemez. PDF, resim, sunu, Word, Excel, ses ya da video ekleyin.');
    let data: Buffer;
    try {
      data = await file.toBuffer();
    } catch {
      throw badRequest(`Dosya en çok ${BOARD_FILE_MAX_MB} MB olabilir.`);
    }
    if (!data.length) throw badRequest('Dosya boş.');
    const [f] = await db
      .insert(boardFiles)
      .values({ schoolId: req.ctx.schoolId, userId: req.ctx.userId, name: meta.name, size: data.length, contentType: meta.type, data, expiresAt: prepExpiry(t.date) })
      .returning({ id: boardFiles.id });
    const [row] = await db.insert(lessonPreps).values({ schoolId: req.ctx.schoolId, userId: req.ctx.userId, ...t, kind: 'file', name: meta.name, fileId: f!.id }).returning({ id: lessonPreps.id });
    return reply.status(201).send({ id: row!.id, name: meta.name });
  });

  app.post(`${base}/preps/link`, { ...member, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = parse(prepTarget.extend({ url: z.string().trim().min(4).max(1000) }), req.body);
    await checkLesson(req, body);
    const href = boardLink(body.url);
    if (!href) throw badRequest('Geçerli bir site adresi yazın (ör. eba.gov.tr).');
    const u = new URL(href);
    const [row] = await db
      .insert(lessonPreps)
      .values({ schoolId: req.ctx.schoolId, userId: req.ctx.userId, date: body.date, periodNo: body.periodNo, classGroupId: body.classGroupId, kind: 'link', name: (u.host + u.pathname).replace(/\/$/, '').slice(0, 80), url: href })
      .returning({ id: lessonPreps.id });
    return reply.status(201).send({ id: row!.id });
  });

  /** "Aynısını … derse de ekle": bir dersin içeriği başka derse kopyalanır (dosya ortak kullanılır) */
  app.post(`${base}/preps/copy`, member, async (req) => {
    const body = parse(z.object({ from: prepTarget, to: prepTarget }), req.body);
    await checkLesson(req, body.to);
    const src = await db
      .select()
      .from(lessonPreps)
      .where(and(eq(lessonPreps.userId, req.ctx.userId), eq(lessonPreps.date, body.from.date), eq(lessonPreps.periodNo, body.from.periodNo), eq(lessonPreps.classGroupId, body.from.classGroupId)));
    if (!src.length) throw badRequest('Kopyalanacak içerik yok.');
    const have = await db
      .select({ name: lessonPreps.name, fileId: lessonPreps.fileId, url: lessonPreps.url })
      .from(lessonPreps)
      .where(and(eq(lessonPreps.userId, req.ctx.userId), eq(lessonPreps.date, body.to.date), eq(lessonPreps.periodNo, body.to.periodNo), eq(lessonPreps.classGroupId, body.to.classGroupId)));
    const fresh = src.filter((p) => !have.some((h) => (p.fileId ? h.fileId === p.fileId : h.url === p.url)));
    if (fresh.length) {
      // Dosya ötekinin gününden önce silinmesin: son kullanım günü uzatılır
      const ids = fresh.map((p) => p.fileId).filter((x): x is string => Boolean(x));
      if (ids.length && body.to.date > body.from.date) await db.update(boardFiles).set({ expiresAt: prepExpiry(body.to.date) }).where(inArray(boardFiles.id, ids));
      await db.insert(lessonPreps).values(fresh.map((p) => ({ schoolId: req.ctx.schoolId, userId: req.ctx.userId, ...body.to, kind: p.kind, name: p.name, url: p.url, fileId: p.fileId })));
    }
    return { ok: true, count: fresh.length };
  });

  app.delete(`${base}/preps/:prepId`, member, async (req, reply) => {
    const { prepId } = req.params as { prepId: string };
    if (!UUID_RE.test(prepId)) throw notFound();
    const [gone] = await db.delete(lessonPreps).where(and(eq(lessonPreps.id, prepId), eq(lessonPreps.userId, req.ctx.userId))).returning({ fileId: lessonPreps.fileId });
    if (!gone) throw notFound('İçerik bulunamadı.');
    // Dosyayı başka ders kullanmıyorsa silinir
    if (gone.fileId) {
      const [other] = await db.select({ id: lessonPreps.id }).from(lessonPreps).where(eq(lessonPreps.fileId, gone.fileId)).limit(1);
      const [target] = await db.select({ b: boardFileTargets.boardId }).from(boardFileTargets).where(eq(boardFileTargets.fileId, gone.fileId)).limit(1);
      if (!other && !target) await db.delete(boardFiles).where(eq(boardFiles.id, gone.fileId));
    }
    return reply.status(204).send();
  });

  /* ---------- Güncelleme ---------- */
}
