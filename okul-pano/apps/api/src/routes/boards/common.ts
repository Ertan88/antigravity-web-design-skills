import { type BoardPackageCheck, schoolSettingsSchema } from '@okulpano/shared';
import { and, asc, eq, gte, lte } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { announcements, examSchedule, schools, tickerItems } from '../../db/schema.ts';
import { HttpError } from '../../lib/errors.ts';
import { parseUploadUrl } from '../../lib/storage.ts';

export const BOARD_TOKEN_PREFIX = 'obt';
export const PAIRING_TTL_MS = 15 * 60 * 1000;
export const EVENT_KEEP_DAYS = 30;
/** Sınıfa çağrı: bu süre içinde "Gördüm"e dokunulmazsa görülmedi sayılır */
export const CALL_SEEN_MS = 2 * 60_000;

export const boardSchema = z.object({
  /**
   * Görünen ad: sınıf tahtasında sunucu sınıfın adını yazar (gönderilen yok sayılır); atölyede atölye/laboratuvar adıdır
   * ve zorunludur. "Tahta adı" (krokideki kod) placeName'dir.
   */
  name: z.string().trim().max(60).optional(),
  kind: z.enum(['class', 'workshop']).optional(),
  classGroupId: z.uuid().nullable().optional(),
  roomClassIds: z.array(z.uuid()).max(60).optional(),
  roomSubjects: z.array(z.string().trim().min(1).max(80)).max(60).optional(),
  floor: z.string().trim().max(40).nullable().optional(),
  /** Atölye ve laboratuvarın alanı (ör. "Atölye binası"); sınıfta yok sayılır */
  zone: z.string().trim().max(40).nullable().optional(),
  /** Tahta adı: krokideki kod (ör. "A-Kat1-02"); isteğe bağlı, okulda tektir */
  placeName: z.string().trim().max(30).nullable().optional(),
  breakExempt: z.boolean().optional(),
  channel: z.enum(['stable', 'beta']).optional(),
  /** Tahtaya özel ses üst sınırı; null: okulun sınırı */
  volumeMax: z.number().int().min(10).max(100).nullable().optional(),
  /** Gürültü uyarısı bu tahtada kapalı */
  noiseOff: z.boolean().optional(),
  /** Kilit ekranında pano bilgileri bu tahtada kapalı */
  panoOff: z.boolean().optional(),
});

export const statusSchema = z.object({
  version: z.string().max(40).optional(),
  os: z.string().max(120).optional(),
  health: z.record(z.string(), z.unknown()).optional(),
  locked: z.boolean().optional(),
  /** Tahtanın kendi açık kalma süresi (0.28.2): internetsiz kodla ya da tahtadan +2 dk ile açıldıysa sunucu bunu bilmez */
  until: z.string().max(40).nullable().optional(),
  /** Bekleyen Pardus güncellemeleri (günde bir sayılır; sayılmadıysa null) */
  osUpdates: z.object({ pending: z.number().int().min(0).max(100000), checkedAt: z.string().max(40).nullable().optional(), reboot: z.boolean().optional() }).nullable().optional(),
  /** İnternet yokken kodla açılışlar, kurcalama denemeleri, kapanış ve açılış izi, bekçi (tahta bağlanınca bildirir) */
  events: z
    .array(
      z.object({
        action: z.enum(['offline-unlock', 'tamper', 'auto-lock', 'shutdown', 'power-on', 'power-off', 'power-lost', 'service-stop', 'service-crash', 'watchdog', 'update', 'remote-off', 'remote-off-refused']),
        at: z.string().max(40),
        note: z.string().max(200).optional(),
      }),
    )
    .max(50)
    .optional(),
});

