/**
 * Akıllı tahta kat planı (krokiden plan, web tasarım B, mobil tek alan): okul alanları (bina katı, atölye,
 * laboratuvar) kendisi tanımlar, tahtaları sürükleyip krokideki yerlerine bırakır. Alan tanımlanmamış okulda tahtalar
 * katlarına göre kendiliğinden koridorun iki yanına dizilir (bugünkü görünüm). Konumlar alanın yüzdesidir (kutunun
 * ortası), alan oranı sabittir (PLAN_ASPECT).
 */

/** Alan genişliği / yüksekliği (krokideki dikdörtgen) */
export const PLAN_ASPECT = 68 / 36;
/** Kutunun alan genişliğine oranı (yüzde); dik kutuda yükseklik */
export const PLAN_BOX_W = 22;

/** Alan renkleri: yeşil ve kırmızı yok (durum noktalarıyla karışmasın) */
export const PLAN_COLORS = {
  indigo: '#6366f1',
  sky: '#0ea5e9',
  fuchsia: '#d946ef',
  orange: '#f97316',
  violet: '#8b5cf6',
  slate: '#64748b',
} as const;
export type PlanColor = keyof typeof PLAN_COLORS;
export const PLAN_COLOR_KEYS = Object.keys(PLAN_COLORS) as PlanColor[];

/**
 * Krokideki çizim öğesi: tahtalardan bağımsızdır (tahta kutusu odanın içine bırakılsa da oda yalnızca çizimdir).
 * x, y sol üst köşe; w, h boyut (alanın yüzdesi). Koridorda w > h yatay, h > w dik demektir.
 */
export const PLAN_ITEM_TYPES = ['room', 'hall', 'stairs', 'lift', 'wc', 'exit', 'text'] as const;
export type PlanItemType = (typeof PLAN_ITEM_TYPES)[number];
export interface PlanItem {
  id: string;
  type: PlanItemType;
  x: number;
  y: number;
  w: number;
  h: number;
  name: string | null;
  /** Odanın kapısı: hangi duvarda ve o duvarın neresinde (ortası, duvarın yüzdesi); yoksa duvar kapalı çizilir */
  door?: PlanRoomDoor | null;
}
export const PLAN_ROOM_DOOR_SIDES = ['top', 'right', 'bottom', 'left'] as const;
export type PlanRoomDoorSide = (typeof PLAN_ROOM_DOOR_SIDES)[number];
export interface PlanRoomDoor {
  side: PlanRoomDoorSide;
  at: number;
}
/** Oda kapısının genişliği: alan genişliğinin yüzdesi (dik duvarda aynı uzunluk) */
export const PLAN_ROOM_DOOR_W = 5;
/** Kapı boşluğu, duvarın yüzdesi olarak (duvarın en çok %80'i) */
export function roomDoorGap(it: Pick<PlanItem, 'w' | 'h'>, side: PlanRoomDoorSide): number {
  const len = side === 'top' || side === 'bottom' ? it.w : it.h / PLAN_ASPECT;
  return Math.min(80, (PLAN_ROOM_DOOR_W / Math.max(len, 0.1)) * 100);
}
/** Bir alanda en çok bu kadar öğe (telefonda ve yazdırmada yavaşlamasın) */
export const PLAN_ITEM_MAX = 80;
export const PLAN_ITEM_LABELS: Record<PlanItemType, string> = {
  room: 'Oda',
  hall: 'Koridor',
  stairs: 'Merdiven',
  lift: 'Asansör',
  wc: 'WC',
  exit: 'Acil çıkış',
  text: 'Yazı',
};
/** Eklenince ilk boyut (alanın yüzdesi) ve hazır ad */
export const PLAN_ITEM_DEFAULTS: Record<PlanItemType, { w: number; h: number; name: string | null }> = {
  room: { w: 18, h: 26, name: 'Oda' },
  hall: { w: 60, h: 14, name: null },
  stairs: { w: 8, h: 30, name: null },
  lift: { w: 6, h: 11, name: null },
  wc: { w: 9, h: 16, name: null },
  exit: { w: 3, h: 14, name: null },
  text: { w: 18, h: 7, name: 'Yazı' },
};
/** Adı yazılabilen öğeler (diğerlerinde ad isteğe bağlı, simgenin altında küçük yazar) */
export const PLAN_ITEM_NAMED: PlanItemType[] = ['room', 'hall', 'text', 'wc', 'stairs'];

