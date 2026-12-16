import { computeBellStatus, sortPeriods, type Period } from './bell.ts';
import { formatClock, parseClock } from './time.ts';

/*
 * Akıllı tahta kilidi: kim, ne zaman açar (docs/tahta-kilidi.md, 3. madde). Saf fonksiyon; sunucu her okutmada ve
 * uzaktan açmada bunu çağırır.
 *
 * - Ders saatinde: o saatte o sınıfta dersi olan ya da o derse görevlendirilen öğretmen, nöbetçi, idare.
 *   Ortak derslikte (laboratuvar, atölye) dersin öğretmeni bilinmediği için bütün öğretmenler.
 *   Okul "bütün öğretmenler" seçtiyse (varsayılan) sınıftaki karekodu okutan her öğretmen de açar (anyTeacher);
 *   uzaktan açmada bu geçerli değildir (karekod sınıfta bulunmayı gösterir).
 * - Dersler bittikten sonra (etüt, kurs, toplantı): öğretmenler ve idare karekodla açar; tahta okulun belirlediği süre
 *   (varsayılan 30 dk) sonra kendiliğinden kilitlenir.
 * - Teneffüs, öğle arası, ilk dersten önce: öğretmenler ve idare açar; tahta sıradaki ders bitince kilitlenir.
 * - Tatil, ders olmayan gün: öğretmenler ve idare açar; okulun belirlediği süre sonra kilitlenir.
 * - "Teneffüste açık" istisnası olan tahta (ör. kütüphane): ders saatindeki kural günün sonuna kadar geçerlidir.
 */

export type BoardPhase = 'lesson' | 'break' | 'lunch' | 'before' | 'after' | 'off';
export type BoardOpener = 'lesson' | 'cover' | 'duty' | 'admin' | 'shared' | 'teacher';

export interface BoardAccessInput {
  /** Günün saniyesi (okulun saat diliminde) */
  secondsOfDay: number;
  /** Tahtanın sınıfının o günkü zili; tatilde boş */
  periods: readonly Period[];
  lunchThresholdMin?: number;
  board: {
    /** Ortak derslik: sınıfa bağlı değil */
    shared: boolean;
    /** Teneffüste de açık kalabilir */
    breakExempt: boolean;
  };
  actor: {
    /** Müdür ya da müdür yardımcısı (tahta yönetimi yetkisi) */
    admin: boolean;
    /** Kadrodaki öğretmen kaydı (yoksa öğretmen değil) */
    teacherId: string | null;
  };
  /** Şu anki derste bu sınıfın dersini veren öğretmenler (ders programı) */
  lessonTeacherIds: readonly string[];
  /** Şu anki derse görevlendirilen öğretmenler */
  coverTeacherIds: readonly string[];
  /** Bugün bu tahtanın katında (ya da okulda) nöbetçi olan öğretmenler */
  dutyTeacherIds: readonly string[];
  /** Ders saatinde her öğretmen açabilir (okul ayarı "bütün öğretmenler" ve karekodla açma) */
  anyTeacher?: boolean;
  /** Dersler bittikten sonra açılan tahtanın açık kalma süresi (okul ayarı, dakika) */
  afterHoursMin?: number;
}

export type BoardAccess =
  | { allowed: true; as: BoardOpener; phase: BoardPhase; until: string; periodNo: number | null }
  | { allowed: false; phase: BoardPhase; reason: string; nextOpen: string | null };

/** İdarenin ders dışında acil durum için açtığı tahtanın en uzun açık kalma süresi */
export const BOARD_EMERGENCY_MIN = 10;
/** "+2 dk uzat": dersin bitişinden en çok bu kadar sonrasına kadar */
export const BOARD_EXTEND_MAX_MIN = 10;
export const BOARD_EXTEND_STEP_MIN = 2;
/** "+2 dk" yalnızca kilitlenmeye bu kadar kala açılır (tahtada uyarı da o an çıkar); her an açık görünmesin */
export const BOARD_EXTEND_WINDOW_SEC = 60;
/** Sunucu saat farkına pay bırakır (telefonun ya da tahtanın saati birkaç saniye ileride olabilir) */
export const BOARD_EXTEND_GRACE_SEC = 10;

