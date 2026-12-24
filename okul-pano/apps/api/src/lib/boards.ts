import { blockAround, boardAccess, classBell, sortPeriods, dayBells, normalizeName, zonedParts, type BoardAccess, type Period } from '@okulpano/shared';
import { and, eq, inArray, lt } from 'drizzle-orm';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { DB } from '../db/client.ts';
import { boardNonces, boards, classGroups, lessonCovers, memberships, schools } from '../db/schema.ts';
import { dutyDay } from './dayinfo.ts';
import { loadExamContext } from './examSchedule.ts';
import { base32Encode, currentStep, totpAt } from './totp.ts';

/*
 * Akıllı tahta kilidi: tahtayla canlı bağlantı, karekod imzası, internetsiz kod ve "kim açar" bağlamı
 * (docs/tahta-kilidi.md).
 */

export type Board = typeof boards.$inferSelect;
type School = typeof schools.$inferSelect;

/* ---------- Canlı bağlantı (tahta başına SSE) ---------- */

export type BoardMessage =
  /** who: açan kişinin tahtaya özel, kişi bilgisi içermeyen izi (başka biri açınca tahta tarayıcı hesaplarını kapatır) */
  | { type: 'unlock'; until: string; by: string | null; lessonEnd: string | null; admin?: boolean; who?: string | null }
  | { type: 'lock'; reason: 'manual' | 'auto' | 'key' }
  | { type: 'plan' }
  | { type: 'update' }
  | { type: 'exam'; exam: PublicExam | null }
  /** İdareden anons: üstte bant (20 sn) ya da tam ekran (60 sn) */
  /** beep: ilk kurulumdaki ses denemesi (tahta uyarı sesi çalar) */
  | { type: 'notice'; text: string; full: boolean; seconds: number; by: string | null; voice?: string; beep?: boolean }
  /** Tahtaya dosya gönderildi: tahta bekleyen dosyaları indirir */
  | { type: 'file' }
  | { type: 'link'; id: string; url: string; by: string | null }
  /** Programı tahtadan kaldır */
  | { type: 'remove' }
  | { type: 'diagnose'; faultId: string }
  | { type: 'restart' }
  /** Uzaktan kapatma (0.30.0); bulk: toplu kapatma (açık tahta kapanmaz) */
  | { type: 'shutdown'; by: string | null; bulk: boolean }
  | { type: 'call'; id: string; title: string; text: string }
  | { type: 'prep'; folder?: string; files: { id: string; name: string }[]; links: { url: string; name: string }[] }
  | { type: 'jobs' }
  /** Panelde "Dene": paket kurulmadan ya da kaldırılmadan sonucu sorulur */
  | { type: 'pkgcheck'; id: string; pkg: string; action: 'install' | 'remove' | 'deb'; debId?: string; sha256?: string };

/* ---------- Dosya gönderme ---------- */

export const BOARD_FILE_MAX_MB = 50;
export const BOARD_FILE_KEEP_H = 24;
/** Tahtada açılabilen türler (çalıştırılabilir dosya, betik, kısayol gönderilemez) */
export const BOARD_FILE_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pps: 'application/vnd.ms-powerpoint',
  ppsx: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
  odp: 'application/vnd.oasis.opendocument.presentation',
  // OpenBoard belgesi (tahtada hazırlanan ders)
  ubz: 'application/octet-stream',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  txt: 'text/plain',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
};

/**
 * Yüklenen dosyanın adı: telefon uygulaması adı ayrıca "name" metin alanıyla (dosyadan önce) gönderir. Android dosya
 * başlığındaki Türkçe karakterleri ve boşlukları bozabiliyor; metin alanı UTF-8 olarak bozulmadan gelir.
 */
export function uploadedBoardFileName(file: { filename: string; fields: Record<string, unknown>; mimetype?: string }) {
  const named = file.fields.name as { type?: string; value?: unknown } | undefined;
  const given = named?.type === 'field' && typeof named.value === 'string' ? named.value : '';
  const meta = (given && boardFileName(given)) || boardFileName(file.filename);
  if (meta) return meta;
  // Android bazı klasörlerden (İndirilenler, Drive) adı uzantısız verir ("document:1234", "msf:56"): uzantı dosyanın
  // türünden bulunur. Yalnızca adında hiç uzantı yoksa; uzantısı izinsiz ad (ör. "betik.sh") yine reddedilir
  const raw = given || file.filename;
  const ext = Object.entries(BOARD_FILE_TYPES).find(([, t]) => t === file.mimetype && t !== 'application/octet-stream')?.[0];
  if (!ext || /\.[a-z0-9]{2,5}$/i.test(raw.trim())) return null;
  const base = (raw.split(/[\\/]/).pop() ?? '').replace(/[:]/g, '-').trim() || 'dosya';
  return boardFileName(`${base}.${ext === 'jpeg' ? 'jpg' : ext}`);
}