/** Giriş: ortası (yüzde) ve yönü (dik: sol/sağ duvarda ya da alanın içinde dik çizgi) */
export interface PlanDoor {
  x: number;
  y: number;
  vertical: boolean;
  /** Uzunluk: yatay girişte alan genişliğinin, dik girişte yüksekliğinin yüzdesi (yoksa hazır "Orta") */
  size?: number;
  /** "GİRİŞ" yazısı çizginin öbür tarafında */
  labelFlip?: boolean;
}

/** Giriş boyutları: Dar / Orta / Geniş (alanın yüzdesi); Orta eski girişlerin boyutudur */
export const PLAN_DOOR_SIZES = { narrow: { h: 15, v: 18 }, medium: { h: 30, v: 36 }, wide: { h: 50, v: 60 } } as const;
export type PlanDoorPreset = keyof typeof PLAN_DOOR_SIZES;
export const PLAN_DOOR_MIN = 5;
/** Girişin uzunluğu (yüzde) */
export const doorSize = (d: Pick<PlanDoor, 'vertical' | 'size'>) => d.size ?? (d.vertical ? PLAN_DOOR_SIZES.medium.v : PLAN_DOOR_SIZES.medium.h);

export interface PlanArea {
  id: string;
  name: string;
  /** Bina (gruplama; boşsa "Diğer") */
  building: string | null;
  color: PlanColor;
  doors: PlanDoor[];
  /** Çizim öğeleri (koridor, oda, merdiven…); eski kayıtta olmayabilir */
  items?: PlanItem[];
  /** Arkada soluk duran kroki resmi */
  imageUrl: string | null;
  sort: number;
}

/** Tahtanın plandaki yeri */
export interface PlanSpot {
  areaId: string;
  x: number;
  y: number;
  vertical: boolean;
}

export interface PlanBoardLike {
  id: string;
  name: string;
  floor: string | null;
  /** Atölye ve laboratuvarın alanı (ör. "Atölye binası") */
  zone?: string | null;
  kind: 'class' | 'workshop';
  className?: string | null;
  placeName?: string | null;
  planPos?: { row: 'top' | 'bottom'; order: number } | null;
  plan?: PlanSpot | null;
}

export interface BuiltArea extends PlanArea {
  /** Okulun tanımlamadığı, kendiliğinden oluşan alan */
  auto: boolean;
  /** Kutu genişliği (yüzde): kendiliğinden dizilen kalabalık katta küçülür */
  boxW: number;
  spots: { boardId: string; x: number; y: number; vertical: boolean }[];
}

const clamp = (n: number) => Math.min(100, Math.max(0, n));

/** Kutu yüksekliği (alan yüksekliğinin yüzdesi) */
export const PLAN_BOX_H = 22;

/**
 * Kutu genişliği: aynı sırada (yakın yükseklikte) 4'ten çok yatay kutu varsa kutular sığacak kadar küçülür
 * (kalabalık katın kendiliğinden dizilmiş hâli düzenlemeye geçince de üst üste binmez).
 */
export function fitBoxW(spots: { y: number; vertical: boolean }[]): number {
  const rows = new Map<number, number>();
  for (const s of spots) if (!s.vertical) rows.set(Math.round(s.y / PLAN_BOX_H), (rows.get(Math.round(s.y / PLAN_BOX_H)) ?? 0) + 1);
  const most = Math.max(0, ...rows.values());
  return most > 4 ? Math.min(PLAN_BOX_W, 88 / most) : PLAN_BOX_W;
}

