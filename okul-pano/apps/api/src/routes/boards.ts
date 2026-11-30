import { BOARD_EMERGENCY_MIN, extendUntil, schoolFullName, zonedParts } from '@okulpano/shared';
import { and, asc, desc, eq, gt, gte, isNull, lt } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { audit, schoolGuard, UUID_RE } from '../context.ts';
import { boardEvents, boardPairings, boards, schools, users } from '../db/schema.ts';
import { accessFor, boardDay, boardHub, classNames, offlineCode, parseQr, periodNow, QR_MAX_AGE_SEC, todayAt, useNonce, verifyQr, type Board } from '../lib/boards.ts';
import { decryptSecret, encryptSecret, pairingCode, randomToken, sha256 } from '../lib/crypto.ts';
import { badRequest, forbidden, HttpError, notFound, parse, unauthorized } from '../lib/errors.ts';

/*
 * Akıllı tahta kilidi (docs/tahta-kilidi.md):
 * - Tahta (cihaz anahtarı "obt_"): eşleştirme, günün planı, canlı bağlantı (SSE), durum bildirimi.
 * - Okul (kullanıcı): tahtaları eşleştirme ve düzenleme (Ekranlar yetkisi), okutarak açma, uzaktan aç / kilitle / uzat,
 *   internetsiz kod, kayıtlar (idare).
 */

export const BOARD_TOKEN_PREFIX = 'obt';
const PAIRING_TTL_MS = 15 * 60 * 1000;
const EVENT_KEEP_DAYS = 30;

const boardSchema = z.object({
  name: z.string().trim().min(1, 'Tahtaya bir ad verin.').max(60),
  classGroupId: z.uuid().nullable().optional(),
  floor: z.string().trim().max(40).nullable().optional(),
  breakExempt: z.boolean().optional(),
  channel: z.enum(['stable', 'beta']).optional(),
});

const statusSchema = z.object({
  version: z.string().max(40).optional(),
  os: z.string().max(120).optional(),
  health: z.record(z.string(), z.unknown()).optional(),
  locked: z.boolean().optional(),
  /** İnternet yokken kodla açılışlar ve kurcalama denemeleri (tahta bağlanınca bildirir) */
  events: z
    .array(z.object({ action: z.enum(['offline-unlock', 'tamper', 'auto-lock']), at: z.string().max(40), note: z.string().max(200).optional() }))
    .max(50)
    .optional(),
});

const boardInvalid = (message: string) => new HttpError(401, message, 'device_invalid');

