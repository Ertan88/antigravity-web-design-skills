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

/** Giriş: ortası (yüzde) ve yönü (dik: sol/sağ duvarda ya da alanın içinde dik çizgi) */
export interface PlanDoor {
  x: number;
  y: number;
  vertical: boolean;
}

export interface PlanArea {
  id: string;
  name: string;
  /** Bina (gruplama; boşsa "Diğer") */
  building: string | null;
  color: PlanColor;
  doors: PlanDoor[];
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
    id: `auto:floor:${f}`,
    name: f,
    building: null,
    color: 'indigo',
    doors: [{ x: 0, y: 50, vertical: true }],
    imageUrl: null,
    sort: i,
    auto: true,
    ...corridor(boards.filter((b) => b.kind === 'class' && b.floor === f)),
  }));
  const ws = boards.filter((b) => b.kind === 'workshop');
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
