import { sortPeriods, type Period } from './bell.ts';

/** Panonun ekran biçimi: yatay / dikey (portre) TV, tam pano, yalnızca duyurular ya da tam ekran saat */
export interface ScreenDisplay {
  orientation: 'landscape' | 'portrait';
  mode: 'board' | 'slides' | 'clock';
  /** Bu panoda gösterilen sınıflar; boş: bütün okul */
  classIds: string[];
  /**
   * Geçiş efektleri, parıltı, ilerleme çubuğu. 'auto': TV'nin tarayıcı bileşeni (WebView) güncelse açık, eskiyse
   * hafif; 'lite': kayan yazı ve video takılmasın diye kapalı.
   */
  animations: 'auto' | 'on' | 'lite';
}

export const DEFAULT_SCREEN_DISPLAY: ScreenDisplay = { orientation: 'landscape', mode: 'board', classIds: [], animations: 'auto' };

/** Bu sürümün altındaki Android WebView'larda (Chrome) animasyonlar kayan yazıyı ve videoyu takıltıyor */
export const MIN_SMOOTH_WEBVIEW = 100;

/** Tarayıcı kimliğinden Chrome / WebView ana sürümü (yoksa null) */
export function webViewVersion(userAgent: string): number | null {
  const m = /Chrome\/(\d+)/.exec(userAgent);
  return m ? Number(m[1]) : null;
}

/**
 * Pano hafif modda mı: ayar 'lite' ise evet, 'on' ise hayır; 'auto' ise yalnızca TV uygulamasında ya da Android
 * uygulama içi tarayıcıda ve WebView eskiyse (sürüm bilinmiyorsa da) hafif.
 */
export function isLiteMode(animations: ScreenDisplay['animations'], userAgent: string): boolean {
  if (animations === 'lite') return true;
  if (animations === 'on') return false;
  const tv = /OkulYayinPano/.test(userAgent) || /; wv\)/.test(userAgent);
  if (!tv) return false;
  const v = webViewVersion(userAgent);
  return v === null || v < MIN_SMOOTH_WEBVIEW;
}

/** Kayıtlı değer eksik ya da artık desteklenmiyorsa varsayılana düşer */
export function resolveScreenDisplay(d: Partial<ScreenDisplay> | null | undefined): ScreenDisplay {
  return {
    orientation: d?.orientation === 'portrait' ? 'portrait' : 'landscape',
    mode: d?.mode === 'slides' || d?.mode === 'clock' ? d.mode : 'board',
    classIds: Array.isArray(d?.classIds) ? d.classIds.filter((x): x is string => typeof x === 'string') : [],
    animations: d?.animations === 'on' || d?.animations === 'lite' ? d.animations : 'auto',
  };
}

export interface SleepSettings {
  sleepMode: 'off' | 'dim' | 'screensaver';
  /** Son dersten kaç dakika sonra uyusun */
  sleepAfterMin: number;
  /** İlk dersten kaç dakika önce uyansın */
  sleepBeforeMin: number;
  /** Hafta sonu ve tatil günlerinde gün boyu uyusun */
  sleepOffDays: boolean;
  /** Açılış ve kapanış: zil çizelgesine göre (varsayılan) ya da okulun belirlediği saatlerde */
  sleepHoursMode?: 'bell' | 'fixed';
  /** Belirlenen saatler (okul günlerinde): açılış ve kapanış, "HH:MM" */
  sleepWakeAt?: string;
  sleepAt?: string;
}

const CLOCK_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Belirlenen saatler geçerliyse (açılış kapanıştan önce) saniye olarak; değilse null (zil çizelgesine dönülür) */
export function fixedSleepHours(s: SleepSettings): { wake: number; sleep: number } | null {
  if (s.sleepHoursMode !== 'fixed' || !s.sleepWakeAt || !s.sleepAt || !CLOCK_RE.test(s.sleepWakeAt) || !CLOCK_RE.test(s.sleepAt)) return null;
  const wake = toSec(s.sleepWakeAt);
  const sleep = toSec(s.sleepAt);
  return wake < sleep ? { wake, sleep } : null;
}

const toSec = (hm: string): number => {
  const [h, m] = hm.split(':').map(Number);
  return (h ?? 0) * 3600 + (m ?? 0) * 60;
};

/**
 * Gece / hafta sonu modu: pano ders dışı saatlerde kararır ya da ekran koruyucuya geçer.
 * Zil çizelgesi olmayan iş günlerinde pano hiç uyumaz (yanlışlıkla kararmasın diye).
 */
export function isSleepTime(o: {
  settings: SleepSettings;
  periods: readonly Period[] | null;
  secondsOfDay: number;
  /** Hafta sonu ya da tatil */
  offDay: boolean;
}): boolean {
  const s = o.settings;
  if (s.sleepMode === 'off') return false;
  if (o.offDay) return s.sleepOffDays;
  // Okulun belirlediği saatler (geçersizse zil çizelgesine göre devam edilir)
  const fixed = fixedSleepHours(s);
  if (fixed) return o.secondsOfDay < fixed.wake || o.secondsOfDay >= fixed.sleep;
  if (!o.periods?.length) return false;
  const sorted = sortPeriods(o.periods);
  const wake = toSec(sorted[0]!.start) - s.sleepBeforeMin * 60;
  const sleep = toSec(sorted[sorted.length - 1]!.end) + s.sleepAfterMin * 60;
  return o.secondsOfDay < wake || o.secondsOfDay >= sleep;
}

/**
 * Uyku bitişi: şimdiden sonra panonun ilk uyanık olduğu an (okulun günü ve saati). Gün gün ilerler; her gün için
 * `dayAt` o günün zil çizelgesini ve tatil olup olmadığını verir. 14 gün içinde uyanık an yoksa null.
 */
export function nextWake(o: {
  settings: SleepSettings;
  fromIsoDate: string;
  fromSecondsOfDay: number;
  addDays: (isoDate: string, n: number) => string;
  dayAt: (isoDate: string) => { periods: readonly Period[] | null; offDay: boolean };
}): { isoDate: string; secondsOfDay: number } | null {
  if (o.settings.sleepMode === 'off') return null;
  for (let i = 0; i <= 14; i++) {
    const isoDate = o.addDays(o.fromIsoDate, i);
    const day = o.dayAt(isoDate);
    for (let sec = i === 0 ? Math.ceil(o.fromSecondsOfDay / 60) * 60 : 0; sec < 86400; sec += 60) {
      if (!isSleepTime({ settings: o.settings, periods: day.periods, secondsOfDay: sec, offDay: day.offDay })) return { isoDate, secondsOfDay: sec };
    }
  }
  return null;
}
