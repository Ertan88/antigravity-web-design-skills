import { effectiveChannel } from '../boardReleases.ts';
import { BOARD_ALARM_EVENTS, BOARD_EXTEND_GRACE_SEC, EXTEND_TOO_EARLY, extendOpen, boardEventText, schoolSettingsSchema, sharedRoomLabels, classDisplayName, mainClassProgram, EMERGENCY_INFO, extendUntil, membershipEnd, schoolFeatures, splitSchoolName, zonedParts } from '@okulpano/shared';
import { and, asc, desc, eq, gt, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { UUID_RE } from '../../context.ts';
import {
  boardCalls,
  boardDebs,
  boardJobResults,
  boardJobs,
  boardEnrollKeys,
  boardEvents,
  boardFaults,
  boardOutbox,
  boardFiles,
  boardFileTargets,
  boardPairings,
  boards,
  classGroups,
  lessonPreps,
  memberships,
  schools,
  users,
} from '../../db/schema.ts';
import { activeExam, boardCondition, BOARD_FILE_KEEP_H, BOARD_FILE_MAX_MB, boardDay, boardFileName, boardHub, classNames, todayAt } from '../../lib/boards.ts';
import { debStream } from '../../lib/boardDebs.ts';
import { emptyPlanFor } from '../../lib/boardUpdateNudge.ts';
import { decryptSecret, encryptSecret, pairingCode, randomToken, sha256 } from '../../lib/crypto.ts';
import { badRequest, HttpError, notFound, parse } from '../../lib/errors.ts';
import { contentMatches, CONTENT_MISMATCH } from '../../lib/fileContent.ts';
import { tell } from '../../lib/push.ts';
import { BOARD_TOKEN_PREFIX, PAIRING_TTL_MS, CALL_SEEN_MS, statusSchema, pkgChecks, boardInvalid, lockAnnouncements, lockBackground, lockPano } from './common.ts';

/**
 * Tahta kilitlenmez: paketinde tahta kilidi yok, okul kapalı ya da üyeliği bitmiş. Öğretmenler o okulda tahtayı
 * açamayacağı için tahta kilitli kalmamalı. Tahta planı en geç 10 dakikada bir aldığı için o zaman uygulanır.
 */
const boardLockOff = (school: typeof schools.$inferSelect) => !schoolFeatures(school).boards || !school.isActive || membershipEnd(school) !== null;
import type { Ctx } from './context.ts';

export function deviceRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, env, manifestUrl, nowFor, lockedNow, resolveBoard, jobKey, forgetSecret, forgetDeb } = ctx;

  /** Tahtanın son açılışı son 12 saat içinde internetsiz kodla mı (ya da tahtadan +2 dk ile) ve ardından kilitlenmedi mi */
  async function openedOffline(boardId: string, incoming: { action: string; at: string }[], now: Date): Promise<boolean> {
    const kinds = ['unlock', 'offline-unlock', 'lock', 'auto-lock'];
    const fresh = incoming.filter((e) => kinds.includes(e.action)).map((e) => ({ action: e.action, at: Date.parse(e.at) })).filter((e) => Number.isFinite(e.at));
    const [last] = await db
      .select({ action: boardEvents.action, at: boardEvents.createdAt })
      .from(boardEvents)
      .where(and(eq(boardEvents.boardId, boardId), inArray(boardEvents.action, kinds)))
      .orderBy(desc(boardEvents.createdAt))
      .limit(1);
    const latest = [...fresh, ...(last ? [{ action: last.action, at: last.at.getTime() }] : [])].sort((a, b) => b.at - a.at)[0];
    return latest?.action === 'offline-unlock' && latest.at >= now.getTime() - 12 * 3600_000;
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
    const lockOff = boardLockOff(school);
    // Eski sürümün güncellemesi için kısa süreli zilsiz plan (bkz. boardUpdateNudge)
    const empty = emptyPlanFor(board);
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
      periods: empty ? [] : day.periods,
      lessons: empty ? [] : [...day.lessons.entries()].map(([no, l]) => ({ no, subject: l.subject, teachers: l.teacherIds.map((id) => day.staff.get(id) ?? '').filter(Boolean), ...(l.options ? { className: l.options.map((o) => label(o.className)).join(' veya ') } : l.className ? { className: label(l.className) } : {}) })),
      duty: day.duty,
      // Paket kilidi kapalıysa eski sürümler (lockOff'u bilmeyen) de kilitli kalmasın: plan her alındığında 6 saat açık
      lock: lockOff
        ? { unlockedUntil: new Date(now.getTime() + 6 * 3600_000).toISOString(), lessonEnd: null }
        : open
          ? { unlockedUntil: board.unlockedUntil!.toISOString(), lessonEnd: board.lessonEnd }
          : null,
      exam: activeExam(board, now),
      announcements: await lockAnnouncements(db, school.id, now, zonedParts(now, school.timezone).weekday),
      emergency: school.emergency ? { title: EMERGENCY_INFO[school.emergency.type].title, instructions: EMERGENCY_INFO[school.emergency.type].instructions, message: school.emergency.message } : null,
      // Güncelleme: kanalın bildirimi (sürüm, paket, imza); kurulum ders saatinde yapılmaz
      // Dersler bittikten sonra: açılan tahta bu kadar dakika sonra kilitlenir; kullanılmayan tahta kendini kapatır
      // Ses üst sınırı (yüzde): tahtaya özel ya da okulun; 100 sınır yok
      volumeMax: board.volumeMax ?? school.settings?.boardVolumeMax ?? 100,
      // USB bellek: kilitliyken engel (varsayılan), her zaman engel (idare açınca serbest) ya da engel yok
      usb: school.settings?.boardUsb ?? 'locked',
      // Ön panel tuşları (ses, parlaklık, kaynak), uyku düğmesi ve klavye: kilitliyken kapatılır (sınavda kapatılmaz; güç düğmesi ve dokunmatik çalışır)
      panelKeysLock: school.settings?.boardPanelKeysLock ?? true,
      // Paket: akıllı tahta kilidi okulun paketinde yoksa tahta kilitlemez (0.27.0); veri ve eşleşme durur
      lockOff,
      // Gürültü uyarısı: okul açtıysa ve tahtada kapatılmadıysa; tahta kilitliyken teneffüs, öğle arası ve boş derste ölçer
      noise: { on: school.settings?.boardNoise === true && !board.noiseOff, level: school.settings?.boardNoiseLevel ?? 'mid' },
      // Başka biri açınca (ve gün sonunda) tarayıcıdaki hesaplar kapatılır
      cleanSessions: empty ? false : (school.settings?.boardCleanSessions ?? true),
      afterHours: { minutes: school.settings?.boardAfterHoursMin ?? 30, shutdown: school.settings?.boardAutoShutdown ?? true },
      update: { channel: board.channel, manifestUrl: manifestUrl(await effectiveChannel({ db, env }, board.channel)) },
      // Kilit ekranı arka planı: hazır tema ya da okulun görseli (yalnızca bu okulun yüklediği görsel)
      lockBg: lockBackground(school),
      // Açılış menüsü (GRUB) şifresi: okulun ya da kurulumda bu tahtaya konan şifrenin GRUB özeti; null kullanılmıyor (0.28.0)
      grub: school.boardGrubHash ?? board.grubHash ?? null,
      // Kilit ekranında pano bilgileri (teneffüste ve ders dışında); kapalıysa null ve kilit ekranı eski hâlinde
      pano: empty ? null : await lockPano(db, school, board, day.date, now, day.dutyAll),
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
  app.post('/api/board/status', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const { board, school } = await resolveBoard(req);
    const body = parse(statusSchema, req.body);
    const now = nowFor(req);
    const prev = (board.health ?? {}) as Record<string, unknown>;
    // Kilit durumu ve kilit ekranı sağlığı: sunucu beklenenle karşılaştırır (liste ve idare bildirimi)
    const health: Record<string, unknown> = body.health ? { ...body.health, os: body.os ?? null, locked: body.locked ?? null, until: body.until ?? null, at: now.toISOString() } : { ...prev };
    if (typeof body.locked === 'boolean') boardHub.report(board.id, body.locked);
    const cond = boardCondition({ online: true, health, unlockedUntil: board.unlockedUntil, examActive: Boolean(activeExam(board, now)) }, now, false);
    // "Kilit ekranı çalışmıyor" yalnızca art arda iki bildirimde (en az bir dakika) sürerse sorun sayılır: kilit ekranı
    // kısa süre yeniden başlarken ya da tahta yeni açılırken bildirim gitmez
    // "Kilitlenmedi" de art arda iki bildirimde sürerse sorun sayılır: tahta saati birkaç saniye geride kaldıysa ya da
    // kilitlenme bildirimi yoldaysa bildirim gitmez. Paketinde tahta kilidi olmayan okulda tahta hiç kilitlenmez.
    const lockOff = boardLockOff(school);
    let problem = (cond === 'unlocked' && prev.unlockedSeen === true && !lockOff) || (cond === 'ui' && prev.uiAlive === false) ? cond : null;
    health.unlockedSeen = cond === 'unlocked';
    // İnternetsiz kodla açılmış tahta (0.28.2'den eski sürüm kendi süresini bildirmez): son açılış internetsiz koddansa
    // tahta kendi saatiyle kilitlenir; "kilitlenmedi" denmez
    if (problem === 'unlocked' && (await openedOffline(board.id, body.events ?? [], now))) problem = null;
    // Aynı sorun düzelmeden ikinci kez bildirilmez
    if (problem && prev.alerted !== problem) {
      const admins = await db.select({ userId: memberships.userId }).from(memberships).where(and(eq(memberships.schoolId, board.schoolId), inArray(memberships.role, ['owner', 'admin'])));
      const text = problem === 'ui' ? 'kilit ekranı çalışmıyor (kapatılmış ya da donmuş olabilir)' : 'süresi bittiği hâlde kilitlenmedi';
      await tell(app.deps, school.id, admins.map((a) => a.userId), { kind: 'board-problem', title: `${board.name}: sorun`, body: `${board.name} ${text}.`, to: '/akilli-tahtalar', url: '/tahta', key: `board-problem:${board.id}:${problem}:${now.toISOString().slice(0, 13)}` });
    }
    health.alerted = problem;
    // Bekleyen Pardus güncellemeleri: tahta bildirmediyse (eski sürüm ya da henüz sayılmadı) önceki değer kalır
    if (body.osUpdates) health.osUpdates = { pending: body.osUpdates.pending, checkedAt: body.osUpdates.checkedAt ?? null, reboot: Boolean(body.osUpdates.reboot) };
    else if (prev.osUpdates) health.osUpdates = prev.osUpdates;
    // Kapanış nedeni (tasarım C): hizmet kapanırken son olay olarak bildirir; bağlantı kopunca hap buna göre yazar.
    // Geriye dönük gelen eski kapanışlar (tahta yeniden bağlanınca) sayılmaz.
    const lastEv = [...(body.events ?? [])].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).at(-1);
    const stopKind = lastEv?.action === 'service-stop' ? 'service' : lastEv?.action === 'power-off' ? (lastEv.note?.includes('yeniden başlatıldı') ? 'reboot' : 'off') : lastEv?.action === 'shutdown' || lastEv?.action === 'remote-off' ? 'off' : null;
    if (stopKind && Math.abs(now.getTime() - Date.parse(lastEv!.at)) < 2 * 60_000) health.stop = { kind: stopKind, at: lastEv!.at };
    else delete health.stop;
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
    // Uzaktan kapatmanın sonucu: bekleyen istek "kapandı" ya da "kapanmadı"yı ancak bu bildirimle yazar (KURALLAR 3.8).
    // Geç gelen eski bildirim (tahta internetsiz kalmıştı) yeni bir isteği sonuçlandırmaz.
    for (const e of body.events ?? []) {
      if ((e.action === 'remote-off' || e.action === 'remote-off-refused') && Math.abs(now.getTime() - Date.parse(e.at)) < 60_000) boardHub.reportEvent(board.id, e.action, e.note ?? null);
    }
    // Kurcalama (art arda yanlış kod, kaldırma koduyla silme, kilit ekranının kapatılması, kilit hizmetinin durdurulması,
    // bekçinin müdahalesi): idareye, tahta başına saatte bir
    const tamper = (body.events ?? []).filter((e) => (BOARD_ALARM_EVENTS as readonly string[]).includes(e.action));
    if (tamper.length) {
      const admins = await db.select({ userId: memberships.userId }).from(memberships).where(and(eq(memberships.schoolId, board.schoolId), inArray(memberships.role, ['owner', 'admin'])));
      const what = [...new Set(tamper.map((e) => (e.action === 'tamper' ? (e.note ?? 'kurcalama') : boardEventText(e.action, e.note).toLocaleLowerCase('tr'))))].join(', ');
      await tell(app.deps, school.id, admins.map((a) => a.userId), { kind: 'board-problem', title: `${board.name}: kurcalama`, body: `${board.name}: ${what}.`, to: '/akilli-tahtalar', url: '/tahta', key: `board-tamper:${board.id}:${now.toISOString().slice(0, 13)}` });
    }
    // Canlı bağlantı (SSE) bir mesajı kaçırabilir (bağlantı sessizce koptu, sunucu yeniden başladı): tahta her durum
    // bildiriminde bekleyen dosya sayısını ve açık dersin hazırlığını da alır, kaçırdığını kendisi indirir (0.29.0)
    const [{ n: files } = { n: 0 }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(boardFileTargets)
      .innerJoin(boardFiles, eq(boardFiles.id, boardFileTargets.fileId))
      .where(and(eq(boardFileTargets.boardId, board.id), isNull(boardFileTargets.deliveredAt), gt(boardFiles.expiresAt, now)));
    let prep = null;
    const fresh = (await db.select({ unlockedUntil: boards.unlockedUntil }).from(boards).where(eq(boards.id, board.id)))[0];
    // Yalnızca bu açılışta gidenler: önceki dersin içeriği yeniden çıkmaz
    const [opened] = await db.select({ at: boardEvents.createdAt }).from(boardEvents).where(and(eq(boardEvents.boardId, board.id), eq(boardEvents.action, 'unlock'))).orderBy(desc(boardEvents.createdAt)).limit(1);
    if (fresh?.unlockedUntil && fresh.unlockedUntil > now && opened) {
      const rows = await db
        .select({ kind: lessonPreps.kind, name: lessonPreps.name, url: lessonPreps.url, fileId: lessonPreps.fileId })
        .from(lessonPreps)
        .where(and(eq(lessonPreps.boardId, board.id), eq(lessonPreps.date, zonedParts(now, school.timezone).isoDate), gt(lessonPreps.sentAt, new Date(opened.at.getTime() - 5_000))));
      if (rows.length)
        prep = {
          files: rows.filter((r) => r.kind === 'file' && r.fileId).map((r) => ({ id: r.fileId!, name: r.name })),
          links: rows.filter((r) => r.kind === 'link' && r.url).map((r) => ({ url: r.url!, name: r.name })),
        };
    }
    return { files, prep };
  });

  /** Tahtanın üstündeki "+2 dk": sunucudaki kural aynı (dersin bitişinden en çok 10 dk sonrasına kadar), kayda düşer */
  app.post('/api/board/extend', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const { board, school } = await resolveBoard(req);
    const now = nowFor(req);
    if (!board.unlockedUntil || board.unlockedUntil <= now || !board.lessonEnd) throw badRequest('Tahta açık değil ya da ders sonrası açılmış; uzatılamaz.');
    if (!extendOpen(board.unlockedUntil.getTime(), now.getTime(), BOARD_EXTEND_GRACE_SEC)) return { ok: false, until: board.unlockedUntil.toISOString(), reason: EXTEND_TOO_EARLY };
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
    if (!contentMatches(meta.name, data)) throw badRequest(CONTENT_MISMATCH);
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
    // Güncelleme kanalı okulun ayarından
    const [owner] = await db.select({ settings: schools.settings, plan: schools.plan, featureOverrides: schools.featureOverrides }).from(schools).where(eq(schools.id, k.schoolId));
    if (owner && !schoolFeatures(owner).boards) throw boardInvalid('Okulun paketinde akıllı tahta kilidi yok.');
    const [board] = await db
      .insert(boards)
      .values({ schoolId: k.schoolId, channel: schoolSettingsSchema.parse(owner?.settings ?? {}).boardChannel, name: `Adı verilmedi${body.hostname ? ` (${body.hostname})` : ''}`.slice(0, 60), needsSetup: true, kind: 'class', tokenHash: sha256(token), secret: encryptSecret(boardSecret, env.JWT_SECRET), lastSeenAt: new Date(), lastIp: req.ip ?? null })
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
        checks: z.object({ touch: num, displays: num, audio: num, muted: z.boolean().nullable().catch(null), latencyMs: num, diskFreePct: num, clockOffsetSec: num, uptimeSec: num, panelKeys: num.optional(), panelKeysPressed: num.optional(), panelKeyDevices: z.string().trim().max(200).nullable().optional().catch(null) }),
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
    const body = parse(
      z.object({
        ok: z.boolean(),
        error: z.string().trim().max(200).optional(),
        /** Pardus güncellemesi: kurulan paket sayısı, süre (dk), yeniden başlatma gerekiyor mu */
        detail: z.object({ count: z.number().int().min(0).max(100000), minutes: z.number().int().min(0).max(10000).optional(), reboot: z.boolean().optional() }).optional(),
      }),
      req.body,
    );
    const d = body.detail;
    const note = body.ok && d ? (d.count ? `${d.count} paket güncellendi${d.minutes ? ` · ${d.minutes} dk` : ''}${d.reboot ? ' · yeniden başlatılacak' : ''}` : 'Güncelleme yoktu, tahta güncel.') : null;
    await db
      .update(boardJobResults)
      .set({ status: body.ok ? 'done' : 'failed', error: body.ok ? null : body.error || 'Kurulamadı', note, updatedAt: new Date() })
      .where(and(eq(boardJobResults.jobId, id), eq(boardJobResults.boardId, board.id)));
    await forgetSecret(id);
    // Okulun .deb dosyası: bütün tahtalara gönderilen kurulum bitince sunucudan silinir (deneme kurulumunda kalır)
    const [job] = await db.select({ kind: boardJobs.kind, params: boardJobs.params }).from(boardJobs).where(eq(boardJobs.id, id));
    if (job?.kind === 'deb' && job.params.debId && !job.params.pilot) await forgetDeb(job.params.debId, false, true);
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
}