/** Uzatma açık mı: kilitlenmeye en çok BOARD_EXTEND_WINDOW_SEC (+ pay) kaldı */
export function extendOpen(untilMs: number, nowMs: number, graceSec = 0): boolean {
  const left = untilMs - nowMs;
  return left > 0 && left <= (BOARD_EXTEND_WINDOW_SEC + graceSec) * 1000;
}
export const EXTEND_TOO_EARLY = 'Süre uzatma, kilitlenmeye 1 dakika kala açılır.';
/** Dersler bittikten sonra açılan tahtanın varsayılan açık kalma süresi (dakika) */
export const BOARD_AFTER_HOURS_MIN = 30;

const clock = (sec: number) => formatClock(Math.min(sec, 24 * 3600 - 60));

export function boardAccess(input: BoardAccessInput): BoardAccess {
  const { secondsOfDay: now, board, actor } = input;
  const sorted = sortPeriods(input.periods);
  const status = computeBellStatus(sorted, now, input.lunchThresholdMin ?? 30);
  const dayEnd = sorted.length ? parseClock(sorted[sorted.length - 1]!.end) : null;
  const phase: BoardPhase =
    status.kind === 'lesson' ? 'lesson' : status.kind === 'break' ? (status.isLunch ? 'lunch' : 'break') : status.kind === 'before' ? 'before' : status.kind === 'after' ? 'after' : 'off';
  const nextOpen = status.kind === 'break' || status.kind === 'before' ? status.next.start : null;

  // Teneffüste açık istisnası: ders günü içinde (ilk dersten son derse kadar) ders kuralı geçerli, kapanış gün sonu
  const exemptOpen = board.breakExempt && (status.kind === 'lesson' || status.kind === 'break');
  if (status.kind === 'lesson' || exemptOpen) {
    const until = exemptOpen && dayEnd !== null ? clock(dayEnd) : status.kind === 'lesson' ? clock(now + status.remainingSec) : clock(now);
    const periodNo = status.kind === 'lesson' ? status.period.no : null;
    const t = actor.teacherId;
    if (actor.admin) return { allowed: true, as: 'admin', phase, until, periodNo };
    if (t && input.lessonTeacherIds.includes(t)) return { allowed: true, as: 'lesson', phase, until, periodNo };
    if (t && input.coverTeacherIds.includes(t)) return { allowed: true, as: 'cover', phase, until, periodNo };
    if (t && input.dutyTeacherIds.includes(t)) return { allowed: true, as: 'duty', phase, until, periodNo };
    if (t && board.shared) return { allowed: true, as: 'shared', phase, until, periodNo };
    if (t && input.anyTeacher) return { allowed: true, as: 'teacher', phase, until, periodNo };
    return {
      allowed: false,
      phase,
      reason: !t
        ? 'Tahtayı öğretmenler, nöbetçi ve idare açabilir.'
        : board.shared
          ? 'Tahtayı öğretmenler açabilir.'
          : 'Bu saatte bu sınıfta dersiniz yok. Tahtayı dersin öğretmeni, nöbetçi ya da idare açabilir.',
      nextOpen: null,
    };
  }

  // Dersler bitti: öğretmenler ve idare açar (etüt, kurs, toplantı); okulun belirlediği süre sonra kilitlenir
  if (phase === 'after' && (actor.admin || actor.teacherId)) {
    return { allowed: true, as: actor.admin ? 'admin' : 'teacher', phase, until: clock(now + (input.afterHoursMin ?? BOARD_AFTER_HOURS_MIN) * 60), periodNo: null };
  }

  // Teneffüs, öğle arası, ilk dersten önce: öğretmenler ve idare açar; tahta sıradaki ders bitince kilitlenir.
  // Tatil ve ders olmayan gün: okulun belirlediği süre (dersler bittikten sonraki gibi).
  if (actor.admin || actor.teacherId) {
    const as: BoardOpener = actor.admin ? 'admin' : 'teacher';
    if (status.kind === 'break' || status.kind === 'before') {
      return { allowed: true, as, phase, until: status.next.end, periodNo: null };
    }
    return { allowed: true, as, phase, until: clock(now + (input.afterHoursMin ?? BOARD_AFTER_HOURS_MIN) * 60), periodNo: null };
  }
  const reason =
    phase === 'break' || phase === 'lunch' || phase === 'before'
      ? 'Tahtayı öğretmenler ve idare açabilir.'
      : phase === 'after'
        ? 'Dersler bitti; tahtayı öğretmenler ve idare açabilir.'
        : 'Bugün ders yok; tahtayı öğretmenler ve idare açabilir.';
  return { allowed: false, phase, reason, nextOpen };
}