/** Koridorun iki yanına dizme: üst sıra y=22, alt sıra y=78 */
function corridor(list: PlanBoardLike[]): { spots: BuiltArea['spots']; boxW: number } {
  const ordered = [...list].sort((a, b) => (a.planPos?.order ?? 999) - (b.planPos?.order ?? 999) || a.name.localeCompare(b.name, 'tr', { numeric: true }));
  let top = ordered.filter((b) => b.planPos?.row === 'top');
  let bottom = ordered.filter((b) => b.planPos?.row === 'bottom');
  const rest = ordered.filter((b) => !b.planPos);
  for (const b of rest) (top.length <= bottom.length ? top : bottom).push(b);
  if (!top.length && bottom.length > 1) [top, bottom] = [bottom.slice(0, Math.ceil(bottom.length / 2)), bottom.slice(Math.ceil(bottom.length / 2))];
  const most = Math.max(top.length, bottom.length, 1);
  const boxW = Math.min(PLAN_BOX_W, 88 / most);
  const row = (r: PlanBoardLike[], y: number) => r.map((b, i) => ({ boardId: b.id, x: 6 + ((i + 0.5) * 88) / r.length, y, vertical: false }));
  return { spots: [...row(top, 22), ...row(bottom, 78)], boxW };
}

export const PLAN_AUTO_WORKSHOP = 'auto:workshop';
/** Alanı girilmiş atölyelerin kendiliğinden alanı: auto:zone:<alan adı> */
export const PLAN_AUTO_ZONE = 'auto:zone:';
/** Kendiliğinden dizilmiş kat alanının kimlik öneki (ardından kat adı) */
export const PLAN_AUTO_FLOOR = 'auto:floor:';

/** Alan adı karşılaştırması: büyük-küçük harf, Türkçe harf ve boşluk farkı yok sayılır */
export const zoneKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');

