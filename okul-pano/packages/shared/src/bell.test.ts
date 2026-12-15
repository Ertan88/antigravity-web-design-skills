import { describe, expect, it } from 'vitest';
import { blockLabel, compressDay, computeBellStatus, generatePeriods, lunchIndex, pickSchedule, setGapAfter, validatePeriods, type Period } from './bell.ts';
import { parseClock } from './time.ts';

const periods: Period[] = generatePeriods({
  firstStart: '08:30',
  lessonMin: 40,
  breakMin: 10,
  count: 6,
  lunchAfter: 4,
  lunchMin: 45,
});

describe('generatePeriods', () => {
  it('ders, teneffüs ve öğle arasını kurala göre üretir', () => {
    expect(periods.map((p) => `${p.no} ${p.start}-${p.end}`)).toEqual([
      '1 08:30-09:10',
      '2 09:20-10:00',
      '3 10:10-10:50',
      '4 11:00-11:40',
      '5 12:25-13:05',
      '6 13:15-13:55',
    ]);
  });
});

describe('computeBellStatus', () => {
  it('ilk dersten önce derslerin başlamasına kalan süreyi verir', () => {
    const s = computeBellStatus(periods, parseClock('08:00'));
    expect(s).toMatchObject({ kind: 'before', remainingSec: 30 * 60 });
  });

  it('ders sırasında dersin bitmesine kalan süreyi verir', () => {
    const s = computeBellStatus(periods, parseClock('09:30') + 15);
    expect(s.kind).toBe('lesson');
    if (s.kind !== 'lesson') return;
    expect(s.period.no).toBe(2);
    expect(s.remainingSec).toBe(30 * 60 - 15);
    expect(s.next?.no).toBe(3);
  });

  it('teneffüste sıradaki derse kalan süreyi verir', () => {
    const s = computeBellStatus(periods, parseClock('09:12'));
    expect(s).toMatchObject({ kind: 'break', isLunch: false, remainingSec: 8 * 60 });
  });

  it('uzun arayı öğle arası olarak tanır', () => {
    const s = computeBellStatus(periods, parseClock('12:00'));
    expect(s).toMatchObject({ kind: 'break', isLunch: true, remainingSec: 25 * 60 });
  });

  it('öğle arası eşiği teneffüs süresine eşit ya da altında girilse de teneffüsler teneffüs kalır', () => {
    expect(computeBellStatus(periods, parseClock('09:12'), 10)).toMatchObject({ kind: 'break', isLunch: false });
    expect(computeBellStatus(periods, parseClock('12:00'), 10)).toMatchObject({ kind: 'break', isLunch: true });
    // Öğle arası olmayan gün (aralar eşit): eşik düşük olsa da öğle arası yok
    const flat = generatePeriods({ firstStart: '08:30', lessonMin: 40, breakMin: 15, count: 5 });
    expect(lunchIndex(flat, 10)).toBe(-1);
    expect(computeBellStatus(flat, parseClock('09:15'), 10)).toMatchObject({ kind: 'break', isLunch: false });
  });

  it('öğle arası günün en uzun arasıdır ve günde bir tanedir', () => {
    expect(lunchIndex(periods)).toBe(4);
    // Arife: dersler öğleden önce bitince öğle arası kalmaz
    expect(lunchIndex(periods.slice(0, 4), 10)).toBe(-1);
    // Tek ara eşikten uzunsa öğle arası
    expect(lunchIndex(periods.slice(3, 5))).toBe(1);
    expect(lunchIndex(periods.slice(0, 2))).toBe(-1);
  });

  it('ders bitiş anında teneffüse geçer (sınır değeri)', () => {
    expect(computeBellStatus(periods, parseClock('09:10')).kind).toBe('break');
    expect(computeBellStatus(periods, parseClock('09:20')).kind).toBe('lesson');
  });

  it('son dersten sonra okul çıkışı durumuna geçer', () => {
    expect(computeBellStatus(periods, parseClock('14:00')).kind).toBe('after');
  });

  it('çizelge boşsa kapalıdır', () => {
    expect(computeBellStatus([], 0).kind).toBe('off');
  });
});

describe('pickSchedule', () => {
  it('hafta gününe uyan çizelgeyi seçer, hafta sonu boş döner', () => {
    const weekday = { id: 'a', name: 'Hafta içi', weekdays: [1, 2, 3, 4], periods };
    const friday = { id: 'b', name: 'Cuma', weekdays: [5], periods: periods.slice(0, 4) };
    expect(pickSchedule([weekday, friday], 5)?.id).toBe('b');
    expect(pickSchedule([weekday, friday], 2)?.id).toBe('a');
    expect(pickSchedule([weekday, friday], 6)).toBeNull();
  });

  it('aynı günü kapsayan çizelgelerden daha özel olanı (az günlü) seçer', () => {
    const all = { id: 'a', name: 'Hafta içi', weekdays: [1, 2, 3, 4, 5], periods, sortOrder: 0 };
    const friday = { id: 'b', name: 'Cuma', weekdays: [5], periods: periods.slice(0, 4), sortOrder: 1 };
    expect(pickSchedule([all, friday], 5)?.id).toBe('b');
    expect(pickSchedule([all, friday], 4)?.id).toBe('a');
  });
});

