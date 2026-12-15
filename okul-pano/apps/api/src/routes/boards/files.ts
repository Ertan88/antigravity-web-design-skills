import { eq, lt } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { boardEvents, boardFiles, boardFileTargets, boards, users } from '../../db/schema.ts';
import { BOARD_FILE_KEEP_H, BOARD_FILE_MAX_MB, uploadedBoardFileName, boardHub } from '../../lib/boards.ts';
import { badRequest, forbidden, HttpError, parse } from '../../lib/errors.ts';
import { boardLink } from './common.ts';
import type { Ctx } from './context.ts';

export function filesRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, nowFor, base, member, isAdmin, loadBoard, canStartExam } = ctx;

  /** Bir dosyayı okur ve kaydeder; hedef tahtalara canlı haber verir */
  async function storeFile(req: FastifyRequest, targets: string[]) {
    await db.delete(boardFiles).where(lt(boardFiles.expiresAt, new Date()));
    let file;
    try {
      file = await req.file({ limits: { fileSize: BOARD_FILE_MAX_MB * 1024 * 1024, files: 1 } });
    } catch {
      throw badRequest('Dosya okunamadı.');
    }
    if (!file) throw badRequest('Dosya bulunamadı.');
    const meta = uploadedBoardFileName(file);
    if (!meta) throw badRequest('Bu dosya türü gönderilemez. PDF, resim, sunu, Word, Excel, ses ya da video gönderin.');
    let data: Buffer;
    try {
      data = await file.toBuffer();
    } catch {
      throw badRequest(`Dosya en çok ${BOARD_FILE_MAX_MB} MB olabilir.`);
    }
    if (!data.length) throw badRequest('Dosya boş.');
    if (!targets.length) throw badRequest('Gönderilecek tahta yok.');
    const [row] = await db
      .insert(boardFiles)
      .values({ schoolId: req.ctx.schoolId, userId: req.ctx.userId, name: meta.name, size: data.length, contentType: meta.type, data, expiresAt: new Date(Date.now() + BOARD_FILE_KEEP_H * 3600_000) })
      .returning({ id: boardFiles.id });
    await db.insert(boardFileTargets).values(targets.map((boardId) => ({ fileId: row!.id, boardId })));
    for (const id of targets) {
      boardHub.send(id, { type: 'file' });
      await db.insert(boardEvents).values({ schoolId: req.ctx.schoolId, boardId: id, userId: req.ctx.userId, action: 'file', note: meta.name.slice(0, 120) });
    }
    return { ok: true, name: meta.name, size: data.length, count: targets.length, online: targets.filter((id) => boardHub.isOnline(id)).length };
  }

  /** Açtığı tahtaya: idare ya da tahtayı o an açabilen / açmış öğretmen (sınav sayacıyla aynı kural) */
  app.post(`${base}/:id/files`, { ...member, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const b = await loadBoard(req);
    if (!(await canStartExam(req, b))) throw forbidden('Dosyayı tahtayı açan öğretmen, dersin öğretmeni, nöbetçi ya da idare gönderir.');
    return storeFile(req, [b.id]);
  });

  /**
   * Bağlantı gönderme (tasarım 1B): açık tahtada tarayıcıda açılır. Dosya göndermeyle aynı yetki; yalnızca http ve
   * https adresleri (dosya ve program adresleri açılmaz). Tahta kapalıysa ya da kilitliyse gönderilmez.
   */
  app.post(`${base}/:id/link`, { ...member, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const b = await loadBoard(req);
    if (!(await canStartExam(req, b))) throw forbidden('Bağlantıyı tahtayı açan öğretmen, dersin öğretmeni, nöbetçi ya da idare gönderir.');
    const { url } = parse(z.object({ url: z.string().trim().min(4).max(1000) }), req.body);
    const href = boardLink(url);
    if (!href) throw badRequest('Geçerli bir site adresi yazın (ör. eba.gov.tr).');
    const now = nowFor(req);
    if (!b.unlockedUntil || b.unlockedUntil <= now) throw new HttpError(409, 'Tahta açık değil. Önce tahtayı açın.');
    if (!boardHub.isOnline(b.id)) throw new HttpError(409, 'Tahta şu an internete bağlı değil.');
    const [u] = await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, req.ctx.userId));
    boardHub.send(b.id, { type: 'link', id: randomUUID(), url: href, by: u?.fullName ?? null });
    await db.insert(boardEvents).values({ schoolId: b.schoolId, boardId: b.id, userId: req.ctx.userId, action: 'link', note: new URL(href).host.slice(0, 120) });
    return { ok: true, url: href };
  });

  /** İdare: bütün okula ya da bir kata (kapalı tahtalar açılınca alır) */
  app.post(`${base}/files`, { ...member, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    if (!isAdmin(req)) throw forbidden('Birden çok tahtaya dosyayı idare gönderir.');
    const { floor } = req.query as { floor?: string };
    const rows = await db.select({ id: boards.id, floor: boards.floor }).from(boards).where(eq(boards.schoolId, req.ctx.schoolId));
    return storeFile(req, rows.filter((b) => !floor || b.floor === floor).map((b) => b.id));
  });

  /* ---------- Toplu kurulum (tasarım 2A) ---------- */
}