/** "+5 dk uzat" sonrası açık kalma sonu: dersin bitişinden en çok 10 dakika sonrasına kadar */
export function extendUntil(currentUntil: string, lessonEnd: string): string {
  const next = parseClock(currentUntil) + BOARD_EXTEND_STEP_MIN * 60;
  const max = parseClock(lessonEnd) + BOARD_EXTEND_MAX_MIN * 60;
  return clock(Math.min(next, max));
}

/** Tahta arıza türleri (telefondan bildirim, panelde liste) */
export const BOARD_FAULT_KINDS = ['pen', 'display', 'sound', 'power', 'network', 'other'] as const;
export type BoardFaultKind = (typeof BOARD_FAULT_KINDS)[number];
export const BOARD_FAULT_LABELS: Record<BoardFaultKind, string> = {
  pen: 'Kalem / dokunmatik',
  display: 'Görüntü yok',
  sound: 'Ses yok',
  power: 'Açılmıyor',
  network: 'İnternet yok',
  other: 'Diğer',
};

/**
 * Arıza bildirilince tahtanın kendi yaptığı test (tahta açık ve bağlıysa birkaç saniyede gelir). `null`: denetlenemedi.
 * Kişisel veri içermez; yalnızca donanım durumu ve servis için model, seri numarası ve sürüm.
 */
export interface BoardFaultChecks {
  /** Bulunan dokunmatik giriş aygıtı sayısı */
  touch: number | null;
  /** Bağlı görüntü çıkışı sayısı */
  displays: number | null;
  /** Ses kartı sayısı */
  audio: number | null;
  /** Ses kısık mı */
  muted: boolean | null;
  /** Sunucuya gidip gelme süresi (ms) */
  latencyMs: number | null;
  /** Diskte boş yer (yüzde) */
  diskFreePct: number | null;
  /** Tahta saatinin sunucudan farkı (saniye) */
  clockOffsetSec: number | null;
  /** Tahtanın açık kaldığı süre (saniye) */
  uptimeSec: number | null;
  /** Ön panel tuş aygıtı sayısı (0.26.0 ve sonrası; kilitliyken kapatılabilenler) */
  panelKeys?: number | null;
  /** Bugün tahta kilitliyken ön panel tuşlarına basılma sayısı */
  panelKeysPressed?: number | null;
  /** Panel tuşu taşıyan aygıtların adları (dokunulmayanlar nedeniyle) */
  panelKeyDevices?: string | null;
}

export interface BoardDevice {
  model: string | null;
  serial: string | null;
  os: string | null;
  version: string | null;
}

