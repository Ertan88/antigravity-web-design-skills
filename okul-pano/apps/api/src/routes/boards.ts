import { BOARD_APPS, BOARD_APP_IDS, BOARD_DEB_MAX_MB, BOARD_DEB_MIN_VERSION, BOARD_JOB_INFO, BOARD_PACKAGE_MIN_VERSION, BOARD_PACKAGE_RE, type BoardPackageCheck, PLAN_COLOR_KEYS, type PlanColor, classBell, dayBells, BOARD_FAULT_KINDS, BOARD_FAULT_LABELS, faultCause, branchIsVocational, sharedRoomLabels, classDisplayName, mainClassProgram, EMERGENCY_INFO, EXAM_KINDS, extendUntil, normalizeName, splitSchoolName, zonedParts } from '@okulpano/shared';
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { audit, schoolGuard, UUID_RE } from '../context.ts';
import { announcements, boardCalls, boardDebs, boardJobResults, boardJobs, lessonPreps, boardEnrollKeys, boardEvents, boardFaults, boardOutbox, boardFiles, boardFileTargets, boardPairings, boardPlanAreas, boards, classGroups, duties, examSchedule, lessonCovers, memberships, schools, students, teacherBranches, teachers, timetableEntries, users } from '../db/schema.ts';
import { accessFor, activeExam, boardCondition, inSchoolHours, BOARD_FILE_KEEP_H, BOARD_FILE_MAX_MB, boardDay, boardFileName, boardHub, EXAM_MAX_MIN, classNames, matchScanCode, offlineCode, parseQr, periodNow, QR_MAX_AGE_SEC, todayAt, useNonce, verifyQr, type Board } from '../lib/boards.ts';
import { debStream, saveDeb } from '../lib/boardDebs.ts';
import { decryptSecret, encryptSecret, pairingCode, randomToken, sha256 } from '../lib/crypto.ts';
import { badRequest, forbidden, HttpError, notFound, parse, unauthorized } from '../lib/errors.ts';
import { parseUploadUrl } from '../lib/storage.ts';
import { tell } from '../lib/push.ts';
import { loadExamContext } from '../lib/examSchedule.ts';
import { boardUsageReport, recordBoardOpen } from '../lib/boardUsage.ts';
import { exportFileName, newWorkbook, sendXlsx, styleHeader, toBuffer } from '../lib/excel.ts';

/*
 * Akıllı tahta kilidi (docs/tahta-kilidi.md):
 * - Tahta (cihaz anahtarı "obt_"): eşleştirme, günün planı, canlı bağlantı (SSE), durum bildirimi.
 * - Okul (kullanıcı): tahtaları eşleştirme ve düzenleme (Ekranlar yetkisi), okutarak açma, uzaktan aç / kilitle / uzat,
 *   internetsiz kod, kayıtlar (idare).
 */

export const BOARD_TOKEN_PREFIX = 'obt';
const PAIRING_TTL_MS = 15 * 60 * 1000;
const EVENT_KEEP_DAYS = 30;
/** Sınıfa çağrı: bu süre içinde "Gördüm"e dokunulmazsa görülmedi sayılır */
const CALL_SEEN_MS = 2 * 60_000;

const boardSchema = z.object({
  name: z.string().trim().min(1, 'Tahtaya bir ad verin.').max(60),
  kind: z.enum(['class', 'workshop']).optional(),
  classGroupId: z.uuid().nullable().optional(),
  roomClassIds: z.array(z.uuid()).max(60).optional(),
  roomSubjects: z.array(z.string().trim().min(1).max(80)).max(60).optional(),
  floor: z.string().trim().max(40).nullable().optional(),
  /** Yer adı (krokideki kod, ör. "A-Kat1-02") */
  placeName: z.string().trim().max(30).nullable().optional(),
  breakExempt: z.boolean().optional(),
  channel: z.enum(['stable', 'beta']).optional(),
  /** Tahtaya özel ses üst sınırı; null: okulun sınırı */
  volumeMax: z.number().int().min(10).max(100).nullable().optional(),
  /** Gürültü uyarısı bu tahtada kapalı */
  noiseOff: z.boolean().optional(),
});

const statusSchema = z.object({
  version: z.string().max(40).optional(),
  os: z.string().max(120).optional(),
  health: z.record(z.string(), z.unknown()).optional(),
  locked: z.boolean().optional(),
  /** İnternet yokken kodla açılışlar ve kurcalama denemeleri (tahta bağlanınca bildirir) */
  events: z
    .array(z.object({ action: z.enum(['offline-unlock', 'tamper', 'auto-lock', 'shutdown']), at: z.string().max(40), note: z.string().max(200).optional() }))
    .max(50)
    .optional(),
});

/** Paket denemeleri (bellekte; tahta bağlantıları da bu süreçte tutulur) */
const PKG_CHECK_WAIT_MS = 3 * 60_000;
const PKG_CHECK_KEEP_MS = 15 * 60_000;
const pkgChecks = new Map<string, { schoolId: string; boardId: string; boardName: string; debId: string | null; at: number; result: BoardPackageCheck | { error: string } | null }>();
/** Okulun yüklediği .deb dosyası kullanılmazsa (bekleyen kurulumu yoksa) bu kadar gün sonra silinir */
const DEB_KEEP_DAYS = 14;

/** "0.12.8" < "0.12.10": sürümler sayı sayı karşılaştırılır */
export function versionLess(a: string, b: string): boolean {
  const pa = a.split('-')[0]!.split('.').map((x) => Number(x) || 0);
  const pb = b.split('-')[0]!.split('.').map((x) => Number(x) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0);
  }
  return false;
}

/** Kanalın yayımlanmış son sürümü (tahta.json), 10 dakika önbellekte; okunamazsa null */
const latestCache = new Map<string, { version: string | null; at: number }>();
async function latestRelease(url: string): Promise<string | null> {
  const hit = latestCache.get(url);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.version;
  let version: string | null = hit?.version ?? null;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(3000), headers: { 'user-agent': 'okulyayin-api' } });
    if (r.ok) version = String(((await r.json()) as { version?: unknown }).version ?? '') || version;
  } catch {
    /* ağ yoksa eldeki bilinen sürüm kalır */
  }
  latestCache.set(url, { version, at: Date.now() });
  return version;
}

const boardInvalid = (message: string) => new HttpError(401, message, 'device_invalid');

/** Kilit ekranında dönen duyurular: yayında, onaylı ve "Akıllı tahtalar" seçilmiş duyurular (en çok 5) */
async function lockAnnouncements(db: FastifyInstance['deps']['db'], schoolId: string, now: Date, weekday: number) {
  const rows = await db
    .select({ title: announcements.title, body: announcements.body, schedule: announcements.schedule, startsAt: announcements.startsAt, endsAt: announcements.endsAt })
    .from(announcements)
    .where(and(eq(announcements.schoolId, schoolId), eq(announcements.isActive, true), eq(announcements.approvalStatus, 'approved'), eq(announcements.showOnBoards, true)))
    .orderBy(asc(announcements.sortOrder));
  return rows
    .filter((a) => (!a.startsAt || a.startsAt <= now) && (!a.endsAt || a.endsAt > now))
    .filter((a) => !a.schedule?.days?.length || a.schedule.days.includes(weekday))
    .slice(0, 5)
    .map((a) => ({ title: a.title, body: a.body?.trim() ? a.body.trim().slice(0, 240) : null }));
}

