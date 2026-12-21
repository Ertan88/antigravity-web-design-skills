import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { audit, UUID_RE } from '../../context.ts';
import { boardEvents, boards, users } from '../../db/schema.ts';
import { boardHub } from '../../lib/boards.ts';
import { badRequest, forbidden, notFound, parse } from '../../lib/errors.ts';
import { EVENT_KEEP_DAYS, versionLess } from './common.ts';
import type { Ctx } from './context.ts';

export function miscRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, voiceClips, resolveBoard, base, member, manage, boardAdmin, isAdmin, purge, latestVersions } = ctx;

  /** "Şimdi güncelle": güncel olmayan bağlı tahtalar ilk uygun anda yeni sürümü kurar. Son sürümde olan tahtaya istek
   * gönderilmez ("güncel" sayılır); son sürüm öğrenilemezse güncel denmez, istek gönderilir. Bağlı olmayan tahta
   * açılınca kendisi güncellenir (ayrı sayılır). Tek tahtada adı ve sürümü döner (panel mesajı). */
  app.post(`${base}/update`, manage, async (req) => {
    const { boardId } = parse(z.object({ boardId: z.uuid().nullable().optional() }), req.body ?? {});
    const rows = await db
      .select({ id: boards.id, name: boards.name, channel: boards.channel, health: boards.health, agentVersion: boards.agentVersion })
      .from(boards)
      .where(and(eq(boards.schoolId, req.ctx.schoolId), ...(boardId ? [eq(boards.id, boardId)] : [])));
    if (boardId && !rows.length) throw notFound('Tahta bulunamadı.');
    const latest = await latestVersions(rows);
    let sent = 0;
    let upToDate = 0;
    let offline = 0;
    for (const b of rows) {
      const v = latest.get(b.channel) ?? null;
      if (v && b.agentVersion && !versionLess(b.agentVersion, v)) upToDate++;
      else if (boardHub.isOnline(b.id)) {
        boardHub.send(b.id, { type: 'update' });
        sent++;
      } else offline++;
    }
    await audit(req, 'update', 'Akıllı tahta güncellemesi', req.ctx.schoolId, boardId ? rows[0]!.name : 'bütün tahtalar');
    const one = boardId ? rows[0]! : null;
    return { ok: true, count: rows.length, sent, upToDate, offline, online: sent, name: one?.name ?? null, version: one?.agentVersion ?? null };
  });

  /* ---------- İdareden anons ---------- */

  /** Bant (20 sn) idare ve duyuru yetkisi olanlar; tam ekran (60 sn) yalnızca idare */
  app.post(`${base}/notice`, { ...member, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const body = parse(
      z.object({
        text: z.string().trim().min(1, 'Anons metnini yazın.').max(140),
        full: z.boolean().default(false),
        floor: z.string().trim().max(40).nullable().optional(),
        boardIds: z.array(z.uuid()).max(500).optional(),
      }),
      req.body,
    );
    if (!isAdmin(req) && !req.ctx.permissions.includes('announcements.manage')) throw forbidden('Tahtalara anonsu idare ve duyuru yetkisi olanlar gönderir.');
    if (body.full && !isAdmin(req)) throw forbidden('Tam ekran anonsu yalnızca idare gönderir.');
    const rows = await db
      .select({ id: boards.id, floor: boards.floor })
      .from(boards)
      .where(and(eq(boards.schoolId, req.ctx.schoolId), ...(body.boardIds?.length ? [inArray(boards.id, body.boardIds)] : [])));
    const target = rows.filter((b) => !body.floor || b.floor === body.floor);
    const [me] = await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, req.ctx.userId));
    const seconds = body.full ? 60 : 20;
    for (const b of target) boardHub.send(b.id, { type: 'notice', text: body.text, full: body.full, seconds, by: me?.fullName ?? null });
    await audit(req, 'publish', 'Tahtalara anons', req.ctx.schoolId, body.text.slice(0, 60));
    return { ok: true, count: target.length, online: target.filter((b) => boardHub.isOnline(b.id)).length };
  });

  /** Sesli anons: idare kaydeder (en çok 3 MB, ~1 dk); tahtalar bir kez çalar. Kayıt 10 dakika bellekte kalır. */
  app.post(`${base}/voice`, { ...member, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    if (!isAdmin(req) && !req.ctx.permissions.includes('announcements.manage')) throw forbidden('Sesli anonsu idare ve duyuru yetkisi olanlar gönderir.');
    const { floor } = req.query as { floor?: string };
    let file;
    try {
      file = await req.file({ limits: { fileSize: 3 * 1024 * 1024, files: 1 } });
    } catch {
      throw badRequest('Ses kaydı okunamadı.');
    }
    if (!file) throw badRequest('Ses kaydı bulunamadı.');
    const ext = (file.filename.split('.').pop() ?? '').toLowerCase();
    if (!['m4a', 'mp4', 'aac', 'mp3', 'ogg', 'webm', 'wav', '3gp'].includes(ext)) throw badRequest('Bu ses biçimi gönderilemez.');
    let data: Buffer;
    try {
      data = await file.toBuffer();
    } catch {
      throw badRequest('Ses kaydı en çok 3 MB olabilir.');
    }
    const rows = await db.select({ id: boards.id, floor: boards.floor }).from(boards).where(eq(boards.schoolId, req.ctx.schoolId));
    const target = rows.filter((b) => !floor || b.floor === floor);
    const id = randomBytes(12).toString('base64url');
    voiceClips.set(id, { data, ext, boards: new Set(target.map((b) => b.id)), expires: Date.now() + 10 * 60_000 });
    for (const [k, v] of voiceClips) if (v.expires < Date.now()) voiceClips.delete(k);
    const [me] = await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, req.ctx.userId));
    for (const b of target) boardHub.send(b.id, { type: 'notice', text: 'Sesli anons', full: false, seconds: 40, by: me?.fullName ?? null, voice: `${id}.${ext}` });
    await audit(req, 'publish', 'Tahtalara sesli anons', req.ctx.schoolId, floor ?? 'bütün okul');
    return { ok: true, count: target.length, online: target.filter((b) => boardHub.isOnline(b.id)).length };
  });
  app.get('/api/board/voice/:file', async (req, reply) => {
    const { board } = await resolveBoard(req);
    const id = String((req.params as { file: string }).file).split('.')[0]!;
    const clip = voiceClips.get(id);
    if (!clip || clip.expires < Date.now() || !clip.boards.has(board.id)) throw notFound();
    return reply.header('Content-Type', 'application/octet-stream').header('Cache-Control', 'no-store').send(clip.data);
  });

  /** Kayıtlar: idare (30 gün) */
  app.get(`${base}/events`, member, async (req) => {
    if (!boardAdmin(req)) throw forbidden('Tahta kayıtlarını idare ve tahta sorumluları görür.');
    await purge();
    const { boardId } = req.query as { boardId?: string };
    const rows = await db
      .select({ id: boardEvents.id, boardId: boardEvents.boardId, action: boardEvents.action, via: boardEvents.via, note: boardEvents.note, at: boardEvents.createdAt, userName: users.fullName })
      .from(boardEvents)
      .leftJoin(users, eq(users.id, boardEvents.userId))
      .where(
        and(
          eq(boardEvents.schoolId, req.ctx.schoolId),
          gte(boardEvents.createdAt, new Date(Date.now() - EVENT_KEEP_DAYS * 86400_000)),
          ...(boardId && UUID_RE.test(boardId) ? [eq(boardEvents.boardId, boardId)] : []),
        ),
      )
      .orderBy(desc(boardEvents.createdAt))
      .limit(300);
    return rows;
  });
}