describe('validatePeriods', () => {
  it('çakışmaları ve hatalı saatleri yakalar', () => {
    expect(validatePeriods(periods)).toBeNull();
    expect(validatePeriods([{ no: 1, start: '09:00', end: '08:00' }])).toMatch(/bitiş/);
    expect(
      validatePeriods([
        { no: 1, start: '08:00', end: '08:40' },
        { no: 2, start: '08:30', end: '09:10' },
      ]),
    ).toMatch(/çakışıyor/);
    expect(
      validatePeriods([
        { no: 1, start: '08:00', end: '08:40' },
        { no: 1, start: '09:00', end: '09:40' },
      ]),
    ).toMatch(/birden fazla/);
  });
});


describe('öğleden sonra teneffüsü', () => {
  it('öğle arasından sonraki teneffüsler ayrı süreyle', () => {
    const r = generatePeriods({ firstStart: '08:00', lessonMin: 40, breakMin: 10, count: 11, lunchAfter: 5, lunchMin: 40, afternoonBreakMin: 5 });
    expect(r[5]).toEqual({ no: 6, start: '12:40', end: '13:20' });
    expect(r[10]).toEqual({ no: 11, start: '16:25', end: '17:05' });
  });
  it('ders sayısına göre düzen: tam eşleşen, yoksa bir büyüğü; elle sabitlenen gün önce', () => {
    const mk = (id: string, count: number, weekdays: number[] = []) => ({ id, name: id, weekdays, lessonCount: count, periods: generatePeriods({ firstStart: '08:00', lessonMin: 40, breakMin: 10, count }) });
    const all = [mk('9', 9), mk('11', 11), mk('cuma', 8, [5])];
    expect(pickSchedule(all, 1, { lessonCount: 9 })?.id).toBe('9');
    expect(pickSchedule(all, 1, { lessonCount: 10 })?.id).toBe('11');
    expect(pickSchedule(all, 1, { lessonCount: 12 })?.id).toBe('11');
    expect(pickSchedule(all, 5, { lessonCount: 9 })?.id).toBe('cuma');
    expect(pickSchedule(all, 3, { lessonCount: 0 })).toBeNull();
    // Ders programı yoksa hafta içi ilk düzen; hafta sonu zil yok
    expect(pickSchedule(all, 2)?.id).toBe('9');
    expect(pickSchedule(all, 6)).toBeNull();
  });
});

describe('blok ders', () => {
  const periods: Period[] = [
    { no: 8, start: '14:30', end: '15:10' },
    { no: 9, start: '15:20', end: '16:00' },
    { no: 10, start: '16:00', end: '16:40', block: true },
    { no: 11, start: '16:50', end: '17:30' },
  ];
  const at = (hm: string) => Number(hm.slice(0, 2)) * 3600 + Number(hm.slice(3)) * 60;

  it('blokta tek sayaç: bloğun sonuna kalan süre ve bloktan sonraki ders', () => {
    const s = computeBellStatus(periods, at('15:30'));
    expect(s.kind).toBe('lesson');
    if (s.kind !== 'lesson') return;
    expect(s.period.no).toBe(9);
    expect(s.block).toMatchObject({ first: { no: 9 }, last: { no: 10 }, next: { no: 11 }, remainingSec: 70 * 60, totalSec: 80 * 60 });
    const t = computeBellStatus(periods, at('16:10'));
    expect(t.kind === 'lesson' && t.period.no === 10 && t.block?.remainingSec === 30 * 60).toBe(true);
    // Bloğun dışındaki ders tek başına
    const u = computeBellStatus(periods, at('17:00'));
    expect(u.kind === 'lesson' && u.block === undefined).toBe(true);
    expect(blockLabel(periods[1]!, periods[2]!)).toBe('9-10. Ders (blok)');
  });

  it('blok dersin başlangıcı önceki dersin bitişi olmalı; ilk ders blok olamaz', () => {
    expect(validatePeriods(periods)).toBeNull();
    expect(validatePeriods(periods.map((p) => (p.no === 10 ? { ...p, start: '16:05' } : p)))).toMatch(/blok/);
    expect(validatePeriods([{ no: 1, start: '08:30', end: '09:10', block: true }])).toMatch(/İlk ders/);
  });

  it('araya teneffüs konunca blok çözülür; kısaltılmış günde blok korunur', () => {
    const g = setGapAfter(periods, 9, 10);
    expect(g.find((p) => p.no === 10)).toMatchObject({ start: '16:10', block: false });
    const c = compressDay(periods, 30, 5);
    expect(c.find((p) => p.no === 10)!.start).toBe(c.find((p) => p.no === 9)!.end);
  });
});
