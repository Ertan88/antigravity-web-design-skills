import type { Board } from './boards.ts';

/** Tahta ilk kurulumu (tasarım B): adım adım kontrol listesi. Elle işaretlenen adımlar "Tamam" ya da "Sonra" olur. */
export const SETUP_MANUAL = ['bios', 'source', 'admin', 'sound', 'unlock'] as const;
export type SetupManual = (typeof SETUP_MANUAL)[number];
/** "Sonra" seçilebilen adımlar: BIOS şifresi, kaynak kilidi, yönetici (etapadmin) şifresi. Denemeler yapılmadan kurulum bitmez. */
export const SETUP_LATER_OK: readonly SetupManual[] = ['bios', 'source', 'admin'];

export interface BoardSetup {
  items?: Partial<Record<SetupManual, 'ok' | 'later'>>;
  doneAt?: string;
  /** Bu özellikten önce kurulmuş tahta: eksik sayılmaz, liste yine de açılabilir */
  legacy?: boolean;
  /** Sihirbazda açılış menüsü şifresi adımı atlandı (isteğe bağlı adım; eksik sayılmaz) */
  grubSkip?: boolean;
}

/** off: okul açılış menüsü şifresi kullanmıyor, skip: sihirbazda atlandı (ikisi de eksik sayılmaz) */
export type SetupItemState = 'ok' | 'later' | 'todo' | 'bad' | 'unknown' | 'off' | 'skip';
export interface SetupView {
  items: Record<string, SetupItemState>;
  /** Zorunlu ve yapılmamış adım sayısı */
  required: number;
  /** "Sonra" denmiş ya da tahtanın bulduğu eksik (yapılabilir ama zorunlu değil) */
  later: number;
  done: boolean;
  doneAt: string | null;
  legacy: boolean;
}

const CLOCK_OK_SEC = 60;

/** Tahtanın kendi denetledikleri (0.21.0 ve sonrası bildirir; eski sürüm "bilinmiyor") */
function auto(h: Record<string, unknown>, key: string): SetupItemState {
  const v = h[key];
  return v === true ? 'ok' : v === false ? 'bad' : 'unknown';
}

/**
 * Açılış menüsü (GRUB) şifresi isteğe bağlıdır: okul ya da tahta için şifre belirlenmediyse "Kullanılmıyor".
 * Belirlendiyse tahta kendisi kurar; kurulduğunu bildirirse "Kuruldu", bildirmezse eksik.
 * Şifre tahtada elle (komutla) kurulduysa da "Kuruldu" sayılır.
 */
function grubState(h: Record<string, unknown>, wanted: boolean, skip: boolean): SetupItemState {
  if (h.grubPassword === true) return 'ok';
  if (!wanted) return skip ? 'skip' : 'off';
  return h.grubPassword === false ? 'bad' : 'unknown';
}

export function setupView(b: Pick<Board, 'needsSetup' | 'health' | 'setup' | 'grubHash'>, online: boolean, schoolGrub = false): SetupView {
  const s = (b.setup ?? {}) as BoardSetup;
  const h = (b.health ?? {}) as Record<string, unknown>;
  const m = s.items ?? {};
  const offset = typeof h.clockOffsetSec === 'number' ? Math.abs(h.clockOffsetSec) : null;
  const items: Record<string, SetupItemState> = {
    place: b.needsSetup ? 'todo' : 'ok',
    vt: auto(h, 'vtLock'),
    grub: grubState(h, schoolGrub || Boolean(b.grubHash), Boolean(s.grubSkip)),
    bios: m.bios ?? 'todo',
    source: m.source ?? 'todo',
    admin: m.admin ?? 'todo',
    net: online ? 'ok' : 'bad',
    clock: offset === null ? 'unknown' : offset < CLOCK_OK_SEC ? 'ok' : 'bad',
    unlock: m.unlock === 'ok' ? 'ok' : 'todo',
    sound: m.sound === 'ok' ? 'ok' : 'todo',
  };
  // Zorunlu: yer, deneme (aç-kilitle ve ses). İnternet ve saat tahtadan gelir, kurulum anında bakılır.
  const requiredKeys = ['place', 'unlock', 'sound', ...(s.doneAt ? [] : ['net', 'clock'])];
  const required = requiredKeys.filter((k) => items[k] !== 'ok').length;
  const later = ['bios', 'source', 'admin', 'vt', 'grub'].filter((k) => items[k] === 'later' || items[k] === 'bad' || (!s.doneAt && items[k] === 'todo')).length;
  return { items, required, later, done: Boolean(s.doneAt), doneAt: s.doneAt ?? null, legacy: Boolean(s.legacy) };
}

/** Kurulum bitirilebilir mi: zorunlu adımlar tamam, elle işaretlenenlerin hepsi "Tamam" ya da "Sonra" */
export function canFinish(v: SetupView): string | null {
  if (v.items.place !== 'ok') return 'Önce tahtanın türünü ve yerini seçin.';
  if (v.items.net !== 'ok') return 'Tahta şu an bağlı değil. Tahtanın açık ve internete bağlı olduğundan emin olun.';
  if (v.items.clock === 'bad') return 'Tahtanın saati 1 dakikadan fazla kaymış. Saat ayarını düzeltin.';
  for (const k of ['bios', 'source', 'admin'] as const) if (v.items[k] === 'todo') return 'Güvenlik adımlarını “Tamam” ya da “Sonra” olarak işaretleyin.';
  if (v.items.unlock !== 'ok') return 'Telefondan açıp kilitleme denemesini yapın.';
  if (v.items.sound !== 'ok') return 'Ses denemesini yapın.';
  return null;
}
