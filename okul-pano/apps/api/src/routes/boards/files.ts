import { and, eq, gt, inArray, lt } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { boardEvents, boardFiles, boardFileTargets, boards, users } from '../../db/schema.ts';
import { BOARD_FILE_KEEP_H, BOARD_FILE_MAX_MB, uploadedBoardFileName, boardHub } from '../../lib/boards.ts';
import { badRequest, forbidden, HttpError, parse } from '../../lib/errors.ts';
import { contentMatches, CONTENT_MISMATCH } from '../../lib/fileContent.ts';
import { boardLink } from './common.ts';
import type { Ctx } from './context.ts';

export function filesRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, nowFor, base, member, isAdmin, loadBoard, canStartExam } = ctx;

  /** Bir dosyayı okur ve kaydeder; hedef tahtalara canlı haber verir */
  async function storeFile(req: FastifyRequest, targets: string[] | null) {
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
    if (!contentMatches(meta.name, data)) throw badRequest(CONTENT_MISMATCH);
    if (targets && !targets.length) throw badRequest('Gönderilecek tahta yok.');
    // Taslak (idarenin toplu gönderimi, tasarım B): önce yüklenir, "Gönder" ile tahtalara gider; gönderilmezse 2 saatte silinir
    const [row] = await db
      .insert(boardFiles)
      .values({ schoolId: req.ctx.schoolId, userId: req.ctx.userId, name: meta.name, size: data.length, contentType: meta.type, data, expiresAt: new Date(Date.now() + (targets ? BOARD_FILE_KEEP_H : 2) * 3600_000) })
      .returning({ id: boardFiles.id });
    if (!targets) return { ok: true, id: row!.id, name: meta.name, size: data.length, count: 0, online: 0 };
    await deliver(req, [{ id: row!.id, name: meta.name }], targets);
    return { ok: true, id: row!.id, name: meta.name, size: data.length, count: targets.length, online: targets.filter((id) => boardHub.isOnline(id)).length };
  }

  /** Dosyaları tahtalara bağlar, canlı haber verir ve kayda düşer */
  async function deliver(req: FastifyRequest, files: { id: string; name: string }[], targets: string[]) {
    await db.insert(boardFileTargets).values(files.flatMap((f) => targets.map((boardId) => ({ fileId: f.id, boardId })))).onConflictDoNothing();
    for (const id of targets) {
      boardHub.send(id, { type: 'file' });
      await db.insert(boardEvents).values(files.map((f) => ({ schoolId: req.ctx.schoolId, boardId: id, userId: req.ctx.userId, action: 'file', note: f.name.slice(0, 120) })));
    }
  }

  const floorTargets = async (req: FastifyRequest, floor: string | null | undefined) => {
    const rows = await db.select({ id: boards.id, floor: boards.floor }).from(boards).where(eq(boards.schoolId, req.ctx.schoolId));
    return rows.filter((b) => !floor || b.floor === floor).map((b) => b.id);
  };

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
    const { floor, draft } = req.query as { floor?: string; draft?: string };
    if (draft === '1') return storeFile(req, null);
    return storeFile(req, await floorTargets(req, floor));
  });

  /** İdare: yüklenmiş taslak dosyaları bütün okula ya da bir kata gönderir (tasarım B) */
  app.post(`${base}/files/send`, { ...member, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    if (!isAdmin(req)) throw forbidden('Birden çok tahtaya dosyayı idare gönderir.');
    const body = parse(z.object({ ids: z.array(z.string().uuid()).min(1).max(10), floor: z.string().trim().max(60).nullable().optional() }), req.body);
    const files = await db
      .select({ id: boardFiles.id, name: boardFiles.name })
      .from(boardFiles)
      .where(and(inArray(boardFiles.id, body.ids), eq(boardFiles.schoolId, req.ctx.schoolId), eq(boardFiles.userId, req.ctx.userId), gt(boardFiles.expiresAt, new Date())));
    if (files.length !== new Set(body.ids).size) throw badRequest('Dosyalardan biri bulunamadı ya da süresi doldu. Yeniden ekleyin.');
    const sent = await db.select({ fileId: boardFileTargets.fileId }).from(boardFileTargets).where(inArray(boardFileTargets.fileId, body.ids)).limit(1);
    if (sent.length) throw badRequest('Bu dosyalar zaten gönderildi.');
    const targets = await floorTargets(req, body.floor);
    if (!targets.length) throw badRequest('Gönderilecek tahta yok.');
    // Gönderilen dosya tahtalarda olağan süre kadar kalır
    await db.update(boardFiles).set({ expiresAt: new Date(Date.now() + BOARD_FILE_KEEP_H * 3600_000) }).where(inArray(boardFiles.id, body.ids));
    await deliver(req, files, targets);
    return { ok: true, files: files.length, count: targets.length, online: targets.filter((id) => boardHub.isOnline(id)).length };
  });

  /* ---------- Toplu kurulum (tasarım 2A) ---------- */
}