/** Paket denemeleri (bellekte; tahta bağlantıları da bu süreçte tutulur) */
export const PKG_CHECK_WAIT_MS = 3 * 60_000;
export const PKG_CHECK_KEEP_MS = 15 * 60_000;
export const pkgChecks = new Map<string, { schoolId: string; boardId: string; boardName: string; debId: string | null; at: number; result: BoardPackageCheck | { error: string } | null }>();
/** Okulun yüklediği .deb dosyası kullanılmazsa (bekleyen kurulumu yoksa) bu kadar gün sonra silinir */
export const DEB_KEEP_DAYS = 14;
/** Biten kurulumlar Geçmiş sekmesinde bu kadar saklanır */
export const JOB_HISTORY_DAYS = 365;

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
export const latestCache = new Map<string, { version: string | null; at: number }>();
export async function latestRelease(url: string): Promise<string | null> {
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

export const boardInvalid = (message: string) => new HttpError(401, message, 'device_invalid');

/** Kilit ekranında dönen duyurular: yayında, onaylı ve "Akıllı tahtalar" seçilmiş duyurular (en çok 5) */
export async function lockAnnouncements(db: FastifyInstance['deps']['db'], schoolId: string, now: Date, weekday: number) {
  const rows = await db
    .select({ title: announcements.title, body: announcements.body, kind: announcements.kind, imageUrl: announcements.imageUrl, schedule: announcements.schedule, startsAt: announcements.startsAt, endsAt: announcements.endsAt })
    .from(announcements)
    .where(and(eq(announcements.schoolId, schoolId), eq(announcements.isActive, true), eq(announcements.approvalStatus, 'approved'), eq(announcements.showOnBoards, true)))
    .orderBy(asc(announcements.sortOrder));
  return rows
    .filter((a) => (!a.startsAt || a.startsAt <= now) && (!a.endsAt || a.endsAt > now))
    .filter((a) => !a.schedule?.days?.length || a.schedule.days.includes(weekday))
    .slice(0, 5)
    .map((a) => ({
      title: a.title,
      body: a.body?.trim() ? a.body.trim().slice(0, 240) : null,
      // Görselli duyuru: yalnızca okulun kendi yüklediği görsel (tahta indirip kilit ekranında gösterir)
      imageUrl: a.kind === 'image' && a.imageUrl && parseUploadUrl(a.imageUrl)?.schoolId === schoolId ? a.imageUrl : null,
    }));
}

/**
 * Kilit ekranında pano bilgileri (tasarım C): okul açtıysa ve tahtada kapatılmadıysa. Her parça kapalıysa null.
 * Sınavlar yalnızca tahtanın sınıfının (bugünden 7 gün); nöbet ve sınav atölyede gösterilmez.
 */
export async function lockPano(
  db: FastifyInstance['deps']['db'],
  school: typeof schools.$inferSelect,
  board: { kind: string; classGroupId: string | null; floor: string | null; panoOff: boolean },
  date: string,
  now: Date,
  dutyAll: { area: string; teacherName: string }[],
) {
  const cfg = schoolSettingsSchema.parse(school.settings ?? {}).boardPano;
  if (!cfg.on || board.panoOff) return null;
  const workshop = board.kind === 'workshop';
  const ticker = cfg.ticker
    ? (
        await db
          .select({ text: tickerItems.text, startsAt: tickerItems.startsAt, endsAt: tickerItems.endsAt })
          .from(tickerItems)
          .where(and(eq(tickerItems.schoolId, school.id), eq(tickerItems.isActive, true)))
          .orderBy(asc(tickerItems.sortOrder), asc(tickerItems.createdAt))
      )
        .filter((t) => (!t.startsAt || t.startsAt <= now) && (!t.endsAt || t.endsAt > now) && t.text.trim())
        .slice(0, 10)
        .map((t) => t.text.trim().slice(0, 200))
    : null;
  let exams: { date: string; periodNo: number; subject: string; kind: string }[] | null = null;
  if (cfg.exams && !workshop && board.classGroupId) {
    const last = new Date(Date.parse(`${date}T00:00:00Z`) + 7 * 86400_000).toISOString().slice(0, 10);
    exams = (
      await db
        .select({ date: examSchedule.date, periodNo: examSchedule.periodNo, subject: examSchedule.subject, kind: examSchedule.kind })
        .from(examSchedule)
        .where(and(eq(examSchedule.schoolId, school.id), eq(examSchedule.classGroupId, board.classGroupId), gte(examSchedule.date, date), lte(examSchedule.date, last)))
        .orderBy(asc(examSchedule.date), asc(examSchedule.periodNo))
    ).slice(0, 6);
  }
  return {
    announcements: cfg.announcements,
    ticker,
    exams,
    duty: cfg.duty && !workshop ? dutyAll.slice(0, 12) : null,
    // Tahtanın katı: nöbet kartında başta ve renkli
    ownArea: board.floor ?? null,
  };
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