export async function boardRoutes(app: FastifyInstance) {
  const { db, env } = app.deps;

  const secretOf = (b: Board) => (b.secret ? decryptSecret(b.secret, env.JWT_SECRET) : null);
  /** Şimdiki zaman; yalnızca testlerde "x-test-now" başlığıyla sabitlenir */
  const nowFor = (req: FastifyRequest) => {
    const t = env.NODE_ENV === 'test' ? req.headers['x-test-now'] : undefined;
    return typeof t === 'string' && !Number.isNaN(Date.parse(t)) ? new Date(t) : new Date();
  };

  /* ================= Tahta (cihaz) ================= */

  async function resolveBoard(req: FastifyRequest, queryToken?: string) {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : queryToken;
    if (!token || !token.startsWith(`${BOARD_TOKEN_PREFIX}_`)) throw unauthorized('Tahta anahtarı gerekli.');
    const [board] = await db.select().from(boards).where(eq(boards.tokenHash, sha256(token)));
    if (!board) throw boardInvalid('Bu tahtanın anahtarı sunucuda bulunamadı (tahta silinmiş ya da anahtarı yenilenmiş olabilir).');
    const [school] = await db.select().from(schools).where(eq(schools.id, board.schoolId));
    if (!school) throw boardInvalid('Okul bulunamadı.');
    return { board, school };
  }

  /** 1) Tahta açılır, kod ister ve kodu gösterir */
  app.post('/api/board/pairings', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (_req, reply) => {
    await db.delete(boardPairings).where(lt(boardPairings.expiresAt, new Date()));
    const pollSecret = randomToken('bps', 24);
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = pairingCode();
      const expiresAt = new Date(Date.now() + PAIRING_TTL_MS);
      const inserted = await db.insert(boardPairings).values({ code, pollSecretHash: sha256(pollSecret), expiresAt }).onConflictDoNothing().returning({ id: boardPairings.id });
      if (inserted[0]) return reply.status(201).send({ id: inserted[0].id, code, pollSecret, expiresAt: expiresAt.toISOString() });
    }
    throw new Error('Eşleştirme kodu üretilemedi');
  });

  /** 2) Tahta, panelde kod girilene kadar yoklar; eşleşince anahtarını ve karekod sırrını bir kez alır */
  app.get('/api/board/pairings/:id', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const { id } = req.params as { id: string };
    const secret = req.headers['x-poll-secret'];
    if (!UUID_RE.test(id) || typeof secret !== 'string') throw notFound();
    const [p] = await db.select().from(boardPairings).where(and(eq(boardPairings.id, id), eq(boardPairings.pollSecretHash, sha256(secret))));
    if (!p || (p.expiresAt < new Date() && !p.boardId)) throw notFound('Kodun süresi doldu.');
    if (!p.boardId) return { status: 'pending' as const };
    const token = randomToken(BOARD_TOKEN_PREFIX);
    const boardSecret = randomBytes(32).toString('base64url');
    await db
      .update(boards)
      .set({ tokenHash: sha256(token), secret: encryptSecret(boardSecret, env.JWT_SECRET), lastSeenAt: new Date(), lastIp: req.ip ?? null })
      .where(eq(boards.id, p.boardId));
    await db.delete(boardPairings).where(eq(boardPairings.id, p.id));
    return { status: 'paired' as const, token, secret: boardSecret, boardId: p.boardId };
  });

  /** Günün planı: zil, sınıfın dersleri, nöbetçi, kilit durumu, okul ve tahta bilgisi */
  app.get('/api/board/plan', async (req, reply) => {
    const { board, school } = await resolveBoard(req);
    const now = nowFor(req);
    const day = await boardDay(db, school, board, now);
    const names = await classNames(db, board.classGroupId ? [board.classGroupId] : []);
    const open = board.unlockedUntil && board.unlockedUntil > now;
    reply.header('Cache-Control', 'no-store');
    return {
      serverTime: now.toISOString(),
      timezone: school.timezone,
      // Okulun saati ile UTC farkı (dakika): tahta saat dilimi kütüphanesine gerek duymadan okulun saatini bilir
      utcOffsetMin: Math.round((day.secondsOfDay - ((now.getUTCHours() * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds()) % 86400) + 86400 * 1.5) % 86400 / 60 - 720),
      date: day.date,
      school: { name: schoolFullName(school.name, school.settings?.schoolType) },
      board: { id: board.id, name: board.name, className: board.classGroupId ? (names.get(board.classGroupId) ?? null) : null, floor: board.floor, breakExempt: board.breakExempt, channel: board.channel },
      periods: day.periods,
      lessons: [...day.lessons.entries()].map(([no, l]) => ({ no, subject: l.subject, teachers: l.teacherIds.map((id) => day.staff.get(id) ?? '').filter(Boolean) })),
      duty: day.duty,
      lock: open ? { unlockedUntil: board.unlockedUntil!.toISOString(), lessonEnd: board.lessonEnd } : null,
      // Güncelleme: kanalın bildirimi (sürüm, paket, imza); kurulum ders saatinde yapılmaz
      update: { channel: board.channel, manifestUrl: `${env.BOARD_RELEASES_URL.replace(/\/$/, '')}/okul-pano-tahta${board.channel === 'beta' ? '-beta' : ''}/tahta.json` },
    };
  });

  /** Canlı bağlantı: aç / kilitle / planı yenile / güncelle komutları */
  app.get('/api/board/stream', async (req, reply) => {
    const { token } = req.query as { token?: string };
    const { board } = await resolveBoard(req, token);
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const send = (event: string, data: unknown) => raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    raw.write('retry: 5000\n\n');
    send('hello', { serverTime: new Date().toISOString(), boardId: board.id });
    const off = boardHub.subscribe(board.id, (m) => send(m.type, m));
    let touched = Date.now();
    const ping = setInterval(() => {
      raw.write(`event: ping\ndata: ${Date.now()}\n\n`);
      if (Date.now() - touched >= 60_000) {
        touched = Date.now();
        void db.update(boards).set({ lastSeenAt: new Date() }).where(eq(boards.id, board.id)).catch(() => {});
      }
    }, 20_000);
    req.raw.on('close', () => {
      clearInterval(ping);
      off();
    });
  });

  /** Tahtanın durumu: sürüm, sağlık, internetsiz açılışlar ve kurcalama */
  app.post('/api/board/status', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { board } = await resolveBoard(req);
    const body = parse(statusSchema, req.body);
    await db
      .update(boards)
      .set({ agentVersion: body.version ?? board.agentVersion, health: body.health ? { ...body.health, os: body.os ?? null } : board.health, lastSeenAt: new Date(), lastIp: req.ip ?? null })
      .where(eq(boards.id, board.id));
    for (const e of body.events ?? []) {
      const at = new Date(e.at);
      await db.insert(boardEvents).values({ schoolId: board.schoolId, boardId: board.id, action: e.action, note: e.note ?? null, createdAt: Number.isNaN(at.getTime()) ? new Date() : at });
    }
    return reply.status(204).send();
  });

  /* ================= Okul (kullanıcı) ================= */

  const base = '/api/schools/:schoolId/boards';
  const member = { preHandler: [app.authenticate, schoolGuard()] };
  const manage = { preHandler: [app.authenticate, schoolGuard('screens.manage')] };

  /** İdare: müdür ve müdür yardımcısı (destek erişimiyle giren platform yöneticisi değil) */
  const isAdmin = (req: FastifyRequest) => !req.ctx.isSupport && (req.ctx.role === 'owner' || req.ctx.role === 'admin');
  const actorOf = (req: FastifyRequest) => ({ admin: isAdmin(req), teacherId: req.ctx.teacherId ?? null });

  async function loadBoard(req: FastifyRequest, id?: string) {
    const boardId = id ?? (req.params as { id: string }).id;
    if (!UUID_RE.test(boardId)) throw notFound();
    const [b] = await db.select().from(boards).where(and(eq(boards.id, boardId), eq(boards.schoolId, req.ctx.schoolId)));
    if (!b) throw notFound('Tahta bulunamadı.');
    return b;
  }

  const purge = () => db.delete(boardEvents).where(lt(boardEvents.createdAt, new Date(Date.now() - EVENT_KEEP_DAYS * 86400_000)));

  async function toPublic(rows: Board[], req: FastifyRequest) {
    const names = await classNames(db, rows.map((r) => r.classGroupId).filter((x): x is string => Boolean(x)));
    const now = new Date();
    const showWho = isAdmin(req) || req.ctx.permissions.includes('screens.manage');
    const openerIds = [...new Set(rows.map((r) => r.unlockedBy).filter((x): x is string => Boolean(x)))];
    const openers = new Map<string, string>();
    for (const id of openerIds) {
      const [u] = await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, id));
      if (u) openers.set(id, u.fullName);
    }
    return rows.map((b) => ({
      id: b.id,
      name: b.name,
      classGroupId: b.classGroupId,
      className: b.classGroupId ? (names.get(b.classGroupId) ?? null) : null,
      floor: b.floor,
      breakExempt: b.breakExempt,
      channel: b.channel,
      paired: Boolean(b.tokenHash),
      online: boardHub.isOnline(b.id),
      lastSeenAt: b.lastSeenAt,
      agentVersion: b.agentVersion,
      health: showWho ? (b.health ?? null) : null,
      unlocked: b.unlockedUntil && b.unlockedUntil > now ? { until: b.unlockedUntil, by: showWho && b.unlockedBy ? (openers.get(b.unlockedBy) ?? null) : null } : null,
    }));
  }

  app.get(base, member, async (req) => {
    const rows = await db.select().from(boards).where(eq(boards.schoolId, req.ctx.schoolId)).orderBy(asc(boards.floor), asc(boards.name));
    return toPublic(rows, req);
  });

  /** Tahtada görünen 6 haneli kodla eşleştirme */
  app.post(`${base}/pair`, manage, async (req, reply) => {
    const body = parse(boardSchema.extend({ code: z.string().trim().toUpperCase().length(6, 'Tahtadaki 6 haneli kodu girin.') }), req.body);
    const [pairing] = await db.select().from(boardPairings).where(and(eq(boardPairings.code, body.code), isNull(boardPairings.boardId), gt(boardPairings.expiresAt, new Date())));
    if (!pairing) throw badRequest('Kod bulunamadı ya da süresi doldu. Tahtadaki güncel kodu girin.');
    const [board] = await db
      .insert(boards)
      .values({ schoolId: req.ctx.schoolId, name: body.name, classGroupId: body.classGroupId ?? null, floor: body.floor || null, breakExempt: body.breakExempt ?? false, channel: body.channel ?? 'stable' })
      .returning();
    await db.update(boardPairings).set({ boardId: board!.id }).where(eq(boardPairings.id, pairing.id));
    await audit(req, 'create', 'Akıllı tahta', board!.id, board!.name);
    return reply.status(201).send((await toPublic([board!], req))[0]);
  });

  app.put(`${base}/:id`, manage, async (req) => {
    const b = await loadBoard(req);
    const body = parse(boardSchema, req.body);
    const [updated] = await db
      .update(boards)
      .set({
        name: body.name,
        ...(body.classGroupId !== undefined ? { classGroupId: body.classGroupId } : {}),
        ...(body.floor !== undefined ? { floor: body.floor || null } : {}),
        ...(body.breakExempt !== undefined ? { breakExempt: body.breakExempt } : {}),
        ...(body.channel !== undefined ? { channel: body.channel } : {}),
      })
      .where(eq(boards.id, b.id))
      .returning();
    await audit(req, 'update', 'Akıllı tahta', b.id, body.name);
    boardHub.send(b.id, { type: 'plan' });
    return (await toPublic([updated!], req))[0];
  });

  app.delete(`${base}/:id`, manage, async (req, reply) => {
    const b = await loadBoard(req);
    await db.delete(boards).where(eq(boards.id, b.id));
    boardHub.send(b.id, { type: 'lock', reason: 'key' });
    await audit(req, 'delete', 'Akıllı tahta', b.id, b.name);
    return reply.status(204).send();
  });

  /** Anahtarı yenile: eski anahtar ve karekod sırrı geçersiz olur, tahta yeniden eşleştirilir */
  app.post(`${base}/:id/reset`, manage, async (req) => {
    const b = await loadBoard(req);
    await db.update(boards).set({ tokenHash: null, secret: null, unlockedUntil: null, unlockedBy: null }).where(eq(boards.id, b.id));
    boardHub.send(b.id, { type: 'lock', reason: 'key' });
    await audit(req, 'update', 'Akıllı tahta anahtarı', b.id, b.name);
    return { ok: true };
  });

  /** Açma: kural (ders / görevlendirme / nöbet / idare); tahtaya canlı komut */
  async function unlock(req: FastifyRequest, b: Board, how: 'scan' | 'remote') {
    const school = req.ctx.school as typeof schools.$inferSelect;
    const now = nowFor(req);
    const day = await boardDay(db, school, b, now);
    const access = accessFor(day, b, actorOf(req));
    const online = boardHub.isOnline(b.id);
    if (!access.allowed) return { ok: false as const, board: b.name, phase: access.phase, reason: access.reason, nextOpen: access.nextOpen, online };
    const until = todayAt(now, school.timezone, access.until);
    const lessonEnd = periodNow(day)?.end ?? null;
    await db.update(boards).set({ unlockedUntil: until, unlockedBy: req.ctx.userId, lessonEnd }).where(eq(boards.id, b.id));
    boardHub.send(b.id, { type: 'unlock', until: until.toISOString(), by: null, lessonEnd });
    await db.insert(boardEvents).values({ schoolId: b.schoolId, boardId: b.id, userId: req.ctx.userId, action: 'unlock', via: access.as, note: how === 'remote' ? 'uzaktan' : null });
    await purge();
    // Tahta çevrimdışıysa: internetsiz kod (yetki az önce denetlendi)
    const secret = secretOf(b);
    const code = !online && secret ? offlineCode(secret, access.as === 'admin' && access.phase !== 'lesson' ? 'admin' : 'lesson', now.getTime()) : null;
    return { ok: true as const, board: b.name, as: access.as, until: until.toISOString(), lessonEnd, online, offlineCode: code };
  }

  app.post(`${base}/scan`, { ...member, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { text } = parse(z.object({ text: z.string().max(400) }), req.body);
    const qr = parseQr(text);
    if (!qr) throw badRequest('Bu karekod bir Okul Yayın tahtasına ait değil.');
    const b = await loadBoard(req, qr.boardId).catch(() => {
      throw badRequest('Bu tahta okulunuza kayıtlı değil.');
    });
    const secret = secretOf(b);
    if (!secret || !verifyQr(secret, qr)) throw badRequest('Karekod geçersiz. Tahtadaki güncel karekodu okutun.');
    const nowSec = Math.floor(nowFor(req).getTime() / 1000);
    if (qr.exp < nowSec || qr.exp > nowSec + QR_MAX_AGE_SEC) throw badRequest('Karekodun süresi doldu. Tahtadaki güncel karekodu okutun.');
    if (!(await useNonce(db, qr.nonce, qr.exp))) throw badRequest('Bu karekod zaten kullanıldı. Tahtadaki yeni karekodu okutun.');
    // Kural gereği açılmadıysa da 200: sonuçta neden ve ne zaman açılabileceği yazar (ok: false)
    const r = await unlock(req, b, 'scan');
    return reply.send({ ...r, boardId: b.id });
  });

  app.post(`${base}/:id/unlock`, member, async (req, reply) => {
    const b = await loadBoard(req);
    const r = await unlock(req, b, 'remote');
    return reply.send({ ...r, boardId: b.id });
  });

  /** Kilitle: idare, bugünün nöbetçisi, o an açabilen kişi */
  async function canLock(req: FastifyRequest, b: Board) {
    if (isAdmin(req)) return true;
    const school = req.ctx.school as typeof schools.$inferSelect;
    const day = await boardDay(db, school, b, nowFor(req));
    const t = req.ctx.teacherId;
    if (t && day.dutyTeacherIds.includes(t)) return true;
    return accessFor(day, b, actorOf(req)).allowed;
  }

  app.post(`${base}/:id/lock`, member, async (req) => {
    const b = await loadBoard(req);
    if (!(await canLock(req, b))) throw forbidden('Bu tahtayı kilitleme yetkiniz yok.');
    await db.update(boards).set({ unlockedUntil: null, unlockedBy: null, lessonEnd: null }).where(eq(boards.id, b.id));
    boardHub.send(b.id, { type: 'lock', reason: 'manual' });
    await db.insert(boardEvents).values({ schoolId: b.schoolId, boardId: b.id, userId: req.ctx.userId, action: 'lock' });
    return { ok: true, delivered: boardHub.isOnline(b.id) };
  });

  /** Kattaki (ya da okuldaki) bütün tahtaları kilitle: idare ve bugünün nöbetçisi */
  app.post(`${base}/lock-all`, member, async (req) => {
    const { floor } = parse(z.object({ floor: z.string().trim().max(40).nullable().optional() }), req.body ?? {});
    const rows = await db.select().from(boards).where(eq(boards.schoolId, req.ctx.schoolId));
    const target = rows.filter((b) => !floor || b.floor === floor);
    if (!isAdmin(req)) {
      if (!target.length || !(await canLock(req, target[0]!))) throw forbidden('Tahtaları kilitleme yetkiniz yok.');
    }
    for (const b of target) {
      await db.update(boards).set({ unlockedUntil: null, unlockedBy: null, lessonEnd: null }).where(eq(boards.id, b.id));
      boardHub.send(b.id, { type: 'lock', reason: 'manual' });
      await db.insert(boardEvents).values({ schoolId: b.schoolId, boardId: b.id, userId: req.ctx.userId, action: 'lock', note: 'toplu' });
    }
    return { ok: true, count: target.length };
  });

  /** +5 dk: açık tahtada, açabilen kişi; dersin bitişinden en çok 10 dk sonrasına kadar */
  app.post(`${base}/:id/extend`, member, async (req) => {
    const b = await loadBoard(req);
    const school = req.ctx.school as typeof schools.$inferSelect;
    const now = nowFor(req);
    if (!b.unlockedUntil || b.unlockedUntil <= now || !b.lessonEnd) throw badRequest('Tahta açık değil.');
    const day = await boardDay(db, school, b, now);
    const allowed = isAdmin(req) || accessFor(day, b, actorOf(req)).allowed || (req.ctx.teacherId && b.unlockedBy === req.ctx.userId);
    if (!allowed) throw forbidden('Bu tahtanın süresini uzatma yetkiniz yok.');
    const cur = zonedParts(b.unlockedUntil, school.timezone);
    const hhmm = `${String(cur.hour).padStart(2, '0')}:${String(cur.minute).padStart(2, '0')}`;
    const next = todayAt(now, school.timezone, extendUntil(hhmm, b.lessonEnd));
    await db.update(boards).set({ unlockedUntil: next }).where(eq(boards.id, b.id));
    boardHub.send(b.id, { type: 'unlock', until: next.toISOString(), by: null, lessonEnd: b.lessonEnd });
    await db.insert(boardEvents).values({ schoolId: b.schoolId, boardId: b.id, userId: req.ctx.userId, action: 'extend' });
    return { ok: true, until: next.toISOString() };
  });

  /** Kayıtlar: idare (30 gün) */
  app.get(`${base}/events`, member, async (req) => {
    if (!isAdmin(req)) throw forbidden('Tahta kayıtlarını idare görür.');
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
