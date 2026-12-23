import { effectiveChannel } from '../boardReleases.ts';
import { and, asc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { BoardStop } from '@okulpano/shared';
import { schoolGuard, UUID_RE } from '../../context.ts';
import { boardDebs, boardJobResults, boardJobs, lessonPreps, boardEvents, boardFaults, boardFileTargets, boards, classGroups, schools, timetableEntries, users } from '../../db/schema.ts';
import { accessFor, activeExam, boardCondition, inSchoolHours, boardDay, boardHub, classNames, lessonFor, roomConflicts, todayAt, type Board, type BoardDay } from '../../lib/boards.ts';
import { setupView } from '../../lib/boardSetup.ts';
import { decryptSecret, sha256 } from '../../lib/crypto.ts';
import { forbidden, notFound, unauthorized } from '../../lib/errors.ts';
import { BOARD_TOKEN_PREFIX, EVENT_KEEP_DAYS, boardSchema, versionLess, latestRelease, latestCache, boardInvalid } from './common.ts';

/** boardRoutes bölümlerinin ortak yardımcıları */
export function makeCtx(app: FastifyInstance) {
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

  /** Okulun haftalık ders programı ve sınıf adları (atölye çakışmaları için) */
  async function roomTimetable(schoolId: string) {
    const [lessons, cls] = await Promise.all([
      db
        .select({ weekday: timetableEntries.weekday, periodNo: timetableEntries.periodNo, classGroupId: timetableEntries.classGroupId, teacherId: timetableEntries.teacherId, subject: timetableEntries.subject })
        .from(timetableEntries)
        .where(eq(timetableEntries.schoolId, schoolId)),
      db.select({ id: classGroups.id, name: classGroups.name }).from(classGroups).where(eq(classGroups.schoolId, schoolId)),
    ]);
    return { lessons, names: new Map(cls.map((c) => [c.id, c.name])) };
  }

  /** Kanal başına son sürüm: yayım bildirimi (testte ağa çıkılmaz, yalnızca önbellek). Bildirim okunamadıysa son
   * sürüm bilinmez (null): tahtaların eskiden bildirdiği sürüm "güncel" sayılmaz. Yeni yayımdan hemen sonra
   * (önbellek) tahtanın gördüğü daha yeni sürüm alınır. */
  async function latestVersions(rows: Pick<Board, 'channel' | 'health'>[]) {
    const latest = new Map<string, string | null>();
    for (const ch of new Set(rows.map((r) => r.channel))) {
      const url = manifestUrl(await effectiveChannel({ db, env }, ch));
      let v = env.NODE_ENV === 'test' ? (latestCache.get(url)?.version ?? null) : await latestRelease(url);
      if (!v) {
        latest.set(ch, null);
        continue;
      }
      for (const r of rows) {
        const seen = ((r.health as { update?: { latest?: unknown } } | null)?.update?.latest ?? null) as string | null;
        if (r.channel === ch && typeof seen === 'string' && versionLess(v, seen)) v = seen;
      }
      latest.set(ch, v);
    }
    return latest;
  }

  async function toPublic(rows: Board[], req: FastifyRequest) {
    const names = await classNames(db, rows.map((r) => r.classGroupId).filter((x): x is string => Boolean(x)));
    const now = nowFor(req);
    // Ders saatleri okulun genel ziliyle (kapalı tahta ders dışında sorun sayılmaz)
    const hours = rows.length ? inSchoolHours(await boardDay(db, req.ctx.school as typeof schools.$inferSelect, { ...rows[0]!, classGroupId: null, floor: null, kind: 'class' }, now)) : false;
    const showWho = req.ctx.boardManager;
    // Son sürüm: yayım bildirimi (testte ağa çıkılmaz). Bildirim okunamadıysa son sürüm bilinmez: tahtaların eskiden
    // bildirdiği sürüm "güncel" sayılmaz. Yeni yayımdan hemen sonra (önbellek) tahtanın gördüğü daha yeni sürüm alınır.
    const latest = await latestVersions(rows);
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
        const how = e.action === 'offline-unlock' || e.note === 'internetsiz kod' ? 'code' : e.note === 'uzaktan' ? 'remote' : e.note === 'parmak izi' ? 'bio' : 'scan';
        opens.set(e.boardId, { by: e.by ?? null, at: e.at, how });
      }
    }
    // Atölye çakışmaları: aynı saatte birden çok sınıfın dersi olup hangisinin atölyede olduğu seçilmemiş satırlar
    const rooms = rows.filter((b) => b.kind === 'workshop' && (b.roomClassIds ?? []).length);
    const conflictCount = new Map<string, { open: number; total: number }>();
    if (rooms.length) {
      const { lessons, names } = await roomTimetable(req.ctx.schoolId);
      for (const b of rooms) {
        const c = roomConflicts(lessons, b, names);
        conflictCount.set(b.id, { open: c.filter((x) => !x.chosen).length, total: c.length });
      }
    }
    return rows.map((b) => ({
      id: b.id,
      name: b.name,
      /** Atölye çakışmaları: seçilmemiş ve toplam satır sayısı */
      roomConflicts: conflictCount.get(b.id) ?? { open: 0, total: 0 },
      classGroupId: b.classGroupId,
      className: b.classGroupId ? (names.get(b.classGroupId) ?? null) : null,
      floor: b.floor,
      zone: b.kind === 'workshop' ? (b.zone ?? null) : null,
      breakExempt: b.breakExempt,
      channel: b.channel,
      kind: b.kind,
      roomClassIds: b.roomClassIds ?? [],
      roomSubjects: b.roomSubjects ?? [],
      needsSetup: b.needsSetup,
      /** İlk kurulum kontrol listesi: yönetene ayrıntı, öğretmene yalnızca kurulup kurulmadığı */
      setup: showWho ? setupView(b, boardHub.isOnline(b.id), Boolean(req.ctx.school.boardGrubHash)) : { done: setupView(b, false).done },
      removeRequested: Boolean(b.removeRequestedAt),
      paired: Boolean(b.tokenHash),
      online: boardHub.isOnline(b.id),
      condition: boardCondition({ online: boardHub.isOnline(b.id), health: (b.health ?? null) as Record<string, unknown> | null, unlockedUntil: b.unlockedUntil, examActive: Boolean(activeExam(b, now)) }, now, hours),
      lastSeenAt: b.lastSeenAt,
      /** Çevrimdışı tahtanın kapanış nedeni (hizmet kapanırken bildirdiyse): kapatıldı, yeniden başlıyor, hizmet durduruldu */
      stop: boardHub.isOnline(b.id) ? null : (((b.health as { stop?: BoardStop } | null)?.stop ?? null) as BoardStop | null),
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
      panoOff: b.panoOff,
      planPos: b.planPos ?? null,
      placeName: b.placeName ?? null,
      plan: b.plan ?? null,
    }));
  }


  const jobKey = () => `kurulum:${app.deps.env.DATA_KEY ?? app.deps.env.JWT_SECRET}`;

  /** Wi-Fi şifresi bütün tahtalar bitirince (kurdu ya da hata verdi) silinir */
  async function forgetSecret(jobId: string) {
    const [job] = await db.select({ kind: boardJobs.kind, params: boardJobs.params }).from(boardJobs).where(eq(boardJobs.id, jobId));
    if (!job || job.kind !== 'wifi' || !job.params.password) return;
    const [left] = await db.select({ b: boardJobResults.boardId }).from(boardJobResults).where(and(eq(boardJobResults.jobId, jobId), eq(boardJobResults.status, 'pending'))).limit(1);
    if (!left) await db.update(boardJobs).set({ params: { ...job.params, password: '' } }).where(eq(boardJobs.id, jobId));
  }

  /**
   * Bekleyen kurulumu kalmadıysa okulun .deb dosyası silinir (platformun dosyası kalır). `keepFailed`: hata veren
   * tahta varken de kalır, yoksa "Yeniden dene" çalışmaz.
   */
  async function forgetDeb(debId: string, force = false, keepFailed = false) {
    if (!force) {
      const [left] = await db
        .select({ b: boardJobResults.boardId })
        .from(boardJobResults)
        .innerJoin(boardJobs, eq(boardJobs.id, boardJobResults.jobId))
        .where(and(eq(boardJobs.kind, 'deb'), sql`${boardJobs.params}->>'debId' = ${debId}`, inArray(boardJobResults.status, keepFailed ? ['pending', 'failed'] : ['pending'])))
        .limit(1);
      if (left) return;
    }
    await db.delete(boardDebs).where(and(eq(boardDebs.id, debId), sql`${boardDebs.schoolId} is not null`));
  }

  /** Başlatma: idare; o an tahtayı açabilen (ders, görevlendirme, nöbet) ya da açık tahtayı açan öğretmen */
  async function canStartExam(req: FastifyRequest, b: Board) {
    if (isAdmin(req)) return true;
    const now = nowFor(req);
    if (b.unlockedBy === req.ctx.userId && b.unlockedUntil && b.unlockedUntil > now) return true;
    const day = await boardDay(db, req.ctx.school as typeof schools.$inferSelect, b, now);
    return accessFor(day, b, actorOf(req)).allowed;
  }

  /** Sınıf tahtası: sınıf; atölye: kullanan sınıflar ve dersler (sınıf alanı boş kalır) */
  const placeOf = (body: z.infer<typeof boardSchema>) => {
    const kind = body.kind ?? (body.classGroupId ? 'class' : 'workshop');
    return kind === 'workshop'
      ? { kind, classGroupId: null, roomClassIds: body.roomClassIds ?? [], roomSubjects: body.roomSubjects ?? [] }
      : { kind, classGroupId: body.classGroupId ?? null, roomClassIds: null, roomSubjects: null };
  };

  /**
   * Dersi önceden hazırlama: öğretmenin o saatteki dersi için eklediği, henüz gitmemiş içerik tahtaya gider. Aynı gün aynı
   * sınıfta aynı dersin bütün saatleri tek içeriktir (blok derste ikinci saatte yeniden gitmez). Dosyalar tahtada dersin
   * adıyla açılan klasöre kaydedilir. Gönderilen içerik sayısı döner.
   */
  async function sendPreps(b: Board, userId: string, teacherId: string, day: BoardDay, periodNo: number) {
    const cur = lessonFor(day.lessons.get(periodNo), teacherId);
    if (!cur?.classGroupId || !cur.teacherIds.includes(teacherId)) return 0;
    const periods = [...day.lessons]
      .map(([n, l]) => [n, lessonFor(l, teacherId)] as const)
      .filter(([, l]) => Boolean(l && l.classGroupId === cur.classGroupId && l.subject === cur.subject && l.teacherIds.includes(teacherId)))
      .map(([n]) => n);
    const rows = await db
      .select()
      .from(lessonPreps)
      .where(and(eq(lessonPreps.userId, userId), eq(lessonPreps.date, day.date), eq(lessonPreps.classGroupId, cur.classGroupId), inArray(lessonPreps.periodNo, periods), isNull(lessonPreps.sentAt)));
    if (!rows.length) return 0;
    const files = rows.filter((r) => r.kind === 'file' && r.fileId);
    if (files.length) await db.insert(boardFileTargets).values(files.map((r) => ({ fileId: r.fileId!, boardId: b.id }))).onConflictDoNothing();
    await db.update(lessonPreps).set({ sentAt: new Date(), boardId: b.id }).where(inArray(lessonPreps.id, rows.map((r) => r.id)));
    boardHub.send(b.id, { type: 'prep', folder: cur.subject, files: files.map((r) => ({ id: r.fileId!, name: r.name })), links: rows.filter((r) => r.kind === 'link' && r.url).map((r) => ({ url: r.url!, name: r.name })) });
    if (files.length) boardHub.send(b.id, { type: 'file' });
    return rows.length;
  }

  return { db, env, voiceClips, manifestUrl, secretOf, nowFor, lockedNow, resolveBoard, base, member, boardManagerGuard, manage, boardAdmin, isAdmin, actorOf, loadBoard, purge, toPublic, latestVersions, roomTimetable, jobKey, forgetSecret, forgetDeb, canStartExam, placeOf, sendPreps };
}

export type Ctx = ReturnType<typeof makeCtx>;
