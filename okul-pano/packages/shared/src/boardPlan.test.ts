import { describe, expect, it } from 'vitest';
import { buildPlan, freeSpot, planBoxText, planBuildings, planState, zoneNames, PLAN_AUTO_UNPLACED, PLAN_AUTO_WORKSHOP, type PlanArea, type PlanBoardLike } from './boardPlan.ts';

const L = { workshop: 'Atölyeler', noFloor: 'Katı seçilmemiş', unplaced: 'Plana yerleştirilmemiş', other: 'Diğer' };
const b = (id: string, extra: Partial<PlanBoardLike> = {}): PlanBoardLike => ({ id, name: id, floor: '1. Kat', kind: 'class', ...extra });

describe('kat planı', () => {
  it('atölyeler alanlarına göre ayrı alanda; alanı olmayanlar Atölyeler alanında', () => {
    const w = (id: string, zone: string | null) => b(id, { kind: 'workshop', floor: null, zone });
    const plan = buildPlan([], [b('a'), w('e', 'Atölye binası'), w('k', ' atölye  BİNASI'), w('m', 'Bahçe atölyeleri'), w('x', null)], L);
    expect(plan.map((a) => [a.name, a.spots.length])).toEqual([
      ['1. Kat', 1],
      ['Atölye binası', 2],
      ['Bahçe atölyeleri', 1],
      ['Atölyeler', 1],
    ]);
    expect(zoneNames([w('e', 'Atölye binası'), w('k', 'atölye binası'), b('c', { zone: 'Sınıfta yok sayılır' })])).toEqual(['Atölye binası']);
  });

  it('boş yer: kutularla çakışmayan ilk yer', () => {
    expect(freeSpot([])).toEqual({ x: 17, y: 22, vertical: false });
    expect(freeSpot([{ x: 17, y: 22, vertical: false }])).toEqual({ x: 39, y: 22, vertical: false });
    const full = [17, 39, 61, 83].map((x) => ({ x, y: 22, vertical: false }));
    expect(freeSpot(full)).toEqual({ x: 17, y: 78, vertical: false });
  });

  it('alan yoksa katlara göre koridorun iki yanına dizer', () => {
    const plan = buildPlan([], [b('a'), b('b'), b('c'), b('w', { kind: 'workshop', floor: null }), b('n', { floor: null })], L);
    expect(plan.map((a) => a.name)).toEqual(['1. Kat', 'Atölyeler', 'Katı seçilmemiş']);
    const floor = plan[0]!;
    expect(floor.auto).toBe(true);
    expect(floor.spots).toHaveLength(3);
    expect(new Set(floor.spots.map((s) => s.y))).toEqual(new Set([22, 78]));
    expect(plan[1]!.id).toBe(PLAN_AUTO_WORKSHOP);
  });

  it('eski koridor sırası korunur', () => {
    const plan = buildPlan([], [b('a', { planPos: { row: 'bottom', order: 0 } }), b('b', { planPos: { row: 'top', order: 1 } }), b('c', { planPos: { row: 'top', order: 0 } })], L);
    const s = plan[0]!.spots;
    const top = s.filter((x) => x.y === 22).sort((p, q) => p.x - q.x).map((x) => x.boardId);
    expect(top).toEqual(['c', 'b']);
    expect(s.find((x) => x.boardId === 'a')!.y).toBe(78);
  });

  it('kalabalık katta kutu küçülür, taşmaz', () => {
    const plan = buildPlan([], Array.from({ length: 14 }, (_, i) => b(`t${i}`)), L);
    const a = plan[0]!;
    expect(a.boxW).toBeLessThan(13);
    for (const s of a.spots) {
      expect(s.x - a.boxW / 2).toBeGreaterThanOrEqual(0);
      expect(s.x + a.boxW / 2).toBeLessThanOrEqual(100);
    }
  });

  it('okulun alanları varsa yerleştirilmeyen tahtalar ayrı alanda', () => {
    const areas: PlanArea[] = [{ id: 'x', name: 'Ana Bina · Kat 1', building: 'Ana Bina', color: 'indigo', doors: [], imageUrl: null, sort: 0 }];
    const plan = buildPlan(areas, [b('a', { plan: { areaId: 'x', x: 30, y: 20, vertical: false } }), b('b', { plan: { areaId: 'silinmiş', x: 1, y: 1, vertical: false } }), b('c')], L);
    expect(plan.map((a) => a.id)).toEqual(['x', PLAN_AUTO_UNPLACED]);
    expect(plan[0]!.spots).toEqual([{ boardId: 'a', x: 30, y: 20, vertical: false }]);
    expect(plan[1]!.spots.map((s) => s.boardId).sort()).toEqual(['b', 'c']);
  });

  it('binaya göre gruplar', () => {
    const g = planBuildings([{ building: 'Ana Bina' }, { building: 'Atölyeler' }, { building: 'ana bina' }, { building: null }], 'Diğer');
    expect(g.map((x) => [x.name, x.areas.length])).toEqual([
      ['Ana Bina', 2],
      ['Atölyeler', 1],
      ['Diğer', 1],
    ]);
  });

  it('kutu yazısı: yer adı büyük, sınıf altta', () => {
    expect(planBoxText(b('a', { placeName: 'A-Kat1-02', className: '9-A' }), (n) => n)).toEqual({ main: 'A-Kat1-02', sub: '9-A' });
    expect(planBoxText(b('a', { className: '9-A' }), (n) => n)).toEqual({ main: '9-A', sub: null });
    expect(planBoxText(b('Elektrik atölyesi', { kind: 'workshop', placeName: 'Elk-01' }), (n) => n)).toEqual({ main: 'Elk-01', sub: 'Elektrik atölyesi' });
  });

  it('durum noktası', () => {
    expect(planState({ online: true, condition: 'ui' })).toBe('trouble');
    expect(planState({ online: true, openFaults: ['sound'] })).toBe('trouble');
    expect(planState({ online: true, unlocked: {} })).toBe('open');
    expect(planState({ online: false })).toBe('offline');
    expect(planState({ online: true })).toBe('locked');
  });
});