export async function boardRoutes(app: FastifyInstance) {
  const { db, env } = app.deps;
  /** Sesli anons kayıtları (bellekte, 10 dk) */
  const voiceClips = new Map<string, { data: Buffer; ext: string; boards: Set<string>; expires: number }>();

  const manifestUrl = (channel: string) => `${env.BOARD_RELEASES_URL.replace(/\/$/, '')}/okul-pano-tahta${channel === 'beta' ? '-beta' : ''}/tahta.json`;
  const secretOf = (b: Board) => (b.secret ? decryptSecret(b.secret, env.JWT_SECRET) : null);
  /** Şimdiki zaman; yalnızca testlerde "x-test-now" başlığıyla sabitlenir */
  const nowFor = (req: FastifyRequest) => {
    const t = env.NODE_ENV === 'test' ? req.headers['x-test-now'] : undefined;
    return typeof t === 'string' && !Number.isNaN(Date.parse(t)) ? new Date(t) : new Date();
  };

  /* ================= Tahta (cihaz) ================= */

  /** Kilitleme: açık kalma süresi silinir; kilitlendiği an saklanır (öncesindeki "açık" bildirimi sorun sayılmaz) */
  const lockedNow = (b: Board) => ({ unlockedUntil: null, unlockedBy: null, lessonEnd: null, health: { ...((b.health ?? {}) as Record<string, unknown>), lockedAt: new Date().toISOString() } });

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
    // Sınıf adı kuralı (KURALLAR 3.6): ana programın öneki yazılmaz
    const allClasses = await db.select({ name: classGroups.name }).from(classGroups).where(eq(classGroups.schoolId, school.id));
    const main = mainClassProgram(allClasses.map((c) => c.name));
    const label = (n: string | null | undefined) => (n ? classDisplayName(n, main) : null);
    const open = board.unlockedUntil && board.unlockedUntil > now;
    reply.header('Cache-Control', 'no-store');
    return {
      serverTime: now.toISOString(),
      timezone: school.timezone,
      // Okulun saati ile UTC farkı (dakika): tahta saat dilimi kütüphanesine gerek duymadan okulun saatini bilir
      utcOffsetMin: Math.round((day.secondsOfDay - ((now.getUTCHours() * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds()) % 86400) + 86400 * 1.5) % 86400 / 60 - 720),
      date: day.date,
      // Okul adı panodaki gibi: ad ve türü ayrı satırda; logo panoya yüklenen logo
      school: { ...splitSchoolName(school.name, school.settings?.schoolType), logoUrl: school.logoUrl ?? null, primary: school.settings?.primaryColor ?? null },
      board: { roomTitle: sharedRoomLabels(school.name, school.settings?.schoolType).here, id: board.id, name: board.name, className: board.classGroupId ? label(names.get(board.classGroupId)) : null, floor: board.floor, breakExempt: board.breakExempt, channel: board.channel, openers: school.settings?.boardOpeners ?? 'all', kind: board.kind, needsSetup: board.needsSetup },
      remove: Boolean(board.removeRequestedAt),
      periods: day.periods,
      lessons: [...day.lessons.entries()].map(([no, l]) => ({ no, subject: l.subject, teachers: l.teacherIds.map((id) => day.staff.get(id) ?? '').filter(Boolean), ...(l.className ? { className: label(l.className) } : {}) })),
      duty: day.duty,
      lock: open ? { unlockedUntil: board.unlockedUntil!.toISOString(), lessonEnd: board.lessonEnd } : null,
      exam: activeExam(board, now),
      announcements: await lockAnnouncements(db, school.id, now, zonedParts(now, school.timezone).weekday),
      emergency: school.emergency ? { title: EMERGENCY_INFO[school.emergency.type].title, instructions: EMERGENCY_INFO[school.emergency.type].instructions, message: school.emergency.message } : null,
      // Güncelleme: kanalın bildirimi (sürüm, paket, imza); kurulum ders saatinde yapılmaz
      // Dersler bittikten sonra: açılan tahta bu kadar dakika sonra kilitlenir; kullanılmayan tahta kendini kapatır
      // Ses üst sınırı (yüzde): tahtaya özel ya da okulun; 100 sınır yok
      volumeMax: board.volumeMax ?? school.settings?.boardVolumeMax ?? 100,
      // USB bellek: kilitliyken engel (varsayılan), her zaman engel (idare açınca serbest) ya da engel yok
      usb: school.settings?.boardUsb ?? 'locked',
      // Gürültü uyarısı: okul açtıysa ve tahtada kapatılmadıysa; tahta kilitliyken teneffüs, öğle arası ve boş derste ölçer
      noise: { on: school.settings?.boardNoise === true && !board.noiseOff, level: school.settings?.boardNoiseLevel ?? 'mid' },
      // Başka biri açınca (ve gün sonunda) tarayıcıdaki hesaplar kapatılır
      cleanSessions: school.settings?.boardCleanSessions ?? true,
      afterHours: { minutes: school.settings?.boardAfterHoursMin ?? 30, shutdown: school.settings?.boardAutoShutdown ?? true },
      update: { channel: board.channel, manifestUrl: manifestUrl(board.channel) },
      // Kilit ekranı arka planı: hazır tema ya da okulun görseli (yalnızca bu okulun yüklediği görsel)
      lockBg: lockBackground(school),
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
    // Panoda bir şey değişince (duyuru, acil durum, zil, nöbet) tahta planı yeniden alır
    const offBus = app.deps.bus.subscribe(board.schoolId, (e) => {
      if (e.type === 'content') send('plan', { type: 'plan' });
    });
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
      offBus();
    });
  });

  /** Tahtanın durumu: sürüm, sağlık, internetsiz açılışlar ve kurcalama */
  app.post('/api/board/status', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { board, school } = await resolveBoard(req);
    const body = parse(statusSchema, req.body);
    const now = nowFor(req);
    const prev = (board.health ?? {}) as Record<string, unknown>;
    // Kilit durumu ve kilit ekranı sağlığı: sunucu beklenenle karşılaştırır (liste ve idare bildirimi)
    const health: Record<string, unknown> = body.health ? { ...body.health, os: body.os ?? null, locked: body.locked ?? null, at: now.toISOString() } : { ...prev };
    const cond = boardCondition({ online: true, health, unlockedUntil: board.unlockedUntil, examActive: Boolean(activeExam(board, now)) }, now, false);
    // "Kilit ekranı çalışmıyor" yalnızca art arda iki bildirimde (en az bir dakika) sürerse sorun sayılır: kilit ekranı
    // kısa süre yeniden başlarken ya da tahta yeni açılırken bildirim gitmez
    const problem = cond === 'unlocked' || (cond === 'ui' && prev.uiAlive === false) ? cond : null;
    // Aynı sorun düzelmeden ikinci kez bildirilmez
    if (problem && prev.alerted !== problem) {
      const admins = await db.select({ userId: memberships.userId }).from(memberships).where(and(eq(memberships.schoolId, board.schoolId), inArray(memberships.role, ['owner', 'admin'])));
      const text = problem === 'ui' ? 'kilit ekranı çalışmıyor (kapatılmış ya da donmuş olabilir)' : 'süresi bittiği hâlde kilitlenmedi';
      await tell(app.deps, school.id, admins.map((a) => a.userId), { kind: 'board-problem', title: `${board.name}: sorun`, body: `${board.name} ${text}.`, to: '/akilli-tahtalar', url: '/tahta', key: `board-problem:${board.id}:${problem}:${now.toISOString().slice(0, 13)}` });
    }
    health.alerted = problem;
    if (typeof prev.lockedAt === 'string' && health.lockedAt === undefined) health.lockedAt = prev.lockedAt;
    // Tahta kendini kilitledi ama sunucuya iletemedi (internet kesikti): son açılıştan sonraysa sunucu da kilitli sayar
    const selfLocks = (body.events ?? []).filter((e) => e.action === 'auto-lock').map((e) => Date.parse(e.at)).filter((t) => Number.isFinite(t));
    let unlockPatch = {};
    if (selfLocks.length && board.unlockedUntil && board.unlockedUntil > now) {
      const [last] = await db.select({ at: boardEvents.createdAt }).from(boardEvents).where(and(eq(boardEvents.boardId, board.id), eq(boardEvents.action, 'unlock'))).orderBy(desc(boardEvents.createdAt)).limit(1);
      if (!last || Math.max(...selfLocks) > last.at.getTime()) {
        unlockPatch = { unlockedUntil: null, unlockedBy: null, lessonEnd: null };
        health.lockedAt = new Date(Math.max(...selfLocks)).toISOString();
      }
    }
    await db
      .update(boards)
      .set({ agentVersion: body.version ?? board.agentVersion, health, lastSeenAt: new Date(), lastIp: req.ip ?? null, ...unlockPatch })
      .where(eq(boards.id, board.id));
    for (const e of body.events ?? []) {
      const at = new Date(e.at);
      await db.insert(boardEvents).values({ schoolId: board.schoolId, boardId: board.id, action: e.action, note: e.note ?? null, createdAt: Number.isNaN(at.getTime()) ? new Date() : at });
    }
    // Kurcalama (art arda yanlış kod, kaldırma koduyla silme, kilit ekranının kapatılması): idareye, tahta başına saatte bir
    const tamper = (body.events ?? []).filter((e) => e.action === 'tamper');
    if (tamper.length) {
      const admins = await db.select({ userId: memberships.userId }).from(memberships).where(and(eq(memberships.schoolId, board.schoolId), inArray(memberships.role, ['owner', 'admin'])));
      const what = [...new Set(tamper.map((e) => e.note ?? 'kurcalama'))].join(', ');
      await tell(app.deps, school.id, admins.map((a) => a.userId), { kind: 'board-problem', title: `${board.name}: kurcalama`, body: `${board.name}: ${what}.`, to: '/akilli-tahtalar', url: '/tahta', key: `board-tamper:${board.id}:${now.toISOString().slice(0, 13)}` });
    }
    return reply.status(204).send();
  });

  /** Tahtanın üstündeki "+2 dk": sunucudaki kural aynı (dersin bitişinden en çok 10 dk sonrasına kadar), kayda düşer */
  app.post('/api/board/extend', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const { board, school } = await resolveBoard(req);
    const now = nowFor(req);
    if (!board.unlockedUntil || board.unlockedUntil <= now || !board.lessonEnd) throw badRequest('Tahta açık değil ya da ders sonrası açılmış; uzatılamaz.');
    const cur = zonedParts(board.unlockedUntil, school.timezone);
    const hhmm = `${String(cur.hour).padStart(2, '0')}:${String(cur.minute).padStart(2, '0')}`;
    const next = todayAt(now, school.timezone, extendUntil(hhmm, board.lessonEnd));
    if (next.getTime() <= board.unlockedUntil.getTime()) return { ok: false, until: board.unlockedUntil.toISOString(), reason: 'En çok dersin bitişinden 10 dakika sonrasına kadar uzatılır.' };
    await db.update(boards).set({ unlockedUntil: next }).where(eq(boards.id, board.id));
    boardHub.send(board.id, { type: 'unlock', until: next.toISOString(), by: null, lessonEnd: board.lessonEnd });
    await db.insert(boardEvents).values({ schoolId: board.schoolId, boardId: board.id, action: 'extend', note: 'tahtadan' });
    return { ok: true, until: next.toISOString() };
  });

  /** Tahtanın üstündeki "Şimdi kilitle" ve görev çubuğundaki "Kilitle" */
  app.post('/api/board/lock', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { board } = await resolveBoard(req);
    await db.update(boards).set(lockedNow(board)).where(eq(boards.id, board.id));
    await db.insert(boardEvents).values({ schoolId: board.schoolId, boardId: board.id, action: 'lock', note: 'tahtadan' });
    return reply.status(204).send();
  });

  /* ---------- Tahtadan telefona dosya ---------- */

  /** Tahta, açık olduğu sırada seçilen dosyayı tahtayı açan öğretmene gönderir (internetsiz kodla açılan tahtada kimin
   * açtığı bilinmediği için gönderilemez). Dosya 24 saat tutulur. */
  app.post('/api/board/outbox', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const { board, school } = await resolveBoard(req);
    const now = nowFor(req);
    if (!board.unlockedBy || !board.unlockedUntil || board.unlockedUntil <= now) throw new HttpError(409, 'Tahtayı açan öğretmen bilinmiyor. Dosya, karekodla açılmış tahtadan telefona gönderilir.');
    await db.delete(boardOutbox).where(lt(boardOutbox.expiresAt, now));
    let file;
    try {
      file = await req.file({ limits: { fileSize: BOARD_FILE_MAX_MB * 1024 * 1024, files: 1 } });
    } catch {
      throw badRequest('Dosya okunamadı.');
    }
    if (!file) throw badRequest('Dosya bulunamadı.');
    const meta = boardFileName(file.filename);
    if (!meta) throw badRequest('Bu dosya türü gönderilemez.');
    let data: Buffer;
    try {
      data = await file.toBuffer();
    } catch {
      throw badRequest(`Dosya en çok ${BOARD_FILE_MAX_MB} MB olabilir.`);
    }
    if (!data.length) throw badRequest('Dosya boş.');
    await db.insert(boardOutbox).values({ schoolId: board.schoolId, boardId: board.id, userId: board.unlockedBy, name: meta.name, size: data.length, contentType: meta.type, data, expiresAt: new Date(now.getTime() + BOARD_FILE_KEEP_H * 3600_000) });
    await tell(app.deps, school.id, [board.unlockedBy], {
      kind: 'board-outbox',
      title: `${board.name}: dosyanız geldi`,
      body: 'Tahtadan gönderdiğiniz dosyalar telefonunuzda. 24 saat içinde kaydedin.',
      to: '/',
      url: '/tahta/gelen',
      // Aynı dakikada gelen dosyalar tek bildirim
      key: `board-outbox:${board.id}:${board.unlockedBy}:${now.toISOString().slice(0, 16)}`,
    });
    return { ok: true, name: meta.name };
  });

  /** Tahtaya gönderilen ve henüz indirilmemiş dosyalar */
  app.get('/api/board/files', async (req, reply) => {
    const { board } = await resolveBoard(req);
    const rows = await db
      .select({ id: boardFiles.id, name: boardFiles.name, size: boardFiles.size, contentType: boardFiles.contentType, at: boardFiles.createdAt, by: users.fullName, userId: boardFiles.userId })
      .from(boardFileTargets)
      .innerJoin(boardFiles, eq(boardFiles.id, boardFileTargets.fileId))
      .leftJoin(users, eq(users.id, boardFiles.userId))
      .where(and(eq(boardFileTargets.boardId, board.id), isNull(boardFileTargets.deliveredAt), gt(boardFiles.expiresAt, new Date())))
      .orderBy(asc(boardFiles.createdAt));
    reply.header('Cache-Control', 'no-store');
    // who: gönderenin tahtaya özgü izi (açılıştaki "who" ile aynı): tahta, açan öğretmenin dosya gönderip
    // göndermediğini kimliğini bilmeden anlar ("Telefona gönder" yalnızca o zaman görünür)
    return rows.map(({ userId, ...r }) => ({ ...r, who: userId ? sha256(`${board.id}:${userId}`).slice(0, 16) : null }));
  });

  app.get('/api/board/files/:id', async (req, reply) => {
    const { board } = await resolveBoard(req);
    const { id } = req.params as { id: string };
    if (!UUID_RE.test(id)) throw notFound();
    const [row] = await db
      .select({ name: boardFiles.name, contentType: boardFiles.contentType, data: boardFiles.data })
      .from(boardFileTargets)
      .innerJoin(boardFiles, eq(boardFiles.id, boardFileTargets.fileId))
      .where(and(eq(boardFileTargets.boardId, board.id), eq(boardFileTargets.fileId, id), gt(boardFiles.expiresAt, new Date())));
    if (!row) throw notFound('Dosya bulunamadı ya da süresi doldu.');
    reply.header('Content-Type', row.contentType).header('Cache-Control', 'no-store');
    return reply.send(Buffer.from(row.data));
  });

  /** Tahta dosyayı indirdi: sunucudaki kopya, bütün tahtalar indirince silinir */
  app.post('/api/board/files/:id/received', async (req, reply) => {
    const { board } = await resolveBoard(req);
    const { id } = req.params as { id: string };
    if (!UUID_RE.test(id)) throw notFound();
    await db.update(boardFileTargets).set({ deliveredAt: new Date() }).where(and(eq(boardFileTargets.boardId, board.id), eq(boardFileTargets.fileId, id)));
    const left = await db.select({ b: boardFileTargets.boardId }).from(boardFileTargets).where(and(eq(boardFileTargets.fileId, id), isNull(boardFileTargets.deliveredAt)));
    if (!left.length) await db.delete(boardFiles).where(eq(boardFiles.id, id));
    return reply.status(204).send();
  });

  /** Kurulum anahtarıyla kendiliğinden bağlanma: tahta okula "adı verilmedi" olarak eklenir */
  app.post('/api/board/enroll', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = parse(z.object({ key: z.string().trim().toUpperCase().max(40), hostname: z.string().trim().max(60).optional() }), req.body);
    const [k] = await db
      .select()
      .from(boardEnrollKeys)
      .where(and(eq(boardEnrollKeys.keyHash, sha256(body.key.replace(/[^A-Z0-9]/g, ''))), isNull(boardEnrollKeys.revokedAt), gt(boardEnrollKeys.expiresAt, new Date())));
    if (!k) throw boardInvalid('Kurulum anahtarı geçersiz, süresi dolmuş ya da iptal edilmiş.');
    const token = randomToken(BOARD_TOKEN_PREFIX);
    const boardSecret = randomBytes(32).toString('base64url');
    const [board] = await db
      .insert(boards)
      .values({ schoolId: k.schoolId, name: `Adı verilmedi${body.hostname ? ` (${body.hostname})` : ''}`.slice(0, 60), needsSetup: true, kind: 'class', tokenHash: sha256(token), secret: encryptSecret(boardSecret, env.JWT_SECRET), lastSeenAt: new Date(), lastIp: req.ip ?? null })
      .returning({ id: boards.id });
    await db.update(boardEnrollKeys).set({ used: k.used + 1 }).where(eq(boardEnrollKeys.id, k.id));
    return reply.status(201).send({ token, secret: boardSecret, boardId: board!.id });
  });

  /** Arıza bildirilince tahtanın kendi testi: yalnızca bu tahtanın açık ve henüz test edilmemiş arızasına yazılır */
  app.post('/api/board/diagnosis', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { board } = await resolveBoard(req);
    const num = z.number().finite().nullable().catch(null);
    const str = z.string().trim().max(120).nullable().catch(null);
    const body = parse(
      z.object({
        faultId: z.string().regex(UUID_RE),
        checks: z.object({ touch: num, displays: num, audio: num, muted: z.boolean().nullable().catch(null), latencyMs: num, diskFreePct: num, clockOffsetSec: num, uptimeSec: num }),
        device: z.object({ model: str, serial: str, os: str, version: str }),
      }),
      req.body,
    );
    await db
      .update(boardFaults)
      .set({ diagnosis: { checks: body.checks, device: body.device }, diagnosedAt: new Date() })
      .where(and(eq(boardFaults.id, body.faultId), eq(boardFaults.boardId, board.id), isNull(boardFaults.resolvedAt), isNull(boardFaults.diagnosedAt)));
    return reply.status(204).send();
  });

  /** Sınıftaki "Gördüm": çağrı görüldü (yalnızca bu tahtanın, 2 dakikası dolmamış çağrısı) */
  app.post('/api/board/calls/:id/seen', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { board } = await resolveBoard(req);
    const { id } = req.params as { id: string };
    if (!UUID_RE.test(id)) throw notFound();
    await db
      .update(boardCalls)
      .set({ seenAt: new Date() })
      .where(and(eq(boardCalls.id, id), eq(boardCalls.boardId, board.id), isNull(boardCalls.seenAt), gt(boardCalls.createdAt, new Date(Date.now() - CALL_SEEN_MS))));
    return reply.status(204).send();
  });

  /** Toplu kurulum: bu tahtanın bekleyen işleri (tahta kilitliyken ve ders dışındayken sorar) */
  app.get('/api/board/jobs', async (req, reply) => {
    const { board } = await resolveBoard(req);
    const rows = await db
      .select({ id: boardJobs.id, kind: boardJobs.kind, params: boardJobs.params })
      .from(boardJobResults)
      .innerJoin(boardJobs, eq(boardJobs.id, boardJobResults.jobId))
      .where(and(eq(boardJobResults.boardId, board.id), eq(boardJobResults.status, 'pending')))
      .orderBy(asc(boardJobs.createdAt));
    reply.header('Cache-Control', 'no-store');
    return rows.map((r) => ({ ...r, params: r.kind === 'wifi' ? { ...r.params, password: decryptSecret(r.params.password ?? '', jobKey()) ?? '' } : r.params }));
  });

  app.post('/api/board/jobs/:id/result', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { board } = await resolveBoard(req);
    const { id } = req.params as { id: string };
    if (!UUID_RE.test(id)) throw notFound();
    const body = parse(z.object({ ok: z.boolean(), error: z.string().trim().max(200).optional() }), req.body);
    await db
      .update(boardJobResults)
      .set({ status: body.ok ? 'done' : 'failed', error: body.ok ? null : body.error || 'Kurulamadı', updatedAt: new Date() })
      .where(and(eq(boardJobResults.jobId, id), eq(boardJobResults.boardId, board.id)));
    await forgetSecret(id);
    // Okulun .deb dosyası: bütün tahtalara gönderilen kurulum bitince sunucudan silinir (deneme kurulumunda kalır)
    const [job] = await db.select({ kind: boardJobs.kind, params: boardJobs.params }).from(boardJobs).where(eq(boardJobs.id, id));
    if (job?.kind === 'deb' && job.params.debId && !job.params.pilot) await forgetDeb(job.params.debId);
    return reply.status(204).send();
  });

  /** .deb dosyası: okulun kendi yüklediği ya da platformun doğruladığı; tahta indirince SHA-256 ile denetler */
  app.get('/api/board/debs/:id', async (req, reply) => {
    const { board } = await resolveBoard(req);
    const { id } = req.params as { id: string };
    if (!UUID_RE.test(id)) throw notFound();
    const [d] = await db.select({ schoolId: boardDebs.schoolId, size: boardDebs.size, sha256: boardDebs.sha256 }).from(boardDebs).where(eq(boardDebs.id, id));
    if (!d || !d.sha256 || (d.schoolId && d.schoolId !== board.schoolId)) throw notFound('Dosya sunucuda yok. Yeniden yükleyin.');
    reply.header('Content-Type', 'application/vnd.debian.binary-package').header('Content-Length', String(d.size)).header('Cache-Control', 'no-store').header('X-Sha256', d.sha256);
    return reply.send(debStream(db, id));
  });

  /** Paket denemesinin sonucu (tahta apt-get -s ile bakar, hiçbir şey kurmaz) */
  app.post('/api/board/pkgcheck/:id', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { board } = await resolveBoard(req);
    const { id } = req.params as { id: string };
    const c = pkgChecks.get(id);
    if (!c || c.boardId !== board.id || c.result) throw notFound();
    const s = z.string().trim().max(80);
    const body = parse(
      z.union([
        z.object({ error: z.string().trim().max(200) }),
        z.object({
          ok: z.boolean(),
          packages: z.array(s).max(10),
          installed: z.boolean(),
          count: z.number().int().min(0).max(100_000),
          sizeMb: z.number().min(0).max(1_000_000).nullable(),
          removes: z.array(s).max(30),
          blocked: z.array(s).max(10).optional(),
          summary: z.string().trim().max(200).nullable(),
          version: z.string().trim().max(80).nullable().optional(),
          maintainer: z.string().trim().max(200).nullable().optional(),
          scripts: z.array(s).max(10).optional(),
          addsRepo: z.boolean().optional(),
        }),
      ]),
      req.body,
    );
    c.result = 'error' in body ? { error: body.error || 'Deneme yapılamadı.' } : body;
    // .deb denemesi: paket adı, sürüm ve sonuç dosyanın yanına yazılır (bütün tahtalara göndermede bakılır)
    if (c.debId && !('error' in body)) {
      await db
        .update(boardDebs)
        .set({ pkg: body.packages[0] ?? null, version: body.version ?? null, inspection: { ...body, boardName: c.boardName } })
        .where(and(eq(boardDebs.id, c.debId), eq(boardDebs.schoolId, c.schoolId)));
    }
    return reply.status(204).send();
  });

  /** Tahta programı kaldırmadan hemen önce bildirir: tahta listeden silinir */
  app.post('/api/board/removed', async (req, reply) => {
    const { board } = await resolveBoard(req);
    await db.delete(boards).where(eq(boards.id, board.id));
    return reply.status(204).send();
  });

  /* ================= Okul (kullanıcı) ================= */

  const base = '/api/schools/:schoolId/boards';
  const member = { preHandler: [app.authenticate, schoolGuard()] };
  // Tahta yönetimi: idare, "Ekranlar" yetkisi ve tahta sorumluları (Genel Ayarlar › Görevlendirmeler)
  const boardManagerGuard = async (req: FastifyRequest) => {
    if (!req.ctx.boardManager) throw forbidden('Akıllı tahtaları idare ve tahta sorumluları yönetir.');
  };
  const manage = { preHandler: [app.authenticate, schoolGuard(), boardManagerGuard] };
  const boardAdmin = (req: FastifyRequest) => isAdmin(req) || req.ctx.boardManager;

  /** İdare: müdür ve müdür yardımcısı (destek erişimiyle giren platform yöneticisi değil) */
  const isAdmin = (req: FastifyRequest) => !req.ctx.isSupport && (req.ctx.role === 'owner' || req.ctx.role === 'admin');
  const actorOf = (req: FastifyRequest) => ({ admin: boardAdmin(req), teacherId: req.ctx.teacherId ?? null });

  async function loadBoard(req: FastifyRequest, id?: string) {
    const boardId = id ?? (req.params as { id: string }).id;
    if (!UUID_RE.test(boardId)) throw notFound();
    const [b] = await db.select().from(boards).where(and(eq(boards.id, boardId), eq(boards.schoolId, req.ctx.schoolId)));
    if (!b) throw notFound('Tahta bulunamadı.');
    return b;
  }

  const purge = async () => {
    await db.delete(boardEvents).where(lt(boardEvents.createdAt, new Date(Date.now() - EVENT_KEEP_DAYS * 86400_000)));
    // Giderilen arızalar bir yıl sonra silinir
    await db.delete(boardFaults).where(lt(boardFaults.resolvedAt, new Date(Date.now() - 365 * 86400_000)));
  };

  async function toPublic(rows: Board[], req: FastifyRequest) {
    const names = await classNames(db, rows.map((r) => r.classGroupId).filter((x): x is string => Boolean(x)));
    const now = nowFor(req);
    // Ders saatleri okulun genel ziliyle (kapalı tahta ders dışında sorun sayılmaz)
    const hours = rows.length ? inSchoolHours(await boardDay(db, req.ctx.school as typeof schools.$inferSelect, { ...rows[0]!, classGroupId: null, floor: null, kind: 'class' }, now)) : false;
    const showWho = req.ctx.boardManager;
    // Son sürüm: yayım bildirimi (testte ağa çıkılmaz) ya da tahtaların son denetimde bildirdiği en yeni sürüm
    const latest = new Map<string, string | null>();
    for (const ch of new Set(rows.map((r) => r.channel))) {
      let v = env.NODE_ENV === 'test' ? null : await latestRelease(manifestUrl(ch));
      for (const r of rows) {
        const seen = ((r.health as { update?: { latest?: unknown } } | null)?.update?.latest ?? null) as string | null;
        if (r.channel === ch && typeof seen === 'string' && (!v || versionLess(v, seen))) v = seen;
      }
      latest.set(ch, v);
    }
    const openerIds = [...new Set(rows.map((r) => r.unlockedBy).filter((x): x is string => Boolean(x)))];
    const openers = new Map<string, string>();
    for (const id of openerIds) {
      const [u] = await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, id));
      if (u) openers.set(id, u.fullName);
    }
    // Bugün açılanlar (tasarım 2A): kartta açan, saat ve nasıl açıldığı; kilitliyse son açan. Yalnızca yönetene
    const opens = new Map<string, { by: string | null; at: Date; how: 'scan' | 'remote' | 'bio' | 'code' }>();
    if (showWho && rows.length) {
      const dayStart = todayAt(now, req.ctx.school.timezone, '00:00');
      const ev = await db
        .select({ boardId: boardEvents.boardId, action: boardEvents.action, note: boardEvents.note, at: boardEvents.createdAt, by: users.fullName })
        .from(boardEvents)
        .leftJoin(users, eq(users.id, boardEvents.userId))
        .where(and(eq(boardEvents.schoolId, req.ctx.schoolId), inArray(boardEvents.action, ['unlock', 'offline-unlock']), gte(boardEvents.createdAt, dayStart)))
        .orderBy(asc(boardEvents.createdAt));
      for (const e of ev) {
        const how = e.action === 'offline-unlock' ? 'code' : e.note === 'uzaktan' ? 'remote' : e.note === 'parmak izi' ? 'bio' : 'scan';
        opens.set(e.boardId, { by: e.by ?? null, at: e.at, how });
      }
    }
    return rows.map((b) => ({
      id: b.id,
      name: b.name,
      classGroupId: b.classGroupId,
      className: b.classGroupId ? (names.get(b.classGroupId) ?? null) : null,
      floor: b.floor,
      breakExempt: b.breakExempt,
      channel: b.channel,
      kind: b.kind,
      roomClassIds: b.roomClassIds ?? [],
      roomSubjects: b.roomSubjects ?? [],
      needsSetup: b.needsSetup,
      removeRequested: Boolean(b.removeRequestedAt),
      paired: Boolean(b.tokenHash),
      online: boardHub.isOnline(b.id),
      condition: boardCondition({ online: boardHub.isOnline(b.id), health: (b.health ?? null) as Record<string, unknown> | null, unlockedUntil: b.unlockedUntil, examActive: Boolean(activeExam(b, now)) }, now, hours),
      lastSeenAt: b.lastSeenAt,
      agentVersion: b.agentVersion,
      /** Kanalın son sürümü (bilinmiyorsa null): panelde "Güncel" ya da "Açılınca güncellenecek" hapı */
      latestVersion: latest.get(b.channel) ?? null,
      health: showWho ? (b.health ?? null) : null,
      // Kapalı (çevrimdışı) tahta açık görünmez: tahta yeniden açılınca kilitli başlar
      unlocked: b.unlockedUntil && b.unlockedUntil > now && boardHub.isOnline(b.id) ? { until: b.unlockedUntil, by: showWho && b.unlockedBy ? (openers.get(b.unlockedBy) ?? null) : null } : null,
      /** Bugün son açılış (yönetene): açan, saat ve yol (karekod, uzaktan, parmak izi, internetsiz kod) */
      lastOpen: showWho ? (opens.get(b.id) ?? null) : undefined,
      exam: activeExam(b, now),
      // Öğretmenin kendi açtığı (ya da sınavını başlattığı) tahta: Bugün'deki "Tahta" düğmesi doğrudan buna gider
      mine: Boolean((b.unlockedBy === req.ctx.userId && b.unlockedUntil && b.unlockedUntil > now) || (b.exam?.byUserId === req.ctx.userId && activeExam(b, now))),
      lessonEnd: b.unlockedUntil && b.unlockedUntil > now ? b.lessonEnd : null,
      volumeMax: b.volumeMax ?? null,
      noiseOff: b.noiseOff,
      planPos: b.planPos ?? null,
      placeName: b.placeName ?? null,
      plan: b.plan ?? null,
    }));
  }

  app.get(base, member, async (req) => {
    const rows = await db.select().from(boards).where(eq(boards.schoolId, req.ctx.schoolId)).orderBy(asc(boards.floor), asc(boards.name));
    const list = await toPublic(rows, req);
    // Açık arızalar tahtanın kartında görünür
    const open = await db.select({ boardId: boardFaults.boardId, category: boardFaults.category }).from(boardFaults).where(and(eq(boardFaults.schoolId, req.ctx.schoolId), isNull(boardFaults.resolvedAt)));
    return list.map((b) => ({ ...b, openFaults: [...new Set(open.filter((f) => f.boardId === b.id).map((f) => f.category))] }));
  });

  /** Öğretmenin tahtadan gelen dosyaları (24 saat) */
  app.get(`${base}/outbox`, member, async (req) => {
    const rows = await db
      .select({ id: boardOutbox.id, boardName: boards.name, name: boardOutbox.name, size: boardOutbox.size, contentType: boardOutbox.contentType, createdAt: boardOutbox.createdAt, expiresAt: boardOutbox.expiresAt })
      .from(boardOutbox)
      .innerJoin(boards, eq(boards.id, boardOutbox.boardId))
      .where(and(eq(boardOutbox.schoolId, req.ctx.schoolId), eq(boardOutbox.userId, req.ctx.userId), gt(boardOutbox.expiresAt, nowFor(req))))
      .orderBy(desc(boardOutbox.createdAt));
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), expiresAt: r.expiresAt.toISOString() }));
  });
  app.get(`${base}/outbox/:fileId`, member, async (req, reply) => {
    const { fileId } = req.params as { fileId: string };
    if (!UUID_RE.test(fileId)) throw notFound();
    const [row] = await db
      .select({ name: boardOutbox.name, contentType: boardOutbox.contentType, data: boardOutbox.data })
      .from(boardOutbox)
      .where(and(eq(boardOutbox.id, fileId), eq(boardOutbox.schoolId, req.ctx.schoolId), eq(boardOutbox.userId, req.ctx.userId), gt(boardOutbox.expiresAt, nowFor(req))));
    if (!row) throw notFound('Dosya bulunamadı ya da süresi doldu.');
    reply.header('Content-Type', row.contentType).header('Cache-Control', 'no-store').header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(row.name)}`);
    return reply.send(Buffer.from(row.data));
  });

  /** Tahtadan gelen dosyayı sil (yalnızca kendisininki); `all` ise kişinin bütün dosyaları */
  app.delete(`${base}/outbox/:fileId`, member, async (req, reply) => {
    const { fileId } = req.params as { fileId: string };
    const own = and(eq(boardOutbox.schoolId, req.ctx.schoolId), eq(boardOutbox.userId, req.ctx.userId));
    if (fileId === 'all') {
      await db.delete(boardOutbox).where(own);
      return reply.status(204).send();
    }
    if (!UUID_RE.test(fileId)) throw notFound();
    const gone = await db.delete(boardOutbox).where(and(own, eq(boardOutbox.id, fileId))).returning({ id: boardOutbox.id });
    if (!gone.length) throw notFound('Dosya bulunamadı.');
    return reply.status(204).send();
  });

  /* ---------- Arıza bildirimi ---------- */

  /** Okulun seçtiği tahta sorumluları (hâlâ üyeyse) ve idare */
  async function faultPeople(req: FastifyRequest) {
    const rows = await db.select({ userId: memberships.userId, role: memberships.role }).from(memberships).where(eq(memberships.schoolId, req.ctx.schoolId));
    const ids = new Set(rows.map((r) => r.userId));
    const contacts = ((req.ctx.school as typeof schools.$inferSelect).settings?.boardFaultContacts ?? []).filter((id) => ids.has(id));
    const admins = rows.filter((r) => r.role === 'owner' || r.role === 'admin').map((r) => r.userId);
    return { contacts, admins };
  }
  async function canSeeFaults(req: FastifyRequest) {
    if (req.ctx.boardManager) return true;
    return (await faultPeople(req)).contacts.includes(req.ctx.userId);
  }

  /** Öğretmen telefondan arıza bildirir; aynı tahtada aynı türden açık arıza varsa yenisi açılmaz */
  app.post(`${base}/:id/faults`, { ...member, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (req) => {
    const b = await loadBoard(req);
    const body = parse(z.object({ category: z.enum(BOARD_FAULT_KINDS), note: z.string().trim().max(300).optional() }), req.body);
    const [dup] = await db.select({ id: boardFaults.id }).from(boardFaults).where(and(eq(boardFaults.boardId, b.id), eq(boardFaults.category, body.category), isNull(boardFaults.resolvedAt)));
    if (dup) return { ok: true, duplicate: true };
    const [fault] = await db.insert(boardFaults).values({ schoolId: b.schoolId, boardId: b.id, category: body.category, note: body.note || null, reportedBy: req.ctx.userId }).returning({ id: boardFaults.id });
    // Tahta açık ve bağlıysa kendini test eder; sonuç birkaç saniyede arızanın yanına yazılır
    const tested = boardHub.isOnline(b.id);
    if (tested) boardHub.send(b.id, { type: 'diagnose', faultId: fault!.id });
    const [me] = await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, req.ctx.userId));
    const people = await faultPeople(req);
    const to = (people.contacts.length ? people.contacts : people.admins).filter((id) => id !== req.ctx.userId);
    const label = BOARD_FAULT_LABELS[body.category];
    await tell(app.deps, b.schoolId, to, {
      kind: 'board-fault',
      title: `${b.name}: ${label.toLocaleLowerCase('tr')}`,
      body: `${me?.fullName ?? 'Bir öğretmen'} arıza bildirdi${body.note ? `: “${body.note}”` : '.'}`,
      to: '/akilli-tahtalar?sekme=arizalar',
      url: '/tahta/arizalar',
      push: { body: 'Bir öğretmen arıza bildirdi. Ayrıntı uygulamada.' },
    });
    return { ok: true, duplicate: false, tested };
  });

  /** Arıza listesi: açıklar ve son 90 günde giderilenler (idare, tahta yönetimi ve tahta sorumluları) */
  app.get(`${base}/faults`, member, async (req) => {
    if (!(await canSeeFaults(req))) throw forbidden('Arızaları idare ve tahta sorumluları görür.');
    const since = new Date(Date.now() - 90 * 86400_000);
    const rows = await db
      .select({ f: boardFaults, boardName: boards.name, lastSeenAt: boards.lastSeenAt, unlockedUntil: boards.unlockedUntil })
      .from(boardFaults)
      .innerJoin(boards, eq(boards.id, boardFaults.boardId))
      .where(and(eq(boardFaults.schoolId, req.ctx.schoolId), gte(boardFaults.createdAt, since)))
      .orderBy(desc(boardFaults.createdAt));
    const userIds = [...new Set(rows.flatMap((r) => [r.f.reportedBy, r.f.resolvedBy]).filter((x): x is string => Boolean(x)))];
    const names = new Map(userIds.length ? (await db.select({ id: users.id, fullName: users.fullName }).from(users).where(inArray(users.id, userIds))).map((u) => [u.id, u.fullName]) : []);
    const now = new Date();
    return rows.map(({ f, boardName, lastSeenAt, unlockedUntil }) => ({
      id: f.id,
      boardId: f.boardId,
      boardName,
      category: f.category,
      note: f.note,
      // Tahtanın testi: olası neden, servis bilgisi ve ayrıntılar (tahta kapalıysa yok, son görülme gösterilir)
      diagnosis: f.diagnosis ? { ...f.diagnosis, cause: faultCause(f.category, f.diagnosis.checks), at: f.diagnosedAt?.toISOString() ?? null } : null,
      online: boardHub.isOnline(f.boardId),
      locked: !(unlockedUntil && unlockedUntil > now),
      lastSeenAt: lastSeenAt?.toISOString() ?? null,
      reportedBy: f.reportedBy ? (names.get(f.reportedBy) ?? null) : null,
      createdAt: f.createdAt.toISOString(),
      resolvedAt: f.resolvedAt?.toISOString() ?? null,
      resolvedBy: f.resolvedBy ? (names.get(f.resolvedBy) ?? null) : null,
    }));
  });

  app.post(`${base}/faults/:faultId/resolve`, member, async (req) => {
    if (!(await canSeeFaults(req))) throw forbidden('Arızayı idare ve tahta sorumluları giderildi olarak işaretler.');
    const { faultId } = req.params as { faultId: string };
    if (!UUID_RE.test(faultId)) throw notFound();
    const [f] = await db
      .update(boardFaults)
      .set({ resolvedAt: new Date(), resolvedBy: req.ctx.userId })
      .where(and(eq(boardFaults.id, faultId), eq(boardFaults.schoolId, req.ctx.schoolId), isNull(boardFaults.resolvedAt)))
      .returning({ id: boardFaults.id });
    if (!f) throw notFound('Arıza bulunamadı ya da zaten giderildi.');
    await purge();
    return { ok: true };
  });

  /**
   * Arızadan tahtayı yeniden başlatma (idare ve tahta sorumluları). Ders sürerken açık tahta kapanmasın diye yalnızca
   * kilitliyken; tahta da komutu aldığında kendisi kilitli olduğunu yeniden denetler.
   */
  app.post(`${base}/:id/restart`, { ...member, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (req) => {
    if (!(await canSeeFaults(req))) throw forbidden('Tahtayı idare ve tahta sorumluları yeniden başlatır.');
    const b = await loadBoard(req);
    if (!boardHub.isOnline(b.id)) throw badRequest('Tahtaya şu an ulaşılamıyor.');
    if (b.unlockedUntil && b.unlockedUntil > new Date()) throw badRequest('Tahta şu an kullanılıyor. Kilitlenince yeniden başlatılabilir.');
    boardHub.send(b.id, { type: 'restart' });
    await db.insert(boardEvents).values({ schoolId: b.schoolId, boardId: b.id, userId: req.ctx.userId, action: 'restart' });
    await audit(req, 'update', 'Akıllı tahta yeniden başlatma', b.id, b.name);
    return { ok: true };
  });

  /* ---------- Sınıfa çağrı ---------- */

  const callSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('student'), classGroupId: z.string().regex(UUID_RE), schoolNo: z.string().trim().min(1, 'Okul numarasını yazın.').max(12), place: z.string().trim().min(2, 'Nereye çağrıldığını yazın.').max(60) }),
    z.object({ kind: z.literal('note'), classGroupId: z.string().regex(UUID_RE), note: z.string().trim().min(2, 'Notu yazın.').max(140) }),
  ]);

  /** Tahtada görünen metin: öğrenci adı yazmaz */
  const callText = (c: { kind: 'student' | 'note'; schoolNo: string | null; place: string | null; note: string | null }) =>
    c.kind === 'student' ? `${c.schoolNo} numaralı öğrenci ${c.place}` : (c.note ?? '');

  /**
   * İdare sınıfa çağrı gönderir. Tahta kilitli ya da bağlı değilse çağrı tahtaya gitmez, hemen "Görülmedi" olur.
   * Öğrencinin adı yalnızca tahtayı açan öğretmenin bildirim kutusuna gider; telefon bildirimi adsızdır.
   */
  app.post(`${base}/calls`, { ...member, config: { rateLimit: { max: 60, timeWindow: '1 hour' } } }, async (req, reply) => {
    if (!isAdmin(req)) throw forbidden('Sınıfa çağrıyı idare gönderir.');
    const body = parse(callSchema, req.body);
    const [cls] = await db.select({ id: classGroups.id, name: classGroups.name }).from(classGroups).where(and(eq(classGroups.id, body.classGroupId), eq(classGroups.schoolId, req.ctx.schoolId)));
    if (!cls) throw notFound('Sınıf bulunamadı.');
    const [b] = await db.select().from(boards).where(and(eq(boards.schoolId, req.ctx.schoolId), eq(boards.classGroupId, cls.id), eq(boards.kind, 'class')));
    if (!b) throw badRequest('Bu sınıfta akıllı tahta yok.');
    let student: { fullName: string } | undefined;
    if (body.kind === 'student') {
      [student] = await db.select({ fullName: students.fullName }).from(students).where(and(eq(students.schoolId, req.ctx.schoolId), eq(students.schoolNo, body.schoolNo), eq(students.classGroupId, cls.id)));
      if (!student) throw badRequest(`${body.schoolNo} numaralı öğrenci bu sınıfta yok.`);
    }
    const now = nowFor(req);
    const delivered = boardHub.isOnline(b.id) && Boolean(b.unlockedUntil && b.unlockedUntil > now);
    const values = { kind: body.kind, schoolNo: body.kind === 'student' ? body.schoolNo : null, place: body.kind === 'student' ? body.place : null, note: body.kind === 'note' ? body.note : null };
    const [row] = await db.insert(boardCalls).values({ schoolId: req.ctx.schoolId, boardId: b.id, classGroupId: cls.id, ...values, sentBy: req.ctx.userId, delivered }).returning();
    await db.delete(boardCalls).where(and(eq(boardCalls.schoolId, req.ctx.schoolId), lt(boardCalls.createdAt, new Date(Date.now() - 86400_000))));
    if (delivered) {
      boardHub.send(b.id, { type: 'call', id: row!.id, title: body.kind === 'student' ? 'İdareden çağrı' : 'İdareden not', text: callText(row!) });
      if (b.unlockedBy && b.unlockedBy !== req.ctx.userId) {
        const all = await db.select({ name: classGroups.name }).from(classGroups).where(eq(classGroups.schoolId, req.ctx.schoolId));
        const label = classDisplayName(cls.name, mainClassProgram(all.map((c) => c.name)));
        await tell(app.deps, req.ctx.schoolId, [b.unlockedBy], {
          kind: 'board-call',
          title: `İdareden ${body.kind === 'student' ? 'çağrı' : 'not'} · ${label}`,
          body: body.kind === 'student' ? `${student!.fullName} (${body.schoolNo}) ${body.place} çağrılıyor.` : body.note,
          to: '/',
          url: '/',
          push: { body: body.kind === 'student' ? 'Sınıfınızdan bir öğrenci çağrılıyor. Ayrıntı uygulamada.' : 'İdareden not var. Ayrıntı uygulamada.' },
        });
      }
    }
    return reply.status(201).send({ id: row!.id, delivered });
  });

  /** Bugün gönderilen çağrılar: Görüldü / Görülmedi / Gönderildi (2 dakika dolmadıysa) */
  app.get(`${base}/calls`, member, async (req) => {
    if (!isAdmin(req)) throw forbidden('Çağrıları idare görür.');
    const rows = await db
      .select({ c: boardCalls, className: classGroups.name })
      .from(boardCalls)
      .leftJoin(classGroups, eq(classGroups.id, boardCalls.classGroupId))
      .where(and(eq(boardCalls.schoolId, req.ctx.schoolId), gte(boardCalls.createdAt, new Date(Date.now() - 12 * 3600_000))))
      .orderBy(desc(boardCalls.createdAt))
      .limit(50);
    const all = await db.select({ name: classGroups.name }).from(classGroups).where(eq(classGroups.schoolId, req.ctx.schoolId));
    const main = mainClassProgram(all.map((c) => c.name));
    const now = Date.now();
    return rows.map(({ c, className }) => ({
      id: c.id,
      className: className ? classDisplayName(className, main) : null,
      kind: c.kind,
      text: callText(c),
      createdAt: c.createdAt.toISOString(),
      seenAt: c.seenAt?.toISOString() ?? null,
      status: c.seenAt ? 'seen' : !c.delivered || now - c.createdAt.getTime() > CALL_SEEN_MS ? 'missed' : 'sent',
    }));
  });

  /** Sınıf tahtası: sınıf; atölye: kullanan sınıflar ve dersler (sınıf alanı boş kalır) */
  const placeOf = (body: z.infer<typeof boardSchema>) => {
    const kind = body.kind ?? (body.classGroupId ? 'class' : 'workshop');
    return kind === 'workshop'
      ? { kind, classGroupId: null, roomClassIds: body.roomClassIds ?? [], roomSubjects: body.roomSubjects ?? [] }
      : { kind, classGroupId: body.classGroupId ?? null, roomClassIds: null, roomSubjects: null };
  };

  /** Meslek alanı branşlı öğretmen (atölye tahtasının sınıflarını ve derslerini düzenler) */
  async function isVocationalTeacher(req: FastifyRequest) {
    const t = req.ctx.teacherId;
    if (!t) return false;
    const [row] = await db
      .select({ name: teacherBranches.name, vocational: teacherBranches.vocational })
      .from(teachers)
      .innerJoin(teacherBranches, eq(teacherBranches.id, teachers.branchId))
      .where(and(eq(teachers.id, t), eq(teachers.schoolId, req.ctx.schoolId)));
    return Boolean(row && branchIsVocational(row));
  }

  /** Tahta formu için: kat listesi (nöbet yerleri, bina dışındakiler hariç), sınıflar, dersler */
  app.get(`${base}/options`, member, async (req) => {
    const school = req.ctx.school as typeof schools.$inferSelect;
    const areaRows = await db.selectDistinct({ area: duties.area }).from(duties).where(eq(duties.schoolId, school.id));
    const outdoor = new Set((school.settings?.boardOutdoorAreas ?? []).map((a) => normalizeName(a)));
    // Aynı yer farklı yazılmış olabilir ("Bahçe" / "BAHÇE", fazladan boşluk): bir kez listelenir
    const byKey = new Map<string, string>();
    for (const r of areaRows) {
      const name = r.area.trim().replace(/\s+/g, ' ');
      if (name && !byKey.has(normalizeName(name))) byKey.set(normalizeName(name), name);
    }
    const areas = [...byKey.values()].sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
    const classes = await db.select({ id: classGroups.id, name: classGroups.name }).from(classGroups).where(eq(classGroups.schoolId, school.id));
    const subjectRows = await db.selectDistinct({ subject: timetableEntries.subject, classGroupId: timetableEntries.classGroupId }).from(timetableEntries).where(eq(timetableEntries.schoolId, school.id));
    // Atölye formunda yalnızca seçilen sınıfların dersleri gösterilir
    const classSubjects: Record<string, string[]> = {};
    for (const r of subjectRows) {
      const list = (classSubjects[r.classGroupId] ??= []);
      if (r.subject.trim() && !list.includes(r.subject.trim())) list.push(r.subject.trim());
    }
    for (const k of Object.keys(classSubjects)) classSubjects[k]!.sort((a, b) => a.localeCompare(b, 'tr'));
    return {
      areas,
      floors: areas.filter((a) => !outdoor.has(normalizeName(a))),
      // Seçili olanlar listedeki yazımla döner (seçim düğmeleri doğru işaretlensin)
      outdoorAreas: areas.filter((a) => outdoor.has(normalizeName(a))),
      classes: classes.sort((a, b) => a.name.localeCompare(b.name, 'tr', { numeric: true })),
      subjects: [...new Set(subjectRows.map((r) => r.subject.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'tr')),
      classSubjects,
      canManage: req.ctx.boardManager,
      canEditRoom: req.ctx.boardManager || (await isVocationalTeacher(req)),
    };
  });

  /** Atölye tahtasının sınıfları ve dersleri: idare ve meslek öğretmenleri */
  app.put(`${base}/:id/room`, member, async (req) => {
    const b = await loadBoard(req);
    if (!(req.ctx.boardManager || (await isVocationalTeacher(req)))) throw forbidden('Atölye ayarını idare ve meslek öğretmenleri değiştirir.');
    if (b.kind !== 'workshop') throw badRequest('Bu bir sınıf tahtası; atölye ayarı yok.');
    const body = parse(z.object({ roomClassIds: z.array(z.uuid()).max(60), roomSubjects: z.array(z.string().trim().min(1).max(80)).max(60) }), req.body);
    const [updated] = await db.update(boards).set({ roomClassIds: body.roomClassIds, roomSubjects: body.roomSubjects }).where(eq(boards.id, b.id)).returning();
    await audit(req, 'update', 'Akıllı tahta atölye ayarı', b.id, b.name);
    boardHub.send(b.id, { type: 'plan' });
    return (await toPublic([updated!], req))[0];
  });

  /* ---------- Kurulum anahtarı (toplu kurulum) ---------- */

  const ENROLL_KEEP_DAYS = 7;
  app.get(`${base}/enroll-keys`, manage, async (req) => {
    return db
      .select({ id: boardEnrollKeys.id, expiresAt: boardEnrollKeys.expiresAt, used: boardEnrollKeys.used, createdAt: boardEnrollKeys.createdAt })
      .from(boardEnrollKeys)
      .where(and(eq(boardEnrollKeys.schoolId, req.ctx.schoolId), isNull(boardEnrollKeys.revokedAt), gt(boardEnrollKeys.expiresAt, new Date())))
      .orderBy(desc(boardEnrollKeys.createdAt));
  });

  /** Anahtar yalnızca bir kez gösterilir (sunucuda özeti tutulur) */
  app.post(`${base}/enroll-keys`, manage, async (req, reply) => {
    const raw = pairingCode() + pairingCode().slice(0, 6) + pairingCode().slice(0, 4);
    const key = raw.slice(0, 12);
    const expiresAt = new Date(Date.now() + ENROLL_KEEP_DAYS * 86400_000);
    const [row] = await db.insert(boardEnrollKeys).values({ schoolId: req.ctx.schoolId, keyHash: sha256(key), createdBy: req.ctx.userId, expiresAt }).returning({ id: boardEnrollKeys.id });
    await audit(req, 'create', 'Tahta kurulum anahtarı', row!.id, '');
    return reply.status(201).send({ id: row!.id, key: `${key.slice(0, 4)}-${key.slice(4, 8)}-${key.slice(8, 12)}`, expiresAt });
  });

  app.delete(`${base}/enroll-keys/:keyId`, manage, async (req, reply) => {
    const { keyId } = req.params as { keyId: string };
    if (!UUID_RE.test(keyId)) throw notFound();
    await db.update(boardEnrollKeys).set({ revokedAt: new Date() }).where(and(eq(boardEnrollKeys.id, keyId), eq(boardEnrollKeys.schoolId, req.ctx.schoolId)));
    return reply.status(204).send();
  });

  /* ---------- Programı kaldırma ---------- */

  /** Uzaktan kaldır: tahta açıksa hemen, kapalıysa açılınca kaldırır (idare) */
  app.post(`${base}/:id/remove`, member, async (req) => {
    if (!boardAdmin(req)) throw forbidden('Programı tahtadan idare ve tahta sorumluları kaldırır.');
    const b = await loadBoard(req);
    await db.update(boards).set({ removeRequestedAt: new Date() }).where(eq(boards.id, b.id));
    boardHub.send(b.id, { type: 'remove' });
    await audit(req, 'delete', 'Akıllı tahta programı', b.id, b.name);
    return { ok: true, online: boardHub.isOnline(b.id) };
  });

  /** Kaldırma kodu: internet yoksa tahtadaki "kod gir" alanına yazılır (idare; 30 sn) */
  app.post(`${base}/:id/remove-code`, member, async (req) => {
    if (!boardAdmin(req)) throw forbidden('Kaldırma kodunu idare ve tahta sorumluları alır.');
    const b = await loadBoard(req);
    const secret = secretOf(b);
    if (!secret) throw badRequest('Tahta eşleşmemiş.');
    await db.insert(boardEvents).values({ schoolId: b.schoolId, boardId: b.id, userId: req.ctx.userId, action: 'remove-code' });
    return { code: offlineCode(secret, 'remove', nowFor(req).getTime()) };
  });

  /** Yer adı okulda tektir (büyük-küçük harf ayrımı yok); boşsa null */
  async function placeNameFor(req: FastifyRequest, raw: string | null | undefined, selfId: string | null) {
    const name = raw?.trim().replace(/\s+/g, ' ') || null;
    if (!name) return null;
    const same = await db
      .select({ id: boards.id })
      .from(boards)
      .where(and(eq(boards.schoolId, req.ctx.schoolId), sql`lower(${boards.placeName}) = ${name.toLocaleLowerCase('tr')}`));
    if (same.some((x) => x.id !== selfId)) throw badRequest(`“${name}” yer adı başka bir tahtada kullanılıyor.`);
    return name;
  }

  /** Tahtada görünen 6 haneli kodla eşleştirme */
  app.post(`${base}/pair`, manage, async (req, reply) => {
    const body = parse(boardSchema.extend({ code: z.string().trim().toUpperCase().length(6, 'Tahtadaki 6 haneli kodu girin.') }), req.body);
    const [pairing] = await db.select().from(boardPairings).where(and(eq(boardPairings.code, body.code), isNull(boardPairings.boardId), gt(boardPairings.expiresAt, new Date())));
    if (!pairing) throw badRequest('Kod bulunamadı ya da süresi doldu. Tahtadaki güncel kodu girin.');
    const [board] = await db
      .insert(boards)
      .values({ schoolId: req.ctx.schoolId, ...placeOf(body), name: body.name, floor: body.floor || null, placeName: await placeNameFor(req, body.placeName, null), breakExempt: body.breakExempt ?? false, channel: body.channel ?? 'stable' })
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
        needsSetup: false,
        ...(body.kind !== undefined || body.classGroupId !== undefined ? placeOf(body) : {}),
        ...(body.floor !== undefined ? { floor: body.floor || null } : {}),
        ...(body.placeName !== undefined ? { placeName: await placeNameFor(req, body.placeName, b.id) } : {}),
        ...(body.breakExempt !== undefined ? { breakExempt: body.breakExempt } : {}),
        ...(body.channel !== undefined ? { channel: body.channel } : {}),
        ...(body.volumeMax !== undefined ? { volumeMax: body.volumeMax } : {}),
        ...(body.noiseOff !== undefined ? { noiseOff: body.noiseOff } : {}),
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
  async function unlock(req: FastifyRequest, b: Board, how: 'scan' | 'remote' | 'bio') {
    const school = req.ctx.school as typeof schools.$inferSelect;
    const now = nowFor(req);
    const day = await boardDay(db, school, b, now);
    // "Bütün öğretmenler" (varsayılan) yalnızca karekodla: uzaktan açmada dersin öğretmeni, nöbetçi ve idare
    const anyTeacher = how === 'scan' && (school.settings?.boardOpeners ?? 'all') === 'all';
    let access = accessFor(day, b, actorOf(req), anyTeacher);
    // Parmak iziyle (karekodsuz): yalnızca o saatte o sınıfta dersi olan ya da o derse görevlendirilen öğretmen
    if (how === 'bio') {
      if (school.settings?.boardBioUnlock === false) throw forbidden('Okulunuzda parmak iziyle açma kapalı. Tahtadaki karekodu okutun.');
      const own = accessFor(day, b, { admin: false, teacherId: req.ctx.teacherId ?? null }, false);
      if (!own.allowed || (own.as !== 'lesson' && own.as !== 'cover'))
        access = { allowed: false, phase: own.phase, reason: 'Parmak iziyle yalnızca şu an dersiniz olan sınıfın tahtası açılır. Tahtadaki karekodu okutun.', nextOpen: null };
      else access = own;
    }
    // İnternet kesildiğinde tahtanın bağlantısı sunucuda dakikalarca açık görünebilir: tahta son 90 saniyede durum
    // bildirmediyse (dakikada bir bildirir) bağlı sayılmaz, telefona internetsiz kod verilir
    const fresh = Boolean(b.lastSeenAt && now.getTime() - b.lastSeenAt.getTime() < 90_000);
    const online = boardHub.isOnline(b.id) && fresh;
    if (!access.allowed) return { ok: false as const, board: b.name, phase: access.phase, reason: access.reason, nextOpen: access.nextOpen, online };
    const until = todayAt(now, school.timezone, access.until);
    const lessonEnd = periodNow(day)?.end ?? null;
    await db.update(boards).set({ unlockedUntil: until, unlockedBy: req.ctx.userId, lessonEnd }).where(eq(boards.id, b.id));
    await recordBoardOpen(db, b, (req.ctx.school as typeof schools.$inferSelect).timezone, now).catch(() => undefined);
    // Açanın adı tahtadaki "Tahta açık" kartında görünür (sınıfta zaten bulunan öğretmen ya da idareci)
    const [opener] = await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, req.ctx.userId));
    boardHub.send(b.id, { type: 'unlock', until: until.toISOString(), by: opener?.fullName ?? null, lessonEnd, admin: access.as === 'admin', who: sha256(`${b.id}:${req.ctx.userId}`).slice(0, 16) });
    await db.insert(boardEvents).values({ schoolId: b.schoolId, boardId: b.id, userId: req.ctx.userId, action: 'unlock', via: access.as, note: how === 'remote' ? 'uzaktan' : how === 'bio' ? 'parmak izi' : null });
    // Dersi önceden hazırlama: dersin kendi öğretmeni açtıysa o derse eklediği içerik tahtaya gider
    const p = periodNow(day);
    if (access.as === 'lesson' && p) await sendPreps(b, req.ctx.userId, day.date, p.no);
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
    if (!(await useNonce(db, qr.nonce, qr.exp, nowFor(req)))) throw badRequest('Bu karekod zaten kullanıldı. Tahtadaki yeni karekodu okutun.');
    // Kurulum anahtarıyla bağlanmış, adı verilmemiş tahta: idare okutunca kurulum formu açılır
    if (b.needsSetup) {
      if (req.ctx.boardManager) return reply.send({ setup: true, boardId: b.id, board: b.name });
      return reply.send({ ok: false, boardId: b.id, board: b.name, phase: 'setup', reason: 'Bu tahta henüz kurulmadı; idare okutarak sınıfını ve katını seçer.', nextOpen: null, online: boardHub.isOnline(b.id) });
    }
    // Kural gereği açılmadıysa da 200: sonuçta neden ve ne zaman açılabileceği yazar (ok: false)
    const r = await unlock(req, b, 'scan');
    return reply.send({ ...r, boardId: b.id });
  });

  /**
   * Kilit ekranındaki sayıyla açma (kamera okumazsa "Sayıyı yaz"): sayı karekodla aynı sırdan türer, 30 sn geçerli,
   * bir kez kullanılır. Açma kuralı karekodla aynıdır.
   */
  app.post(`${base}/scan-code`, { ...member, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { code } = parse(z.object({ code: z.string().trim().max(20) }), req.body);
    const rows = await db.select().from(boards).where(eq(boards.schoolId, req.ctx.schoolId));
    const list = rows.flatMap((b) => {
      const secret = secretOf(b);
      return secret ? [{ id: b.id, secret }] : [];
    });
    const hits = matchScanCode(list, code, nowFor(req).getTime());
    if (!hits.length) throw badRequest('Sayı yanlış ya da süresi geçti. Tahtadaki güncel sayıyı yazın.');
    if (hits.length > 1) throw badRequest('Bu sayı birden çok tahtaya uyuyor. Tahtadaki yeni sayıyı yazın.');
    const hit = hits[0]!;
    const digits = code.replace(/\s/g, '');
    if (!(await useNonce(db, `sayi:${hit.id}:${hit.step}:${digits}`, (hit.step + 1) * 30, nowFor(req))))
      throw badRequest('Bu sayı zaten kullanıldı. Tahtadaki yeni sayıyı yazın.');
    const b = rows.find((x) => x.id === hit.id)!;
    if (b.needsSetup) {
      if (req.ctx.boardManager) return reply.send({ setup: true, boardId: b.id, board: b.name });
      return reply.send({ ok: false, boardId: b.id, board: b.name, phase: 'setup', reason: 'Bu tahta henüz kurulmadı; idare okutarak sınıfını ve katını seçer.', nextOpen: null, online: boardHub.isOnline(b.id) });
    }
    const r = await unlock(req, b, 'scan');
    return reply.send({ ...r, boardId: b.id });
  });

  app.post(`${base}/:id/unlock`, member, async (req, reply) => {
    const b = await loadBoard(req);
    const { bio } = parse(z.object({ bio: z.boolean().optional() }), req.body ?? {});
    const r = await unlock(req, b, bio ? 'bio' : 'remote');
    return reply.send({ ...r, boardId: b.id });
  });

  /**
   * Öğretmenin şu anki dersinin tahtası (parmak iziyle açma, tasarım 4B): o saatte o sınıfta dersi olan ya da o derse
   * görevlendirilen öğretmen. Okul kapattıysa ya da şu an dersi yoksa board: null.
   */
  app.get(`${base}/my-lesson`, member, async (req) => {
    const school = req.ctx.school as typeof schools.$inferSelect;
    const t = req.ctx.teacherId;
    if (!t || school.settings?.boardBioUnlock === false) return { board: null };
    const now = nowFor(req);
    const z0 = zonedParts(now, school.timezone);
    // Aday sınıflar: bugün dersi ya da görevlendirmesi olanlar (her tahta için gün hesabı yapılmasın)
    const lessonClasses = await db
      .selectDistinct({ id: timetableEntries.classGroupId })
      .from(timetableEntries)
      .where(and(eq(timetableEntries.schoolId, school.id), eq(timetableEntries.teacherId, t), eq(timetableEntries.weekday, z0.weekday)));
    const coverClasses = await db
      .selectDistinct({ id: lessonCovers.classGroupId })
      .from(lessonCovers)
      .where(and(eq(lessonCovers.schoolId, school.id), eq(lessonCovers.teacherId, t), eq(lessonCovers.date, z0.isoDate)));
    const ids = new Set([...lessonClasses, ...coverClasses].map((r) => r.id).filter((x): x is string => Boolean(x)));
    if (!ids.size) return { board: null };
    const rows = await db.select().from(boards).where(eq(boards.schoolId, school.id));
    const cands = rows.filter((b) => b.tokenHash && !b.needsSetup && (b.kind === 'workshop' ? (b.roomClassIds ?? []).some((c) => ids.has(c)) : b.classGroupId && ids.has(b.classGroupId)));
    for (const b of cands) {
      const day = await boardDay(db, school, b, now);
      const a = accessFor(day, b, { admin: false, teacherId: t }, false);
      if (a.allowed && (a.as === 'lesson' || a.as === 'cover')) {
        const names = await classNames(db, b.classGroupId ? [b.classGroupId] : []);
        const open = Boolean(b.unlockedUntil && b.unlockedUntil > now);
        return { board: { id: b.id, name: b.name, className: b.classGroupId ? (names.get(b.classGroupId) ?? null) : null, kind: b.kind, periodNo: a.periodNo, until: a.until, open } };
      }
    }
    return { board: null };
  });

  /** Kilitle: idare, bugünün nöbetçisi, o an açabilen kişi */
  async function canLock(req: FastifyRequest, b: Board) {
    if (boardAdmin(req)) return true;
    // Tahtayı açan kişi kendi açtığını kilitler
    if (b.unlockedBy && b.unlockedBy === req.ctx.userId) return true;
    const school = req.ctx.school as typeof schools.$inferSelect;
    const day = await boardDay(db, school, b, nowFor(req));
    const t = req.ctx.teacherId;
    if (t && day.dutyTeacherIds.includes(t)) return true;
    return accessFor(day, b, actorOf(req)).allowed;
  }

  app.post(`${base}/:id/lock`, member, async (req) => {
    const b = await loadBoard(req);
    if (!(await canLock(req, b))) throw forbidden('Bu tahtayı kilitleme yetkiniz yok.');
    await db.update(boards).set(lockedNow(b)).where(eq(boards.id, b.id));
    boardHub.send(b.id, { type: 'lock', reason: 'manual' });
    await db.insert(boardEvents).values({ schoolId: b.schoolId, boardId: b.id, userId: req.ctx.userId, action: 'lock' });
    return { ok: true, delivered: boardHub.isOnline(b.id) };
  });

  /** Kat planı (krokiden): okulun alanları; tahtaların yeri tahta listesinde (plan) */
  app.get(`${base}/plan`, member, async (req) => {
    const rows = await db.select().from(boardPlanAreas).where(eq(boardPlanAreas.schoolId, req.ctx.schoolId)).orderBy(asc(boardPlanAreas.sort), asc(boardPlanAreas.createdAt));
    return rows.map((a) => ({ id: a.id, name: a.name, building: a.building, color: (PLAN_COLOR_KEYS as string[]).includes(a.color) ? a.color : 'indigo', doors: a.doors ?? [], imageUrl: a.imageUrl, sort: a.sort }));
  });

  const pct = z.number().min(0).max(100);
  const planSchema = z.object({
    areas: z
      .array(
        z.object({
          /** Var olan alanın kimliği ya da yeni alan için geçici anahtar */
          key: z.string().min(1).max(60),
          name: z.string().trim().min(1, 'Alana bir ad verin.').max(60),
          building: z.string().trim().max(40).nullable().optional(),
          color: z.enum(PLAN_COLOR_KEYS as [PlanColor, ...PlanColor[]]),
          doors: z.array(z.object({ x: pct, y: pct, vertical: z.boolean() })).max(6),
          imageUrl: z.string().max(300).nullable().optional(),
        }),
      )
      .max(80),
    boards: z.array(z.object({ id: z.uuid(), area: z.string().min(1).max(60).nullable(), x: pct, y: pct, vertical: z.boolean() })).max(600),
  });

  /** Planı bütünüyle kaydeder: listede olmayan alanlar silinir, tahtaların yeri yazılır */
  app.put(`${base}/plan`, manage, async (req) => {
    const body = parse(planSchema, req.body);
    const school = req.ctx.schoolId;
    const keys = new Set<string>();
    for (const a of body.areas) {
      if (keys.has(a.key)) throw badRequest('Plan geçersiz.');
      keys.add(a.key);
      if (a.imageUrl && parseUploadUrl(a.imageUrl)?.schoolId !== school) throw badRequest('Kroki resmi geçersiz.');
    }
    const existing = await db.select({ id: boardPlanAreas.id }).from(boardPlanAreas).where(eq(boardPlanAreas.schoolId, school));
    const own = new Set(existing.map((a) => a.id));
    const mine = await db.select({ id: boards.id }).from(boards).where(eq(boards.schoolId, school));
    const myBoards = new Set(mine.map((b) => b.id));
    await db.transaction(async (tx) => {
      const idOf = new Map<string, string>();
      for (const [i, a] of body.areas.entries()) {
        const values = { name: a.name, building: a.building?.trim() || null, color: a.color, doors: a.doors, imageUrl: a.imageUrl || null, sort: i };
        if (own.has(a.key)) {
          await tx.update(boardPlanAreas).set(values).where(eq(boardPlanAreas.id, a.key));
          idOf.set(a.key, a.key);
        } else {
          const [row] = await tx.insert(boardPlanAreas).values({ schoolId: school, ...values }).returning({ id: boardPlanAreas.id });
          idOf.set(a.key, row!.id);
        }
      }
      const kept = [...idOf.values()];
      await tx.delete(boardPlanAreas).where(and(eq(boardPlanAreas.schoolId, school), kept.length ? sql`${boardPlanAreas.id} not in (${sql.join(kept.map((k) => sql`${k}::uuid`), sql`, `)})` : sql`true`));
      const placed = new Set<string>();
      for (const p of body.boards) {
        if (!myBoards.has(p.id) || placed.has(p.id)) continue;
        const area = p.area ? idOf.get(p.area) : undefined;
        if (!area) continue;
        placed.add(p.id);
        await tx.update(boards).set({ plan: { areaId: area, x: p.x, y: p.y, vertical: p.vertical } }).where(eq(boards.id, p.id));
      }
      // Listede olmayan tahtalar plandan çıkar (Plana yerleştirilmemiş)
      const ids = [...placed];
      await tx.update(boards).set({ plan: null }).where(and(eq(boards.schoolId, school), ids.length ? sql`${boards.id} not in (${sql.join(ids.map((k) => sql`${k}::uuid`), sql`, `)})` : sql`true`));
    });
    await audit(req, 'update', 'Kat planı', null, `${body.areas.length} alan`);
    return { ok: true };
  });

  /** Kullanım raporu: kişi bilgisi yok; tahta tahta ve gün × ders saati (idare) */
  const reportRange = (req: FastifyRequest) => {
    const q = parse(z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }), req.query ?? {});
    const today = zonedParts(nowFor(req), req.ctx.school.timezone).isoDate;
    const from = q.from ?? new Date(Date.parse(`${today}T12:00:00Z`) - 29 * 86400_000).toISOString().slice(0, 10);
    return { from, to: q.to ?? today };
  };
  app.get(`${base}/report`, manage, async (req) => {
    const { from, to } = reportRange(req);
    return boardUsageReport(db, req.ctx.schoolId, from, to);
  });
  app.get(`${base}/report.xlsx`, manage, async (req, reply) => {
    const { from, to } = reportRange(req);
    const r = await boardUsageReport(db, req.ctx.schoolId, from, to);
    const wb = newWorkbook();
    const ws = wb.addWorksheet('Tahta kullanımı');
    ws.columns = [
      { header: 'Tahta', width: 28 },
      { header: 'Derslerde açık (%)', width: 18 },
      { header: 'Açık (dakika)', width: 14 },
      { header: 'Ders (dakika)', width: 14 },
      { header: 'Açılma', width: 10 },
    ];
    styleHeader(ws);
    for (const b of r.boards) ws.addRow([b.name, b.share ?? '', b.openMin, b.lessonMin, b.opens]);
    ws.addRow([]);
    ws.addRow([`${from} – ${to}. Öğretmen adı içermez; derslerde tahtanın açık olduğu süreden hesaplanır.`]);
    const hw = wb.addWorksheet('Gün ve ders saati');
    const days = ['', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma'];
    hw.columns = [{ header: 'Gün', width: 14 }, ...r.periods.map((p) => ({ header: `${p}. ders (%)`, width: 12 }))];
    styleHeader(hw);
    for (let d = 1; d <= 5; d++) hw.addRow([days[d], ...r.periods.map((p) => r.heat.find((h) => h.weekday === d && h.periodNo === p)?.share ?? '')]);
    await audit(req, 'export', 'Akıllı tahta kullanım raporu', null, `${from} – ${to}`);
    return sendXlsx(reply, await toBuffer(wb), exportFileName('tahta-kullanimi', req.ctx.school.name));
  });

  /** Kattaki (ya da okuldaki) bütün tahtaları kilitle: idare ve bugünün nöbetçisi */
  app.post(`${base}/lock-all`, member, async (req) => {
    const { floor, kind } = parse(z.object({ floor: z.string().trim().max(40).nullable().optional(), kind: z.enum(['class', 'workshop']).nullable().optional() }), req.body ?? {});
    const rows = await db.select().from(boards).where(eq(boards.schoolId, req.ctx.schoolId));
    const target = rows.filter((b) => (!floor || b.floor === floor) && (!kind || b.kind === kind));
    if (!boardAdmin(req)) {
      if (!target.length || !(await canLock(req, target[0]!))) throw forbidden('Tahtaları kilitleme yetkiniz yok.');
    }
    for (const b of target) {
      await db.update(boards).set(lockedNow(b)).where(eq(boards.id, b.id));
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
    const allowed = boardAdmin(req) || accessFor(day, b, actorOf(req)).allowed || (req.ctx.teacherId && b.unlockedBy === req.ctx.userId);
    if (!allowed) throw forbidden('Bu tahtanın süresini uzatma yetkiniz yok.');
    const cur = zonedParts(b.unlockedUntil, school.timezone);
    const hhmm = `${String(cur.hour).padStart(2, '0')}:${String(cur.minute).padStart(2, '0')}`;
    const next = todayAt(now, school.timezone, extendUntil(hhmm, b.lessonEnd));
    await db.update(boards).set({ unlockedUntil: next }).where(eq(boards.id, b.id));
    boardHub.send(b.id, { type: 'unlock', until: next.toISOString(), by: null, lessonEnd: b.lessonEnd });
    await db.insert(boardEvents).values({ schoolId: b.schoolId, boardId: b.id, userId: req.ctx.userId, action: 'extend' });
    return { ok: true, until: next.toISOString() };
  });

  /* ---------- Sınav sayacı ---------- */

  const examSchema = z.object({
    minutes: z.number().int().min(1).max(EXAM_MAX_MIN).optional(),
    /** Dersin bitiş ziline kadar */
    toBell: z.boolean().optional(),
    title: z.string().trim().max(80).nullable().optional(),
    note: z.string().trim().max(140).nullable().optional(),
    endNote: z.string().trim().max(140).nullable().optional(),
  });

  /** Başlatma: idare; o an tahtayı açabilen (ders, görevlendirme, nöbet) ya da açık tahtayı açan öğretmen */
  async function canStartExam(req: FastifyRequest, b: Board) {
    if (isAdmin(req)) return true;
    const now = nowFor(req);
    if (b.unlockedBy === req.ctx.userId && b.unlockedUntil && b.unlockedUntil > now) return true;
    const day = await boardDay(db, req.ctx.school as typeof schools.$inferSelect, b, now);
    return accessFor(day, b, actorOf(req)).allowed;
  }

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
    const meta = boardFileName(file.filename);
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

  const jobKey = () => `kurulum:${app.deps.env.DATA_KEY ?? app.deps.env.JWT_SECRET}`;
  /** Wi-Fi şifresi bütün tahtalar bitirince (kurdu ya da hata verdi) silinir */
  async function forgetSecret(jobId: string) {
    const [job] = await db.select({ kind: boardJobs.kind, params: boardJobs.params }).from(boardJobs).where(eq(boardJobs.id, jobId));
    if (!job || job.kind !== 'wifi' || !job.params.password) return;
    const [left] = await db.select({ b: boardJobResults.boardId }).from(boardJobResults).where(and(eq(boardJobResults.jobId, jobId), eq(boardJobResults.status, 'pending'))).limit(1);
    if (!left) await db.update(boardJobs).set({ params: { ...job.params, password: '' } }).where(eq(boardJobs.id, jobId));
  }

  const INSTALLER_ONLY = 'Programı okul müdürü, müdür yardımcıları ve tahta sorumluları kurar ya da kaldırır.';
  const pkgName = z
    .string()
    .trim()
    .toLowerCase()
    .regex(BOARD_PACKAGE_RE, 'Paket adı geçersiz. Paket deposundaki adı yazın (ör. inkscape).')
    .refine((v) => v !== 'okulyayin-tahta', 'Tahta programı buradan kurulup kaldırılmaz.');
  const jobSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('app'), app: z.enum(BOARD_APP_IDS), floor: z.string().trim().max(40).nullable().optional() }),
    z.object({ kind: z.literal('package'), pkg: pkgName, floor: z.string().trim().max(40).nullable().optional() }),
    z.object({ kind: z.literal('remove'), pkg: pkgName, floor: z.string().trim().max(40).nullable().optional() }),
    /** boardId: önce yalnızca bu tahtaya (deneme kurulumu); yoksa bütün tahtalara ya da kata */
    z.object({ kind: z.literal('deb'), debId: z.uuid(), boardId: z.uuid().nullable().optional(), floor: z.string().trim().max(40).nullable().optional() }),
    z.object({
      kind: z.literal('wifi'),
      ssid: z.string().trim().min(1, 'Ağ adını yazın.').max(32, 'Ağ adı en çok 32 karakter olabilir.'),
      password: z.string().min(8, 'Wi-Fi şifresi en az 8 karakter olmalı.').max(63, 'Wi-Fi şifresi en çok 63 karakter olabilir.'),
      floor: z.string().trim().max(40).nullable().optional(),
    }),
    z.object({ kind: z.literal('homepage'), url: z.string().trim().min(4).max(500), floor: z.string().trim().max(40).nullable().optional() }),
    z.object({ kind: z.literal('shortcut'), name: z.string().trim().min(2, 'Kısayolun adını yazın.').max(40), url: z.string().trim().min(4).max(500), floor: z.string().trim().max(40).nullable().optional() }),
  ]);

  /** Kurulumlar ve her birinin tahta tahta durumu */
  app.get(`${base}/jobs`, manage, async (req) => {
    const jobs = await db.select().from(boardJobs).where(eq(boardJobs.schoolId, req.ctx.schoolId)).orderBy(desc(boardJobs.createdAt)).limit(40);
    const results = jobs.length
      ? await db
          .select({ jobId: boardJobResults.jobId, boardId: boardJobResults.boardId, boardName: boards.name, status: boardJobResults.status, error: boardJobResults.error, updatedAt: boardJobResults.updatedAt })
          .from(boardJobResults)
          .innerJoin(boards, eq(boards.id, boardJobResults.boardId))
          .where(inArray(boardJobResults.jobId, jobs.map((j) => j.id)))
      : [];
    return jobs.map((j) => {
      const rows = results.filter((r) => r.jobId === j.id).sort((a, b) => a.boardName.localeCompare(b.boardName, 'tr', { numeric: true }));
      return {
        id: j.id,
        kind: j.kind,
        app: j.kind === 'app' ? j.params.app : null,
        debId: j.kind === 'deb' ? (j.params.debId ?? null) : null,
        pilot: j.kind === 'deb' ? (j.params.pilot ?? null) : null,
        label: j.label,
        floor: j.floor,
        createdAt: j.createdAt.toISOString(),
        total: rows.length,
        done: rows.filter((r) => r.status === 'done').length,
        failed: rows.filter((r) => r.status === 'failed').length,
        boards: rows.map((r) => ({ boardId: r.boardId, name: r.boardName, status: r.status, error: r.error, at: r.updatedAt.toISOString() })),
      };
    });
  });

  app.post(`${base}/jobs`, { ...manage, config: { rateLimit: { max: 30, timeWindow: '1 hour' } } }, async (req, reply) => {
    const body = parse(jobSchema, req.body);
    let params: Record<string, string>;
    let label: string;
    if ((body.kind === 'package' || body.kind === 'remove' || body.kind === 'deb') && !req.ctx.boardInstaller) throw forbidden(INSTALLER_ONLY);
    if (body.kind === 'app') {
      params = { app: body.app };
      label = BOARD_APPS.find((a) => a.id === body.app)!.name;
    } else if (body.kind === 'package' || body.kind === 'remove') {
      params = { pkg: body.pkg };
      label = body.pkg;
    } else if (body.kind === 'deb') {
      const [d] = await db.select().from(boardDebs).where(eq(boardDebs.id, body.debId));
      if (!d || !d.sha256 || (d.schoolId && d.schoolId !== req.ctx.schoolId)) throw notFound('Dosya bulunamadı. Yeniden yükleyin.');
      params = { debId: d.id, sha256: d.sha256 };
      label = d.schoolId ? `${d.pkg ?? d.fileName}${d.version ? ` ${d.version}` : ''}` : d.name;
      if (d.schoolId) {
        const ins = d.inspection as { ok?: boolean } | null;
        if (!ins?.ok) throw badRequest('Önce dosyayı bir tahtada deneyin.');
        if (body.boardId) {
          const [b] = await db.select({ id: boards.id, name: boards.name }).from(boards).where(and(eq(boards.id, body.boardId), eq(boards.schoolId, req.ctx.schoolId)));
          if (!b) throw notFound('Tahta bulunamadı.');
          params.pilot = b.name;
        } else {
          // Bütün tahtalara: önce bir tahtaya kurulmuş ve orada denenmiş olmalı
          const [tried] = await db
            .select({ b: boardJobResults.boardId })
            .from(boardJobResults)
            .innerJoin(boardJobs, eq(boardJobs.id, boardJobResults.jobId))
            .where(and(eq(boardJobs.schoolId, req.ctx.schoolId), eq(boardJobs.kind, 'deb'), sql`${boardJobs.params}->>'debId' = ${d.id}`, eq(boardJobResults.status, 'done')))
            .limit(1);
          if (!tried) throw badRequest('Önce dosyayı bir tahtaya kurup orada deneyin.');
        }
      }
    } else if (body.kind === 'wifi') {
      params = { ssid: body.ssid, password: encryptSecret(body.password, jobKey()) };
      label = body.ssid;
    } else {
      const href = boardLink(body.url);
      if (!href) throw badRequest('Geçerli bir site adresi yazın (ör. eba.gov.tr).');
      params = body.kind === 'shortcut' ? { name: body.name.replace(/[\r\n]/g, ' '), url: href } : { url: href };
      label = body.kind === 'shortcut' ? body.name : new URL(href).host;
    }
    const pilotId = body.kind === 'deb' && params.pilot ? body.boardId : null;
    const targets = (await db.select({ id: boards.id, floor: boards.floor }).from(boards).where(eq(boards.schoolId, req.ctx.schoolId))).filter((b) => (pilotId ? b.id === pilotId : !body.floor || b.floor === body.floor));
    if (!targets.length) throw badRequest('Kurulacak tahta yok.');
    const [job] = await db.insert(boardJobs).values({ schoolId: req.ctx.schoolId, kind: body.kind, params, label, floor: body.floor || null, createdBy: req.ctx.userId }).returning({ id: boardJobs.id });
    await db.insert(boardJobResults).values(targets.map((b) => ({ jobId: job!.id, boardId: b.id })));
    for (const b of targets) boardHub.send(b.id, { type: 'jobs' });
    const what =
      body.kind === 'app' ? 'Program' : body.kind === 'package' ? 'Program kur' : body.kind === 'remove' ? 'Program kaldır' : body.kind === 'deb' ? (params.pilot ? `.deb dosyası (deneme: ${params.pilot})` : '.deb dosyası') : BOARD_JOB_INFO[body.kind].name;
    await audit(req, 'create', 'Tahta kurulumu', job!.id, `${what}: ${label}`);
    return reply.status(201).send({ id: job!.id, count: targets.length });
  });

  /** Okulun kullanılmayan .deb dosyaları: 14 günden eski ve bekleyen kurulumu olmayan */
  async function purgeDebs(schoolId: string) {
    const old = await db
      .select({ id: boardDebs.id })
      .from(boardDebs)
      .where(and(eq(boardDebs.schoolId, schoolId), lt(boardDebs.createdAt, new Date(Date.now() - DEB_KEEP_DAYS * 86400_000))));
    for (const d of old) await forgetDeb(d.id);
  }
  /** Bekleyen kurulumu kalmadıysa okulun .deb dosyası silinir (platformun dosyası kalır) */
  async function forgetDeb(debId: string, force = false) {
    if (!force) {
      const [left] = await db
        .select({ b: boardJobResults.boardId })
        .from(boardJobResults)
        .innerJoin(boardJobs, eq(boardJobs.id, boardJobResults.jobId))
        .where(and(eq(boardJobs.kind, 'deb'), sql`${boardJobs.params}->>'debId' = ${debId}`, eq(boardJobResults.status, 'pending')))
        .limit(1);
      if (left) return;
    }
    await db.delete(boardDebs).where(and(eq(boardDebs.id, debId), sql`${boardDebs.schoolId} is not null`));
  }

  /** .deb yükleme (müdür, müdür yardımcısı, tahta sorumlusu): dosya önce bir tahtada denenir */
  app.post(`${base}/debs`, { ...manage, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (req, reply) => {
    if (!req.ctx.boardInstaller) throw forbidden(INSTALLER_ONLY);
    await purgeDebs(req.ctx.schoolId);
    let file;
    try {
      file = await req.file({ limits: { fileSize: BOARD_DEB_MAX_MB * 1024 * 1024, files: 1 } });
    } catch {
      throw badRequest('Dosya okunamadı.');
    }
    if (!file) throw badRequest('Dosya bulunamadı.');
    const d = await saveDeb(db, file, { schoolId: req.ctx.schoolId, name: file.filename.slice(0, 120), createdBy: req.ctx.userId });
    await audit(req, 'create', '.deb dosyası', d.id, `${d.fileName} (${Math.round(d.size / 1024 / 1024)} MB)`);
    return reply.status(201).send(d);
  });

  /** Platformun doğruladığı programlar: listeden doğrudan kurulur */
  app.get(`${base}/debs/catalog`, manage, async () => {
    return db
      .select({ id: boardDebs.id, name: boardDebs.name, hint: boardDebs.hint, pkg: boardDebs.pkg, version: boardDebs.version, size: boardDebs.size })
      .from(boardDebs)
      .where(and(isNull(boardDebs.schoolId), sql`${boardDebs.sha256} <> ''`))
      .orderBy(asc(boardDebs.name));
  });

  /** Paket denemesi: kapsamdaki, internete bağlı ve yeni sürümlü bir tahtada apt-get -s (hiçbir şey kurulmaz) */
  app.post(`${base}/jobs/check`, { ...manage, config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } }, async (req) => {
    if (!req.ctx.boardInstaller) throw forbidden(INSTALLER_ONLY);
    const body = parse(
      z.union([
        z.object({ pkg: pkgName, action: z.enum(['install', 'remove']), floor: z.string().trim().max(40).nullable().optional() }),
        z.object({ debId: z.uuid(), boardId: z.uuid() }),
      ]),
      req.body,
    );
    for (const [k, v] of pkgChecks) if (Date.now() - v.at > PKG_CHECK_KEEP_MS) pkgChecks.delete(k);
    const rows = await db.select({ id: boards.id, name: boards.name, floor: boards.floor, agentVersion: boards.agentVersion }).from(boards).where(eq(boards.schoolId, req.ctx.schoolId));
    const id = randomUUID();
    if ('debId' in body) {
      // .deb: seçilen tahtada denenir (dosya indirilir, bilgileri okunur, kurulum denenir; hiçbir şey kurulmaz)
      const [d] = await db.select({ sha256: boardDebs.sha256 }).from(boardDebs).where(and(eq(boardDebs.id, body.debId), eq(boardDebs.schoolId, req.ctx.schoolId)));
      if (!d?.sha256) throw notFound('Dosya bulunamadı. Yeniden yükleyin.');
      const b = rows.find((r) => r.id === body.boardId);
      if (!b) throw notFound('Tahta bulunamadı.');
      if (!boardHub.isOnline(b.id)) throw new HttpError(409, 'Tahta şu an internete bağlı değil.');
      if (!b.agentVersion || versionLess(b.agentVersion, BOARD_DEB_MIN_VERSION)) throw new HttpError(409, `Bu tahtada tahta programı ${BOARD_DEB_MIN_VERSION} ya da daha yeni olmalı.`);
      pkgChecks.set(id, { schoolId: req.ctx.schoolId, boardId: b.id, boardName: b.name, debId: body.debId, at: Date.now(), result: null });
      boardHub.send(b.id, { type: 'pkgcheck', id, pkg: '', action: 'deb', debId: body.debId, sha256: d.sha256 });
      return { id, boardName: b.name };
    }
    const scope = rows.filter((b) => !body.floor || b.floor === body.floor);
    if (!scope.length) throw badRequest('Kurulacak tahta yok.');
    const ready = scope.filter((b) => boardHub.isOnline(b.id) && b.agentVersion && !versionLess(b.agentVersion, BOARD_PACKAGE_MIN_VERSION)).sort((a, b) => a.name.localeCompare(b.name, 'tr', { numeric: true }));
    const b = ready[0];
    if (!b) return { id: null, boardName: null };
    pkgChecks.set(id, { schoolId: req.ctx.schoolId, boardId: b.id, boardName: b.name, debId: null, at: Date.now(), result: null });
    boardHub.send(b.id, { type: 'pkgcheck', id, pkg: body.pkg, action: body.action });
    return { id, boardName: b.name };
  });

  app.get(`${base}/jobs/check/:id`, manage, async (req) => {
    const { id } = req.params as { id: string };
    const c = pkgChecks.get(id);
    if (!c || c.schoolId !== req.ctx.schoolId) throw notFound('Deneme bulunamadı. Yeniden deneyin.');
    if (c.result) return { status: 'done' as const, boardName: c.boardName, result: c.result };
    return { status: Date.now() - c.at > PKG_CHECK_WAIT_MS ? ('timeout' as const) : ('waiting' as const), boardName: c.boardName, result: null };
  });

  /** Kurulumu kaldır: bekleyen tahtalarda yapılmaz (kurulmuş olan kaldırılmaz) */
  app.delete(`${base}/jobs/:jobId`, manage, async (req, reply) => {
    const { jobId } = req.params as { jobId: string };
    if (!UUID_RE.test(jobId)) throw notFound();
    const [gone] = await db.delete(boardJobs).where(and(eq(boardJobs.id, jobId), eq(boardJobs.schoolId, req.ctx.schoolId))).returning({ label: boardJobs.label });
    if (!gone) throw notFound('Kurulum bulunamadı.');
    await audit(req, 'delete', 'Tahta kurulumu', jobId, gone.label);
    return reply.status(204).send();
  });

  /** Hata veren tahtalarda yeniden dene */
  app.post(`${base}/jobs/:jobId/retry`, manage, async (req) => {
    const { jobId } = req.params as { jobId: string };
    if (!UUID_RE.test(jobId)) throw notFound();
    const [job] = await db.select({ kind: boardJobs.kind, params: boardJobs.params }).from(boardJobs).where(and(eq(boardJobs.id, jobId), eq(boardJobs.schoolId, req.ctx.schoolId)));
    if (!job) throw notFound('Kurulum bulunamadı.');
    if (job.kind === 'wifi' && !job.params.password) throw badRequest('Wi-Fi şifresi güvenlik için silindi. Yeni bir Wi-Fi kurulumu gönderin.');
    if (job.kind === 'deb') {
      const debId = job.params.debId ?? '';
      const [d] = UUID_RE.test(debId) ? await db.select({ id: boardDebs.id }).from(boardDebs).where(eq(boardDebs.id, debId)) : [];
      if (!d) throw badRequest('Dosya sunucudan silindi. Dosyayı yeniden yükleyin.');
    }
    const rows = await db.update(boardJobResults).set({ status: 'pending', error: null, updatedAt: new Date() }).where(and(eq(boardJobResults.jobId, jobId), eq(boardJobResults.status, 'failed'))).returning({ boardId: boardJobResults.boardId });
    for (const r of rows) boardHub.send(r.boardId, { type: 'jobs' });
    return { ok: true, count: rows.length };
  });

  /* ---------- Dersi önceden hazırlama (tasarım 4A) ---------- */

  /** Hazırlanan içerik tahtaya: dosyalar bilinen yoldan iner, kart "Bu ders için hazırladıklarınız" olarak çıkar */
  async function sendPreps(b: Board, userId: string, date: string, periodNo: number) {
    const rows = await db
      .select()
      .from(lessonPreps)
      .where(and(eq(lessonPreps.userId, userId), eq(lessonPreps.date, date), eq(lessonPreps.periodNo, periodNo), isNull(lessonPreps.sentAt)));
    if (!rows.length) return;
    const files = rows.filter((r) => r.kind === 'file' && r.fileId);
    if (files.length) await db.insert(boardFileTargets).values(files.map((r) => ({ fileId: r.fileId!, boardId: b.id }))).onConflictDoNothing();
    await db.update(lessonPreps).set({ sentAt: new Date() }).where(inArray(lessonPreps.id, rows.map((r) => r.id)));
    boardHub.send(b.id, { type: 'prep', files: files.map((r) => ({ id: r.fileId!, name: r.name })), links: rows.filter((r) => r.kind === 'link' && r.url).map((r) => ({ url: r.url!, name: r.name })) });
    if (files.length) boardHub.send(b.id, { type: 'file' });
  }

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
    const meta = boardFileName(file.filename);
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

  /** "Şimdi güncelle": tahta ders dışında ve kilitliyken ilk uygun anda yeni sürümü kurar */
  app.post(`${base}/update`, manage, async (req) => {
    const { boardId } = parse(z.object({ boardId: z.uuid().nullable().optional() }), req.body ?? {});
    const rows = await db.select({ id: boards.id }).from(boards).where(and(eq(boards.schoolId, req.ctx.schoolId), ...(boardId ? [eq(boards.id, boardId)] : [])));
    for (const b of rows) boardHub.send(b.id, { type: 'update' });
    await audit(req, 'update', 'Akıllı tahta güncellemesi', req.ctx.schoolId, boardId ? '1 tahta' : 'bütün tahtalar');
    return { ok: true, count: rows.length, online: rows.filter((b) => boardHub.isOnline(b.id)).length };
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

/** Tahtada açılacak adres: şemasız yazılana https eklenir; yalnızca http ve https, kullanıcı adı ve şifresiz */
export function boardLink(raw: string): string | null {
  const t = raw.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(t) ? t : `https://${t}`;
  let u: URL;
  try {
    u = new URL(withScheme);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password || !u.hostname.includes('.')) return null;
  return u.toString();
}

/** Kilit ekranı arka planı (tasarım 3B): tema; görsel seçiliyse ve okulun kendi yüklemesiyse görsel ve koyulaştırma */
export function lockBackground(school: typeof schools.$inferSelect) {
  const st = school.settings ?? {};
  const theme = st.boardLockTheme ?? 'teal';
  const img = st.boardLockImageUrl ?? null;
  const own = img ? parseUploadUrl(img)?.schoolId === school.id : false;
  if (theme === 'image' && own) return { theme, imageUrl: img, dim: st.boardLockDim ?? 3 };
  return { theme: theme === 'image' ? 'teal' : theme, imageUrl: null, dim: st.boardLockDim ?? 3 };
}