/** Güvenli dosya adı: yol parçaları ve denetim karakterleri atılır; uzantı izinli türlerden olmalı */
export function boardFileName(raw: string): { name: string; type: string } | null {
  // Bazı telefonlar adı adres biçiminde gönderir ("Ders%20notu.pdf"): boşluk içermeyen ad çözülür. Çözülen adda denetim
  // karakteri çıkarsa (ör. gerçek "%100 başarı.pdf") ad olduğu gibi kalır
  let decoded = raw;
  if (!/\s/.test(raw) && /%[0-9a-f]{2}/i.test(raw)) {
    try {
      const d = decodeURIComponent(raw);
      // eslint-disable-next-line no-control-regex
      if (!/[\u0000-\u001f]/.test(d)) decoded = d;
    } catch {
      decoded = raw;
    }
  }
  const base = decoded.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const clean = base.normalize('NFC').replace(/[\u0000-\u001f<>:"|?*]/g, '').replace(/\s+/g, ' ').trim().slice(-120);
  const ext = /\.([a-z0-9]{2,5})$/i.exec(clean)?.[1]?.toLowerCase();
  if (!ext || !BOARD_FILE_TYPES[ext] || clean.startsWith('.')) return null;
  return { name: clean, type: BOARD_FILE_TYPES[ext]! };
}

/* ---------- Sınav sayacı ---------- */

/** Süre dolunca tahta "Süre doldu" yazısını en çok bu kadar gösterir (öğretmen bitirmezse); sonra olağan kurala döner */
export const EXAM_GRACE_MIN = 15;
export const EXAM_MAX_MIN = 240;

export interface PublicExam {
  title: string | null;
  note: string | null;
  endNote: string | null;
  startedAt: string;
  until: string;
  by: string | null;
}

/** Sürmekte olan (ya da süresi yeni dolmuş) sınav; yoksa null */
export function activeExam(b: Pick<Board, 'exam'>, now = new Date()): PublicExam | null {
  const e = b.exam;
  if (!e || Date.parse(e.until) + EXAM_GRACE_MIN * 60_000 <= now.getTime()) return null;
  return { title: e.title, note: e.note, endNote: e.endNote ?? null, startedAt: e.startedAt, until: e.until, by: e.byName };
}

class BoardHub {
  private readonly emitter = new EventEmitter();
  private readonly online = new Map<string, number>();
  constructor() {
    this.emitter.setMaxListeners(0);
  }
  subscribe(boardId: string, fn: (m: BoardMessage) => void) {
    this.emitter.on(boardId, fn);
    this.online.set(boardId, (this.online.get(boardId) ?? 0) + 1);
    return () => {
      this.emitter.off(boardId, fn);
      const n = (this.online.get(boardId) ?? 1) - 1;
      if (n <= 0) this.online.delete(boardId);
      else this.online.set(boardId, n);
    };
  }
  send(boardId: string, m: BoardMessage) {
    this.emitter.emit(boardId, m);
  }
  isOnline(boardId: string) {
    return this.online.has(boardId);
  }
  /** Tahtanın durum bildirimi: kilitli mi açık mı (uzaktan açma ve kilitlemenin doğrulaması) */
  report(boardId: string, locked: boolean) {
    this.emitter.emit(`state:${boardId}`, locked);
  }
  /**
   * Komutun tahtada gerçekten uygulandığını bekler: tahta kilit durumu değişince en geç 5 saniyede durum bildirir.
   * Süre içinde beklenen durum gelmezse false (komut gitti ama tahta doğrulamadı).
   */
  confirm(boardId: string, locked: boolean, ms = Number(process.env.BOARD_ACK_MS ?? 10_000)) {
    return new Promise<boolean>((resolve) => {
      const key = `state:${boardId}`;
      const on = (v: boolean) => {
        if (v !== locked) return;
        clearTimeout(timer);
        this.emitter.off(key, on);
        resolve(true);
      };
      const timer = setTimeout(() => {
        this.emitter.off(key, on);
        resolve(false);
      }, ms);
      this.emitter.on(key, on);
    });
  }
  /** Tahtanın bildirdiği olay (uzaktan kapatmanın sonucu: "remote-off" ya da "remote-off-refused") */
  reportEvent(boardId: string, action: string, note: string | null) {
    this.emitter.emit(`event:${boardId}`, action, note);
  }
  /** Verilen olaylardan biri gelene kadar bekler; gelmezse null (komut gitti ama tahta bildirmedi) */
  awaitEvent(boardId: string, actions: string[], ms = Number(process.env.BOARD_ACK_MS ?? 10_000)) {
    return new Promise<{ action: string; note: string | null } | null>((resolve) => {
      const key = `event:${boardId}`;
      const on = (action: string, note: string | null) => {
        if (!actions.includes(action)) return;
        clearTimeout(timer);
        this.emitter.off(key, on);
        resolve({ action, note });
      };
      const timer = setTimeout(() => {
        this.emitter.off(key, on);
        resolve(null);
      }, ms);
      this.emitter.on(key, on);
    });
  }
}

export const boardHub = new BoardHub();

/* ---------- Karekod ve internetsiz kod ---------- */

/** Karekod (adres değildir, kamera sayfa açmaz): `OKULYAYIN /tahta#<tahta>.<nonce>.<bitiş>.<imza>`; imza HMAC-SHA256 (ilk 16 bayt, base64url) */
export function signQr(secret: string, boardId: string, nonce: string, exp: number): string {
  return createHmac('sha256', Buffer.from(secret, 'base64url')).update(`${boardId}.${nonce}.${exp}`).digest().subarray(0, 16).toString('base64url');
}

export interface QrPayload {
  boardId: string;
  nonce: string;
  exp: number;
  sig: string;
}

export function parseQr(text: string): QrPayload | null {
  const frag = text.includes('#') ? text.slice(text.indexOf('#') + 1) : text;
  const m = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{8,40})\.(\d{9,11})\.([A-Za-z0-9_-]{16,40})$/.exec(frag.trim());
  return m ? { boardId: m[1]!, nonce: m[2]!, exp: Number(m[3]), sig: m[4]! } : null;
}

export function verifyQr(secret: string, p: QrPayload): boolean {
  const want = Buffer.from(signQr(secret, p.boardId, p.nonce, p.exp));
  const got = Buffer.from(p.sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Karekod en çok bu kadar geçerli (tahta 30 sn'de bir yeniler; saat farkına pay) */
export const QR_MAX_AGE_SEC = 90;

/** Aynı karekod ikinci kez kabul edilmez */
export async function useNonce(db: DB, nonce: string, exp: number, now = new Date()): Promise<boolean> {
  await db.delete(boardNonces).where(lt(boardNonces.expiresAt, now));
  const rows = await db
    .insert(boardNonces)
    .values({ nonce, expiresAt: new Date((exp + 120) * 1000) })
    .onConflictDoNothing()
    .returning({ nonce: boardNonces.nonce });
  return rows.length > 0;
}

/**
 * İnternetsiz kod: ders kodu ve idare kodu ayrı anahtardan (tahta teneffüste yalnızca idare kodunu kabul eder).
 * Kaldırma kodu: yalnızca idare görür; tahtaya yazılınca program kendini kaldırır.
 */
export const offlineKey = (secret: string, kind: 'lesson' | 'admin' | 'remove' | 'scan') =>
  base32Encode(createHmac('sha256', Buffer.from(secret, 'base64url')).update(`okulyayin-tahta:${kind}`).digest().subarray(0, 20));

export const offlineCode = (secret: string, kind: 'lesson' | 'admin' | 'remove' | 'scan', now = Date.now()) => totpAt(offlineKey(secret, kind), currentStep(now));

/**
 * Kilit ekranındaki sayı (karekodun yazılabilen biçimi): 30 sn'de bir değişen 6 hane, ayrı anahtardan (tahtaya
 * yazılan internetsiz kodlarla karışmaz). Okuldaki tahtalardan hangisine uyduğu bulunur; bir önceki adım da kabul
 * edilir (yazarken sayı değişmiş olabilir). Eşleşen tahtalar ve adım döner.
 */
export function matchScanCode(list: { id: string; secret: string }[], code: string, now = Date.now()): { id: string; step: number }[] {
  const digits = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(digits)) return [];
  const cur = currentStep(now);
  const out: { id: string; step: number }[] = [];
  for (const b of list) {
    const key = offlineKey(b.secret, 'scan');
    for (const step of [cur - 1, cur, cur + 1]) {
      const want = Buffer.from(totpAt(key, step));
      if (timingSafeEqual(want, Buffer.from(digits))) {
        out.push({ id: b.id, step });
        break;
      }
    }
  }
  return out;
}

/* ---------- Günün planı ve kim açar ---------- */

const sameArea = (a: string, b: string) => normalizeName(a).replace(/\s+/g, '') === normalizeName(b).replace(/\s+/g, '');

export interface BoardLesson {
  teacherIds: string[];
  subject: string;
  className?: string;
  classGroupId?: string;
  /** Atölye: o saatte birden çok sınıf eşleşti ve hangisinin burada olduğu seçilmedi ("9-B veya 11-B" yazılır) */
  options?: RoomOption[];
}

type TimetableRow = { weekday: number; periodNo: number; classGroupId: string; teacherId: string | null; subject: string };
export type RoomOption = { classGroupId: string; className: string; subject: string; teacherIds: string[] };

/** Atölye adayları: "gün-ders" → o saatte atölyenin sınıflarından seçili dersi olanlar (sınıf başına bir satır) */
export function roomCandidates(rows: readonly TimetableRow[], board: Pick<Board, 'roomClassIds' | 'roomSubjects'>, names: Map<string, string>, weekday?: number) {
  const roomClasses = board.roomClassIds ?? [];
  const subjects = (board.roomSubjects ?? []).map((x) => normalizeName(x));
  const out = new Map<string, Map<string, RoomOption>>();
  for (const l of rows) {
    if ((weekday !== undefined && l.weekday !== weekday) || !roomClasses.includes(l.classGroupId)) continue;
    if (subjects.length && !subjects.includes(normalizeName(l.subject))) continue;
    const key = `${l.weekday}-${l.periodNo}`;
    const per = out.get(key) ?? new Map<string, RoomOption>();
    const cur = per.get(l.classGroupId) ?? { classGroupId: l.classGroupId, className: names.get(l.classGroupId) ?? '', subject: l.subject, teacherIds: [] };
    if (l.teacherId && !cur.teacherIds.includes(l.teacherId)) cur.teacherIds.push(l.teacherId);
    per.set(l.classGroupId, cur);
    out.set(key, per);
  }
  return out;
}

export interface RoomConflict {
  weekday: number;
  /** Aynı sınıfların arka arkaya çakıştığı dersler tek satırdır (ör. 3–4. ders) */
  periods: number[];
  options: RoomOption[];
  /** Seçilen sınıf; seçilmediyse ya da seçilen sınıf artık çakışmada yoksa null */
  chosen: string | null;
}

/** Atölyenin haftalık çakışmaları: aynı saatte birden çok sınıfın seçili dersi olan saatler */
export function roomConflicts(rows: readonly TimetableRow[], board: Pick<Board, 'roomClassIds' | 'roomSubjects' | 'roomSlots'>, names: Map<string, string>): RoomConflict[] {
  const slots = board.roomSlots ?? {};
  const multi = [...roomCandidates(rows, board, names).entries()]
    .filter(([, per]) => per.size > 1)
    .map(([key, per]) => {
      const [w, p] = key.split('-').map(Number) as [number, number];
      const options = [...per.values()].sort((a, b) => a.className.localeCompare(b.className, 'tr', { numeric: true }));
      const pick = slots[key];
      return { weekday: w, periodNo: p, options, chosen: pick && per.has(pick) ? pick : null };
    })
    .sort((a, b) => a.weekday - b.weekday || a.periodNo - b.periodNo);
  const out: RoomConflict[] = [];
  // Art arda saatler yalnızca sınıfları, dersleri ve öğretmenleri aynıysa (ör. blok ders) tek satırdır
  const sig = (o: RoomOption[]) => o.map((x) => `${x.classGroupId}|${normalizeName(x.subject)}|${[...x.teacherIds].sort().join(',')}`).join(';');
  for (const m of multi) {
    const last = out[out.length - 1];
    if (last && last.weekday === m.weekday && last.periods.at(-1) === m.periodNo - 1 && sig(last.options) === sig(m.options) && last.chosen === m.chosen) last.periods.push(m.periodNo);
    else out.push({ weekday: m.weekday, periods: [m.periodNo], options: m.options, chosen: m.chosen });
  }
  return out;
}

/** Öğretmenin o saatteki atölye dersi: çakışmada adaylardan onunki, değilse dersin kendisi */
export function lessonFor(l: BoardLesson | undefined, teacherId: string): BoardLesson | undefined {
  const o = l?.options?.find((x) => x.teacherIds.includes(teacherId));
  return o ? { teacherIds: o.teacherIds, subject: o.subject, className: o.className, classGroupId: o.classGroupId } : l;
}

export interface BoardDay {
  date: string;
  secondsOfDay: number;
  periods: Period[];
  /** Tahtanın sınıfının o günkü dersleri: ders saati numarası → öğretmenler ve ders */
  lessons: Map<number, BoardLesson>;
  covers: Map<number, string[]>;
  /** Bugün tahtanın katında nöbetçi olanlar (kat seçilmemişse bütün nöbetçiler) */
  dutyTeacherIds: string[];
  duty: { area: string; teacherName: string }[];
  /** Bugün okulun bütün nöbet yerleri (kilit ekranındaki nöbet kartı; izinlinin yerine görevlendirilen yazılır) */
  dutyAll: { area: string; teacherName: string }[];
  lunchThresholdMin: number;
  /** Dersler bittikten sonra açılan tahtanın açık kalma süresi (okul ayarı) */
  afterHoursMin: number;
  staff: Map<string, string>;
}

/** Tahta için bugünün bağlamı: zil, dersler, görevlendirmeler, nöbetçiler (okulun saat diliminde) */
export async function boardDay(db: DB, school: School, board: Board, now = new Date()): Promise<BoardDay> {
  const z = zonedParts(now, school.timezone);
  const date = z.isoDate;
  const ctx = await loadExamContext(db, school, date, date);
  const workshop = board.kind === 'workshop';
  const roomClasses = workshop ? (board.roomClassIds ?? []) : [];
  const names = new Map(ctx.classes.map((c) => [c.id, c.name]));
  const cands = workshop && roomClasses.length ? roomCandidates(ctx.lessons, board, names, z.weekday) : new Map<string, Map<string, RoomOption>>();
  const lessons = new Map<number, BoardLesson>();
  if (cands.size) {
    // Atölye: o saatte atölyeyi kullanan sınıfların seçili dersleri. Birden çok sınıf eşleşirse: panelde seçilen sınıf; yoksa
    // tahtayı açan öğretmenin dersi; o da yoksa bütün adaylar ("9-B veya 11-B"; adayların öğretmenleri açabilir)
    const slots = board.roomSlots ?? {};
    let openerTeacher: string | null = null;
    if (board.unlockedBy && board.unlockedUntil && board.unlockedUntil > now) {
      const [m] = await db
        .select({ teacherId: memberships.teacherId })
        .from(memberships)
        .where(and(eq(memberships.userId, board.unlockedBy), eq(memberships.schoolId, school.id)));
      openerTeacher = m?.teacherId ?? null;
    }
    for (const [key, per] of cands) {
      const no = Number(key.split('-')[1]);
      const opts = [...per.values()].sort((x, y) => x.className.localeCompare(y.className, 'tr', { numeric: true }));
      const pick = (per.size === 1 ? opts[0] : per.get(slots[key] ?? '')) ?? (openerTeacher ? opts.find((o) => o.teacherIds.includes(openerTeacher)) : undefined);
      if (pick) lessons.set(no, { teacherIds: pick.teacherIds, subject: pick.subject, className: pick.className, classGroupId: pick.classGroupId });
      else
        lessons.set(no, {
          teacherIds: [...new Set(opts.flatMap((o) => o.teacherIds))],
          subject: [...new Set(opts.map((o) => o.subject))].join(' / '),
          options: opts,
        });
    }
  }
  // Zil: atölyede bugün dersi olan ilk sınıfın zili (yoksa listedeki ilk sınıf)
  const firstToday = [...lessons.entries()].sort((x, y) => x[0] - y[0]).find(([, l]) => l.classGroupId)?.[1].classGroupId;
  const zilClass = workshop ? (firstToday ?? roomClasses[0] ?? null) : board.classGroupId;
  const cls = zilClass ? ctx.classes.find((c) => c.id === zilClass) : undefined;
  const bell = classBell(dayBells(date, ctx.cal), zilClass, cls?.shift ?? null);
  const periods = bell?.periods ?? [];
  if (!workshop && board.classGroupId) {
    for (const l of ctx.lessons) {
      if (l.classGroupId !== board.classGroupId || l.weekday !== z.weekday) continue;
      const cur = lessons.get(l.periodNo) ?? { teacherIds: [], subject: l.subject, classGroupId: l.classGroupId };
      if (l.teacherId && !cur.teacherIds.includes(l.teacherId)) cur.teacherIds.push(l.teacherId);
      lessons.set(l.periodNo, cur);
    }
  }
  const covers = new Map<number, string[]>();
  if (board.classGroupId && !workshop) {
    const rows = await db
      .select({ periodNo: lessonCovers.periodNo, teacherId: lessonCovers.teacherId })
      .from(lessonCovers)
      .where(and(eq(lessonCovers.schoolId, school.id), eq(lessonCovers.date, date), eq(lessonCovers.classGroupId, board.classGroupId)));
    for (const r of rows) covers.set(r.periodNo, [...(covers.get(r.periodNo) ?? []), r.teacherId]);
  }
  const dd = await dutyDay(db, school.id, date);
  const entries = dd.entries.filter((e) => !board.floor || sameArea(e.area, board.floor));
  const onDuty = (e: (typeof dd.entries)[number]) => (e.substitute ? e.substitute : e.onLeave ? null : { teacherId: e.teacherId, teacherName: e.teacherName });
  const dutyPeople = entries.map((e) => ({ area: e.area, who: onDuty(e) })).filter((x): x is { area: string; who: { teacherId: string; teacherName: string } } => Boolean(x.who));
  return {
    date,
    secondsOfDay: z.secondsOfDay,
    periods,
    lessons,
    covers,
    dutyTeacherIds: dutyPeople.map((x) => x.who.teacherId),
    duty: dutyPeople.map((x) => ({ area: x.area, teacherName: x.who.teacherName })),
    dutyAll: dd.entries.flatMap((e) => {
      const who = onDuty(e);
      return who ? [{ area: e.area, teacherName: who.teacherName }] : [];
    }),
    lunchThresholdMin: ctx.settings.lunchThresholdMin ?? 30,
    afterHoursMin: (ctx.settings as { boardAfterHoursMin?: number }).boardAfterHoursMin ?? 30,
    staff: new Map(ctx.staff.map((s) => [s.id, s.fullName])),
  };
}

/** Şu anki ders numarası (ders saatinde değilse null) */
export function periodNow(day: BoardDay): Period | null {
  const s = day.secondsOfDay;
  return day.periods.find((p) => toSec(p.start) <= s && s < toSec(p.end)) ?? null;
}

const toSec = (hhmm: string) => Number(hhmm.slice(0, 2)) * 3600 + Number(hhmm.slice(3, 5)) * 60;

/** anyTeacher: okul ayarı "bütün öğretmenler" ve karekodla açma (uzaktan açmada her zaman false) */
/**
 * Blok ders: dersin öğretmeni (ya da görevlendirilen öğretmen) bloğun sonraki derslerini de veriyorsa tahta bloğun sonuna
 * kadar açık kalır (arada teneffüs yok, yeniden açmak gerekmez). Öğretmen değişiyorsa o dersin sonunda kilitlenir.
 */
export function blockEndFor(day: BoardDay, teacherId: string | null): string | null {
  const p = periodNow(day);
  if (!p || !teacherId) return null;
  const sorted = sortPeriods(day.periods);
  const i = sorted.findIndex((x) => x.no === p.no);
  const b = i < 0 ? null : blockAround(sorted, i);
  if (!b) return null;
  const teaches = (no: number) => (day.lessons.get(no)?.teacherIds ?? []).includes(teacherId) || (day.covers.get(no) ?? []).includes(teacherId);
  let end: string | null = null;
  for (let k = i + 1; k <= b.last && teaches(sorted[k]!.no); k++) end = sorted[k]!.end;
  return end;
}

export function accessFor(day: BoardDay, board: Board, actor: { admin: boolean; teacherId: string | null }, anyTeacher = false): BoardAccess {
  const access = baseAccessFor(day, board, actor, anyTeacher);
  if (access.allowed && (access.as === 'lesson' || access.as === 'cover') && access.phase === 'lesson') {
    const end = blockEndFor(day, actor.teacherId);
    if (end && end > access.until) return { ...access, until: end };
  }
  return access;
}

function baseAccessFor(day: BoardDay, board: Board, actor: { admin: boolean; teacherId: string | null }, anyTeacher: boolean): BoardAccess {
  const p = periodNow(day);
  return boardAccess({
    secondsOfDay: day.secondsOfDay,
    periods: day.periods,
    lunchThresholdMin: day.lunchThresholdMin,
    afterHoursMin: day.afterHoursMin,
    board: { shared: board.kind === 'workshop' || !board.classGroupId, breakExempt: board.breakExempt },
    actor,
    lessonTeacherIds: p ? (day.lessons.get(p.no)?.teacherIds ?? []) : [],
    coverTeacherIds: p ? (day.covers.get(p.no) ?? []) : [],
    dutyTeacherIds: day.dutyTeacherIds,
    anyTeacher,
  });
}

/** "HH:MM" (okulun saati) → bugünün o anı */
export function todayAt(now: Date, timezone: string, hhmm: string): Date {
  const z = zonedParts(now, timezone);
  return new Date(now.getTime() + (toSec(hhmm) - z.secondsOfDay) * 1000 - (now.getTime() % 1000));
}

export async function classNames(db: DB, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await db.select({ id: classGroups.id, name: classGroups.name }).from(classGroups).where(inArray(classGroups.id, ids));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Tahtanın gerçek durumu (liste ve Merkez kartı): kapalı tahta sorun sayılmaz */
export type BoardCondition = 'ok' | 'off' | 'offline' | 'ui' | 'unlocked';

/** Tahtanın son bildirimi bu kadar eskiyse kilit bilgisine güvenilmez */
const HEALTH_FRESH_MS = 3 * 60_000;
/** Süresi bitmiş tahtanın kilitlenmesi için tanınan pay */
const LOCK_GRACE_MS = 2 * 60_000;

/**
 * - off: bağlantı yok, ders saatleri dışında (gece, hafta sonu): normal
 * - offline: ders saatinde bağlantı yok (elektrik ya da internet kesik; tahta kendi saatiyle kilitlenir)
 * - ui: bağlı ama kilit ekranı programı yanıt vermiyor
 * - unlocked: süresi bittiği hâlde tahta "açığım" diyor
 */
export function boardCondition(b: { online: boolean; health: Record<string, unknown> | null; unlockedUntil: Date | null; examActive: boolean }, now: Date, inSchoolHours: boolean): BoardCondition {
  if (!b.online) return inSchoolHours ? 'offline' : 'off';
  const h = b.health ?? {};
  const at = typeof h.at === 'string' ? Date.parse(h.at) : NaN;
  const fresh = Number.isFinite(at) && now.getTime() - at < HEALTH_FRESH_MS;
  if (!fresh) return 'ok';
  if (h.uiAlive === false) return 'ui';
  const shouldLock = !b.examActive && (!b.unlockedUntil || now.getTime() - b.unlockedUntil.getTime() > LOCK_GRACE_MS);
  // Yalnızca kilitlenmesi gereken andan sonra "açığım" dediyse (kilitlenmeden hemen önceki eski bildirim sayılmaz)
  const lockAt = b.unlockedUntil ? b.unlockedUntil.getTime() : typeof h.lockedAt === 'string' ? Date.parse(h.lockedAt) : NaN;
  const reportedAfterLock = !Number.isFinite(lockAt) || at > lockAt + LOCK_GRACE_MS;
  // Tahta kendi süresini bildiriyorsa (0.28.2) ve süre bitmediyse: internetsiz kodla ya da tahtadan uzatılmış, kendisi kilitlenir
  const boardUntil = typeof h.until === 'string' ? Date.parse(h.until) : NaN;
  const ownTimeLeft = Number.isFinite(boardUntil) && boardUntil > now.getTime() - LOCK_GRACE_MS;
  if (h.locked === false && shouldLock && reportedAfterLock && !ownTimeLeft) return 'unlocked';
  return 'ok';
}

/** Ders saatleri: ilk dersten 15 dakika önce ile son ders bitişi arası (okulun genel zili) */
export function inSchoolHours(day: Pick<BoardDay, 'periods' | 'secondsOfDay'>): boolean {
  if (!day.periods.length) return false;
  const sorted = [...day.periods].sort((a, b) => a.start.localeCompare(b.start));
  return day.secondsOfDay >= toSec(sorted[0]!.start) - 15 * 60 && day.secondsOfDay < toSec(sorted[sorted.length - 1]!.end);
}