/** Testin sonucundan olası neden: idarenin ilk okuduğu cümle (panel ve telefon) */
export function faultCause(category: BoardFaultKind, c: BoardFaultChecks): { text: string; hardware: boolean } {
  const extra: string[] = [];
  if (c.diskFreePct !== null && c.diskFreePct < 5) extra.push(`Diskte yer neredeyse kalmamış (%${Math.round(c.diskFreePct)} boş).`);
  if (c.clockOffsetSec !== null && Math.abs(c.clockOffsetSec) >= 120) extra.push(`Tahtanın saati ${Math.round(Math.abs(c.clockOffsetSec) / 60)} dakika kaymış.`);
  const withExtra = (text: string, hardware: boolean) => ({ text: [text, ...extra].join(' '), hardware });
  switch (category) {
    case 'pen':
      return c.touch === 0
        ? withExtra('Tahta dokunmatik çerçeveyi görmüyor. Çerçevenin kablosu çıkmış ya da çerçeve arızalı olabilir.', true)
        : withExtra('Dokunmatik çerçeve bağlı görünüyor. Kalem ucu ya da ayar sorunu olabilir; yeniden başlatmak çoğu zaman yeter.', false);
    case 'display':
      return c.displays === 0
        ? withExtra('Tahta bağlı bir ekran görmüyor. Görüntü kablosu ya da panel arızalı olabilir.', true)
        : withExtra('Tahta çalışıyor ve ekran bağlı görünüyor. Ekran kapalı, parlaklık kısık ya da kaynak seçimi yanlış olabilir.', false);
    case 'sound':
      if (c.audio === 0) return withExtra('Tahtada ses kartı bulunamadı. Ses donanımı ya da sürücüsü arızalı olabilir.', true);
      if (c.muted) return withExtra('Tahtanın sesi kapalı. Ses düğmesinden açılabilir.', false);
      return withExtra('Ses kartı çalışıyor. Hoparlör kablosu çıkmış ya da hoparlör kapalı olabilir.', false);
    case 'network':
      if (c.latencyMs !== null && c.latencyMs > 1500) return withExtra(`Tahta sunucuya ulaşıyor ama bağlantı çok yavaş (${Math.round(c.latencyMs)} ms).`, false);
      return withExtra('Tahta şu an sunucuya ulaşabiliyor. Kesinti geçici olabilir ya da sorun tarayıcıdadır.', false);
    case 'power':
      return withExtra('Tahta şu an açık ve yanıt veriyor. Açılma sorunu ara ara oluyor olabilir; elektrik bağlantısı denetlenmeli.', false);
    default:
      return extra.length ? { text: extra.join(' '), hardware: false } : { text: 'Tahtanın testinde sorun görünmüyor.', hardware: false };
  }
}

/** Tahta kayıtlarındaki işlemlerin adları (panelde "Kayıtlar", tahtanın son olayları) */
export const BOARD_EVENT_LABELS: Record<string, string> = {
  unlock: 'Açtı',
  lock: 'Kilitledi',
  extend: 'Süreyi uzattı',
  shutdown: 'Dersler bitti, kullanılmadığı için kapandı',
  'offline-unlock': 'İnternetsiz kodla açıldı',
  tamper: 'Kurcalama',
  'auto-lock': 'Zil ile kilitlendi',
  'exam-start': 'Sınav sayacını başlattı',
  'exam-stop': 'Sınavı bitirdi',
  file: 'Dosya gönderdi',
  'remove-code': 'Kaldırma kodu aldı',
  restart: 'Yeniden başlattı',
  'shutdown-cmd': 'Kapatma komutu verdi',
  'remote-off': 'Uzaktan kapatıldı',
  'remote-off-refused': 'Uzaktan kapatılmadı',
  'power-on': 'Tahta açıldı',
  'power-off': 'Tahta kapatıldı',
  'power-lost': 'Tahta beklenmedik kapandı',
  'service-stop': 'Kilit hizmeti durduruldu',
  'service-crash': 'Kilit hizmeti beklenmedik durdu',
  watchdog: 'Bekçi',
  update: 'Program güncellendi',
};

/** Olayın tek satırlık metni: "Tahta kapatıldı (yeniden başlatıldı)", "Bekçi durdurulan kilit hizmetini yeniden açtı" */
export function boardEventText(action: string, note?: string | null): string {
  const label = BOARD_EVENT_LABELS[action] ?? action;
  if (!note) return label;
  return action === 'watchdog' ? `${label} ${note}` : `${label} (${note})`;
}