/** Atölye alanları: girilen ilk yazımla, sıralı ve tekrarsız */
export function zoneNames(boards: Pick<PlanBoardLike, 'kind' | 'zone'>[]): string[] {
  const byKey = new Map<string, string>();
  for (const b of boards) {
    const z = b.kind === 'workshop' ? b.zone?.trim().replace(/\s+/g, ' ') : '';
    if (z && !byKey.has(zoneKey(z))) byKey.set(zoneKey(z), z);
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
}

/**
 * Elle kurulmuş planda yeni tahtanın yeri: alandaki kutularla çakışmayan ilk yer (önce koridorun üst sırası, sonra alt
 * sırası, sonra ortası; soldan sağa). Hiç boş yer yoksa alt sıranın sonuna konur (panelde sürüklenir).
 */
export function freeSpot(spots: { x: number; y: number; vertical: boolean }[]): { x: number; y: number; vertical: boolean } {
  const w = PLAN_BOX_W;
  const h = PLAN_BOX_H;
  const clash = (x: number, y: number) =>
    spots.some((s) => {
      const sw = s.vertical ? h / PLAN_ASPECT : w;
      const sh = s.vertical ? w * PLAN_ASPECT : h;
      return Math.abs(s.x - x) < (sw + w) / 2 && Math.abs(s.y - y) < (sh + h) / 2;
    });
  for (const y of [22, 78, 50]) {
    for (let i = 0; i < 4; i++) {
      const x = 6 + ((i + 0.5) * 88) / 4;
      if (!clash(x, y)) return { x, y, vertical: false };
    }
  }
  return { x: 94 - w / 2, y: 78, vertical: false };
}
export const PLAN_AUTO_NONE = 'auto:none';
export const PLAN_AUTO_UNPLACED = 'auto:unplaced';

/**
 * Plan: okulun alanları varsa tahtalar kendi yerlerinde, yeri olmayanlar "Plana yerleştirilmemiş" alanında; alan yoksa
 * katlara göre kendiliğinden (kat, atölyeler, katı seçilmemiş).
 */
export function buildPlan(areas: PlanArea[], boards: PlanBoardLike[], labels: { workshop: string; noFloor: string; unplaced: string; other: string }): BuiltArea[] {
  if (areas.length) {
    const ids = new Set(areas.map((a) => a.id));
    const out: BuiltArea[] = [...areas]
      .sort((a, b) => a.sort - b.sort)
      .map((a) => {
        const spots = boards.filter((b) => b.plan && b.plan.areaId === a.id).map((b) => ({ boardId: b.id, x: clamp(b.plan!.x), y: clamp(b.plan!.y), vertical: b.plan!.vertical }));
        return { ...a, auto: false, boxW: fitBoxW(spots), spots };
      });
    const left = boards.filter((b) => !b.plan || !ids.has(b.plan.areaId));
    if (left.length) out.push({ id: PLAN_AUTO_UNPLACED, name: labels.unplaced, building: labels.other, color: 'slate', doors: [], imageUrl: null, sort: 9999, auto: true, ...corridor(left) });
    return out;
  }
  const floors = [...new Set(boards.filter((b) => b.kind === 'class' && b.floor).map((b) => b.floor!))].sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
  const out: BuiltArea[] = floors.map((f, i) => ({
    id: `${PLAN_AUTO_FLOOR}${f}`,
    name: f,
    building: null,
    color: 'indigo',
    doors: [{ x: 0, y: 50, vertical: true }],
    imageUrl: null,
    sort: i,
    auto: true,
    ...corridor(boards.filter((b) => b.kind === 'class' && b.floor === f)),
  }));
  // Atölyeler alanlarına göre (ör. "Atölye binası"); alanı girilmemiş olanlar tek "Atölyeler" alanında
  zoneNames(boards).forEach((z, i) => {
    const list = boards.filter((b) => b.kind === 'workshop' && b.zone && zoneKey(b.zone) === zoneKey(z));
    out.push({ id: `${PLAN_AUTO_ZONE}${z}`, name: z, building: null, color: 'fuchsia', doors: [{ x: 0, y: 50, vertical: true }], imageUrl: null, sort: 800 + i, auto: true, ...corridor(list) });
  });
  const ws = boards.filter((b) => b.kind === 'workshop' && !b.zone?.trim());
  if (ws.length) out.push({ id: PLAN_AUTO_WORKSHOP, name: labels.workshop, building: null, color: 'fuchsia', doors: [{ x: 0, y: 50, vertical: true }], imageUrl: null, sort: 900, auto: true, ...corridor(ws) });
  const none = boards.filter((b) => b.kind === 'class' && !b.floor);
  if (none.length) out.push({ id: PLAN_AUTO_NONE, name: labels.noFloor, building: null, color: 'slate', doors: [], imageUrl: null, sort: 950, auto: true, ...corridor(none) });
  return out;
}

/** Alanları binaya göre gruplar (bina sırası alanların sırasıyla) */
export function planBuildings<A extends { building: string | null }>(areas: A[], other: string): { name: string; areas: A[] }[] {
  const out: { name: string; areas: A[] }[] = [];
  for (const a of areas) {
    const name = a.building?.trim() || other;
    let g = out.find((x) => x.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'));
    if (!g) out.push((g = { name, areas: [] }));
    g.areas.push(a);
  }
  return out;
}

/** Kutudaki yazı: yer adı varsa büyük yazı yer adı, altında sınıf */
export function planBoxText(b: PlanBoardLike, classText: (name: string) => string): { main: string; sub: string | null } {
  const cls = b.kind === 'workshop' ? null : b.className ? classText(b.className) : null;
  const place = b.placeName?.trim();
  if (place) return { main: place, sub: cls ?? (b.kind === 'workshop' ? b.name : null) };
  return { main: b.kind === 'workshop' ? b.name : (cls ?? b.name), sub: null };
}

/** Kutudaki durum noktası */
export type PlanState = 'trouble' | 'exam' | 'open' | 'offline' | 'locked';
export const PLAN_STATE_LABEL: Record<PlanState, string> = { trouble: 'sorunlu', exam: 'sınav', open: 'açık', offline: 'çevrimdışı', locked: 'kilitli' };
export const PLAN_STATE_COLOR: Record<PlanState, string> = { trouble: '#dc2626', exam: '#ca8a04', open: '#059669', offline: '#cbd5e1', locked: '#64748b' };

export function planState(b: { condition?: string; needsSetup?: boolean; removeRequested?: boolean; openFaults?: string[]; exam?: unknown; unlocked?: unknown; online?: boolean; paired?: boolean }): PlanState {
  if (b.condition === 'ui' || b.condition === 'unlocked' || b.needsSetup || b.removeRequested || (b.openFaults?.length ?? 0) > 0) return 'trouble';
  if (b.exam) return 'exam';
  if (b.unlocked) return 'open';
  if (!b.online || b.paired === false) return 'offline';
  return 'locked';
}
