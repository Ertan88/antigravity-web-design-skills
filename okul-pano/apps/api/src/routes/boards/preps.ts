import { classBell, dayBells, classDisplayName, zonedParts } from '@okulpano/shared';
import { and, eq, gt, gte, inArray } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { UUID_RE } from '../../context.ts';
import { lessonPreps, boardFiles, boardFileTargets, boards, schools } from '../../db/schema.ts';
import { BOARD_FILE_MAX_MB, boardDay, periodNow, uploadedBoardFileName } from '../../lib/boards.ts';
import { badRequest, notFound, parse } from '../../lib/errors.ts';
import { contentMatches, CONTENT_MISMATCH } from '../../lib/fileContent.ts';
import { loadExamContext } from '../../lib/examSchedule.ts';
import { boardLink } from './common.ts';
import type { Ctx } from './context.ts';

/** Bir derse eklenebilecek en çok içerik (dosya ve bağlantı birlikte); telefon da aynı sayıyı gösterir */
export const PREP_MAX = 10;

export function prepsRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, nowFor, base, member, sendPreps } = ctx;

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
        return [{ periodNo: l.periodNo, classGroupId: l.classGroupId, className: classDisplayName(cls.name, ctx.mainProgram), subject: l.subject, start: period.start, end: period.end }];
      })
      .sort((a, b) => a.start.localeCompare(b.start) || a.periodNo - b.periodNo);
  }

  /**
   * Öğretmenin o günkü dersleri ders başına bir satır: aynı sınıfta aynı dersin bütün saatleri (blok ya da gün içine
   * dağılmış) tek içeriktir. periodNo grubun ilk saatidir; içerik bu saatle kaydedilir.
   */
  async function myGroups(req: FastifyRequest, date: string) {
    const groups: { periodNo: number; periodNos: number[]; classGroupId: string; className: string; subject: string; start: string; end: string }[] = [];
    for (const l of await myLessons(req, date)) {
      const g = groups.find((x) => x.classGroupId === l.classGroupId && x.subject === l.subject);
      if (g) {
        g.periodNos.push(l.periodNo);
        if (l.end > g.end) g.end = l.end;
      } else groups.push({ periodNo: l.periodNo, periodNos: [l.periodNo], classGroupId: l.classGroupId, className: l.className, subject: l.subject, start: l.start, end: l.end });
    }
    return groups;
  }
  type Group = Awaited<ReturnType<typeof myGroups>>[number];
  const inGroup = (g: Group, p: { periodNo: number; classGroupId: string }) => p.classGroupId === g.classGroupId && g.periodNos.includes(p.periodNo);

  const prepDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  /** Bugünden itibaren bir hafta içindeki dersler hazırlanabilir */
  const checkPrepDate = (req: FastifyRequest, date: string) => {
    const today = zonedParts(nowFor(req), (req.ctx.school as typeof schools.$inferSelect).timezone).isoDate;
    const max = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86400_000).toISOString().slice(0, 10);
    if (date < today || date > max) throw badRequest('Bugünden itibaren bir hafta içindeki derslere içerik eklenir.');
  };
  const prepTarget = z.object({ date: prepDate, periodNo: z.coerce.number().int().min(0).max(20), classGroupId: z.string().regex(UUID_RE) });
  /** Bir derse en çok PREP_MAX içerik (bütün saatleri birlikte) */
  async function checkRoom(req: FastifyRequest, t: z.infer<typeof prepTarget>, periodNos: number[], adding = 1) {
    const have = await db
      .select({ id: lessonPreps.id })
      .from(lessonPreps)
      .where(and(eq(lessonPreps.userId, req.ctx.userId), eq(lessonPreps.date, t.date), eq(lessonPreps.classGroupId, t.classGroupId), inArray(lessonPreps.periodNo, periodNos)));
    if (have.length + adding > PREP_MAX) throw badRequest(`Bir derse en çok ${PREP_MAX} içerik eklenebilir.`);
  }
  async function checkLesson(req: FastifyRequest, t: z.infer<typeof prepTarget>) {
    checkPrepDate(req, t.date);
    const g = (await myGroups(req, t.date)).find((x) => inGroup(x, t));
    if (!g) throw badRequest('Bu ders sizin ders programınızda yok.');
    return g;
  }

  /**
   * Ders sırasında eklenen içerik: öğretmen bu dersin tahtasını kendisi açtıysa (tahta hâlâ açık) içerik hemen tahtaya
   * gider; yoksa tahtayı o derste açınca gider. Gönderildiyse true.
   */
  async function sendNow(req: FastifyRequest, date: string) {
    const teacherId = req.ctx.teacherId;
    const school = req.ctx.school as typeof schools.$inferSelect;
    const now = nowFor(req);
    if (!teacherId || date !== zonedParts(now, school.timezone).isoDate) return false;
    const open = await db
      .select()
      .from(boards)
      .where(and(eq(boards.schoolId, req.ctx.schoolId), eq(boards.unlockedBy, req.ctx.userId), gt(boards.unlockedUntil, now)));
    let sent = 0;
    for (const b of open) {
      const day = await boardDay(db, school, b, now);
      const p = periodNow(day);
      if (p) sent += await sendPreps(b, req.ctx.userId, teacherId, day, p.no);
    }
    return sent > 0;
  }

  /** Yarınki (ya da seçilen gün) derslerim ve eklenen içerik */
  app.get(`${base}/preps`, member, async (req) => {
    const { date } = parse(z.object({ date: prepDate }), req.query);
    checkPrepDate(req, date);
    const groups = await myGroups(req, date);
    const preps = await db.select().from(lessonPreps).where(and(eq(lessonPreps.userId, req.ctx.userId), eq(lessonPreps.schoolId, req.ctx.schoolId), eq(lessonPreps.date, date)));
    return groups.map((g) => ({
      ...g,
      items: preps.filter((p) => inGroup(g, p)).map((p) => ({ id: p.id, kind: p.kind, name: p.name, url: p.url, sent: Boolean(p.sentAt) })),
    }));
  });

  /** Eklenenlerin hepsi (bugün ve sonrası): gün, ders ve içerik; buradan da kaldırılır */
  app.get(`${base}/preps/all`, member, async (req) => {
    const today = zonedParts(nowFor(req), (req.ctx.school as typeof schools.$inferSelect).timezone).isoDate;
    const rows = await db
      .select()
      .from(lessonPreps)
      .where(and(eq(lessonPreps.userId, req.ctx.userId), eq(lessonPreps.schoolId, req.ctx.schoolId), gte(lessonPreps.date, today)));
    const dates = [...new Set(rows.map((r) => r.date))].sort();
    const out = [];
    for (const date of dates) {
      const groups = await myGroups(req, date);
      for (const r of rows.filter((x) => x.date === date).sort((a, b) => a.periodNo - b.periodNo || a.createdAt.getTime() - b.createdAt.getTime())) {
        const g = groups.find((x) => inGroup(x, r));
        out.push({ id: r.id, date, kind: r.kind, name: r.name, url: r.url, sent: Boolean(r.sentAt), className: g?.className ?? null, subject: g?.subject ?? null, start: g?.start ?? null });
      }
    }
    return out;
  });

  /** Gün sonunda silinir (dosya ve hazırlık birlikte) */
  const prepExpiry = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 36 * 3600_000);

  app.post(`${base}/preps/file`, { ...member, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const q = parse(prepTarget, req.query);
    const g = await checkLesson(req, q);
    await checkRoom(req, q, g.periodNos);
    const t = { ...q, periodNo: g.periodNo };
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
    if (!contentMatches(meta.name, data)) throw badRequest(CONTENT_MISMATCH);
    const [f] = await db
      .insert(boardFiles)
      .values({ schoolId: req.ctx.schoolId, userId: req.ctx.userId, name: meta.name, size: data.length, contentType: meta.type, data, expiresAt: prepExpiry(t.date) })
      .returning({ id: boardFiles.id });
    const [row] = await db.insert(lessonPreps).values({ schoolId: req.ctx.schoolId, userId: req.ctx.userId, ...t, kind: 'file', name: meta.name, fileId: f!.id }).returning({ id: lessonPreps.id });
    return reply.status(201).send({ id: row!.id, name: meta.name, sent: await sendNow(req, t.date) });
  });

  app.post(`${base}/preps/link`, { ...member, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = parse(prepTarget.extend({ url: z.string().trim().min(4).max(1000) }), req.body);
    const g = await checkLesson(req, body);
    await checkRoom(req, body, g.periodNos);
    const href = boardLink(body.url);
    if (!href) throw badRequest('Geçerli bir site adresi yazın (ör. eba.gov.tr).');
    const u = new URL(href);
    const [row] = await db
      .insert(lessonPreps)
      .values({ schoolId: req.ctx.schoolId, userId: req.ctx.userId, date: body.date, periodNo: g.periodNo, classGroupId: body.classGroupId, kind: 'link', name: (u.host + u.pathname).replace(/\/$/, '').slice(0, 80), url: href })
      .returning({ id: lessonPreps.id });
    return reply.status(201).send({ id: row!.id, sent: await sendNow(req, body.date) });
  });

  /** "Aynısını … derse de ekle": bir dersin içeriği başka derse kopyalanır (dosya ortak kullanılır) */
  app.post(`${base}/preps/copy`, member, async (req) => {
    const body = parse(z.object({ from: prepTarget, to: prepTarget }), req.body);
    const toGroup = await checkLesson(req, body.to);
    const fromGroup = (await myGroups(req, body.from.date)).find((x) => inGroup(x, body.from));
    const mine = (t: z.infer<typeof prepTarget>, periods: number[]) =>
      and(eq(lessonPreps.userId, req.ctx.userId), eq(lessonPreps.date, t.date), eq(lessonPreps.classGroupId, t.classGroupId), inArray(lessonPreps.periodNo, periods));
    const src = await db.select().from(lessonPreps).where(mine(body.from, fromGroup?.periodNos ?? [body.from.periodNo]));
    if (!src.length) throw badRequest('Kopyalanacak içerik yok.');
    const have = await db.select({ name: lessonPreps.name, fileId: lessonPreps.fileId, url: lessonPreps.url }).from(lessonPreps).where(mine(body.to, toGroup.periodNos));
    const fresh = src.filter((p) => !have.some((h) => (p.fileId ? h.fileId === p.fileId : h.url === p.url)));
    if (fresh.length) {
      await checkRoom(req, body.to, toGroup.periodNos, fresh.length);
      // Dosya ötekinin gününden önce silinmesin: son kullanım günü uzatılır
      const ids = fresh.map((p) => p.fileId).filter((x): x is string => Boolean(x));
      if (ids.length && body.to.date > body.from.date) await db.update(boardFiles).set({ expiresAt: prepExpiry(body.to.date) }).where(inArray(boardFiles.id, ids));
      await db
        .insert(lessonPreps)
        .values(fresh.map((p) => ({ schoolId: req.ctx.schoolId, userId: req.ctx.userId, date: body.to.date, periodNo: toGroup.periodNo, classGroupId: body.to.classGroupId, kind: p.kind, name: p.name, url: p.url, fileId: p.fileId })));
    }
    return { ok: true, count: fresh.length, sent: fresh.length ? await sendNow(req, body.to.date) : false };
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