/** Kurcalama sayılıp idareye bildirilen olaylar */
export const BOARD_ALARM_EVENTS = ['tamper', 'service-stop', 'watchdog'] as const;

/** Tahtanın son durması (hizmet kapanırken bildirir): kapatıldı, yeniden başlıyor, yalnızca hizmet durduruldu */
export interface BoardStop {
  kind: 'off' | 'reboot' | 'service';
  at: string;
}

/**
 * Çevrimdışı tahtanın hapı (tasarım C): kapatıldıysa gri, hizmet durdurulduysa kırmızı, nedeni bilinmiyorsa
 * "Bağlantı yok" (ders saatinde turuncu). "Bağlantı yok", kilit yok demek değildir: kilit internetsiz de çalışır.
 */
export function boardOfflineState(b: { stop?: BoardStop | null; condition?: string; lastSeenAt?: string | null }): { label: string; tone: 'gray' | 'amber' | 'red'; at: string | null } {
  const s = b.stop;
  if (s?.kind === 'service') return { label: 'Hizmet durduruldu', tone: 'red', at: s.at };
  if (s?.kind === 'reboot') return { label: 'Yeniden başlatılıyor', tone: 'gray', at: s.at };
  if (s?.kind === 'off') return { label: 'Kapatıldı', tone: 'gray', at: s.at };
  return { label: 'Bağlantı yok', tone: b.condition === 'offline' ? 'amber' : 'gray', at: b.lastSeenAt ?? null };
}

/* ---------- Uzaktan kapatma (tahta 0.30.0) ---------- */

/** Tek tahtayı kapatmanın sonucu (sunucu yanıtı) */
export interface BoardShutdownResult {
  ok: boolean;
  confirmed: boolean;
  refused: boolean;
  reason: string | null;
}

/**
 * Tek tahta kapatmanın sonucu, yalnızca gerçekte olan (KURALLAR 3.8): "kapandı" ancak tahta bildirince yazılır.
 * tone: success (kapandı), warning (komut gitti, doğrulanmadı), danger (kapanmadı).
 */
export function boardShutdownText(name: string, r: BoardShutdownResult): { text: string; tone: 'success' | 'warning' | 'danger' } {
  if (r.confirmed) return { text: `${name} kapandı. Yeniden açmak için tahtadaki güç düğmesine basılır.`, tone: 'success' };
  if (r.refused) return { text: `${name} kapanmadı (${r.reason ?? 'tahta kapatmayı kabul etmedi'}).`, tone: 'danger' };
  return { text: 'Kapatma komutu gitti ama tahta kapandığını bildirmedi. Tahtaya bakın.', tone: 'warning' };
}

/** Toplu kapatmanın önizlemesi (onayda yazılacak sayı) ve sonucu */
export interface BoardShutdownAllPreview {
  count: number;
  total: number;
  open: number;
  offline: number;
  old: number;
  exam: number;
}
export interface BoardShutdownAllResult {
  sent: number;
  off: number;
  silent: number;
  refused: number;
  refusedReasons: Record<string, number>;
  open: number;
  offline: number;
  old: number;
  exam: number;
}

/** Kapatılmayacak tahtalar (onay penceresinde ve sonuçta ayrı ayrı sayılır) */
export function boardShutdownSkipped(r: Pick<BoardShutdownAllPreview, 'open' | 'offline' | 'old' | 'exam'>): string[] {
  const out: string[] = [];
  if (r.open) out.push(`${r.open} tahta derste açık olduğu için kapatılmaz.`);
  if (r.exam) out.push(`${r.exam} tahtada sınav sürdüğü için kapatılmaz.`);
  if (r.offline) out.push(`${r.offline} tahta bağlı değil; kapatılamaz.`);
  if (r.old) out.push(`${r.old} tahtanın programı eski; kapatmak için programı güncelleyin.`);
  return out;
}

/** Toplu kapatmanın sonucu: her durum ayrı cümle (KURALLAR 3.8) */
export function boardShutdownAllText(r: BoardShutdownAllResult): { lines: string[]; tone: 'success' | 'warning' } {
  const lines: string[] = [];
  if (r.off) lines.push(`${r.off} tahta kapandı.`);
  if (r.silent) lines.push(`${r.silent} tahtaya komut gitti ama tahta kapandığını bildirmedi.`);
  if (r.refused) lines.push(`${r.refused} tahta kapanmadı (${Object.keys(r.refusedReasons).join(', ')}).`);
  if (r.open) lines.push(`${r.open} tahta derste açık olduğu için kapatılmadı.`);
  if (r.exam) lines.push(`${r.exam} tahtada sınav sürdüğü için kapatılmadı.`);
  if (r.offline) lines.push(`${r.offline} tahta bağlı değil; kapatılamadı.`);
  if (r.old) lines.push(`${r.old} tahtanın programı eski; kapatmak için programı güncelleyin.`);
  if (!lines.length) lines.push('Kapatılacak tahta yok.');
  return { lines, tone: r.off === r.sent && r.sent > 0 && lines.length === 1 ? 'success' : 'warning' };
}

/* ---------- Tahtalara giden toplu işlemlerin sonucu (KURALLAR 3.8) ---------- */

/**
 * Anons, sesli anons ve dosya gönderiminin sonucu. Tahta bunları aldığını bildirmez; bu yüzden "göründü" ya da
 * "çaldı" değil "gönderildi" yazılır. Bağlı olmayan tahtalar ayrı sayılır: anons onlara hiç ulaşmaz, dosyayı ise
 * açılınca alırlar.
 */
export function boardSendText(kind: 'notice' | 'voice' | 'file', r: { count: number; online: number; files?: number }): { text: string; tone: 'success' | 'warning' | 'error' } {
  if (!r.count) return { text: 'Gönderilecek tahta yok.', tone: 'error' };
  const off = r.count - r.online;
  if (kind === 'file') {
    const what = `${r.files ?? 1} dosya`;
    if (!r.online) return { text: `${what} kaydedildi. ${r.count} tahtanın hiçbiri şu an bağlı değil; açılınca alır.`, tone: 'warning' };
    return { text: `${what} ${r.online} tahtaya gönderildi.${off ? ` ${off} tahta bağlı değil; açılınca alır.` : ''}`, tone: off ? 'warning' : 'success' };
  }
  const name = kind === 'voice' ? 'Sesli anons' : 'Anons';
  const miss = kind === 'voice' ? 'sesli anonsu çalamaz' : 'anonsu göremez';
  if (!r.online) return { text: `Tahtaların hiçbiri şu an bağlı değil; ${name.toLocaleLowerCase('tr')} gönderilemedi.`, tone: 'error' };
  return { text: `${name} ${r.online} tahtaya gönderildi.${off ? ` ${off} tahta bağlı değil; ${miss}.` : ''}`, tone: off ? 'warning' : 'success' };
}

/** Acil durumun ulaştığı panolar ve tahtalar: bağlı olmayanlar bağlanınca uyarıyı gösterir (uyarı sürer) */
export interface EmergencyReach {
  screens: { total: number; online: number };
  boards: { total: number; online: number };
}
export function emergencyReachText(r: EmergencyReach): { text: string; tone: 'success' | 'warning' } {
  const sent: string[] = [];
  if (r.screens.online) sent.push(`${r.screens.online} panoya`);
  if (r.boards.online) sent.push(`${r.boards.online} tahtaya`);
  const offS = r.screens.total - r.screens.online;
  const offB = r.boards.total - r.boards.online;
  const off: string[] = [];
  if (offS) off.push(`${offS} pano`);
  if (offB) off.push(`${offB} tahta`);
  const first = sent.length ? `Acil durum uyarısı ${sent.join(' ve ')} gönderildi.` : 'Acil durum başlatıldı ama şu an bağlı pano ya da tahta yok.';
  const second = off.length ? ` ${off.join(' ve ')} bağlı değil; bağlanınca uyarıyı gösterir.` : '';
  return { text: first + second, tone: off.length || !sent.length ? 'warning' : 'success' };
}
