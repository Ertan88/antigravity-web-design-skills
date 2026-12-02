import { describe, expect, it } from 'vitest';
import { designDateIso, designDateText, designMonthIso, designMonthText, designTimeJoin, designTimeSplit } from './designs.ts';

describe('hazır şablon seçicili alanlar', () => {
  it('tarih, ay ve saat yazıya çevrilir ve geri okunur', () => {
    expect(designDateText('2026-11-14')).toBe('14 Kasım 2026 Cumartesi');
    expect(designDateIso('14 Kasım 2026 Cumartesi')).toBe('2026-11-14');
    expect(designDateIso('yarın')).toBeNull();
    expect(designMonthText('2026-10')).toBe('Ekim 2026');
    expect(designMonthIso('Ekim 2026')).toBe('2026-10');
    expect(designTimeSplit('09:20 · 2. ders')).toEqual({ time: '09:20', note: '2. ders' });
    expect(designTimeSplit('2. ders · 09:20')).toEqual({ time: '09:20', note: '2. ders' });
    expect(designTimeSplit('7.30 Okul önü')).toEqual({ time: '07:30', note: 'Okul önü' });
    expect(designTimeJoin('07:30', ' Okul önü ')).toBe('07:30 · Okul önü');
    expect(designTimeJoin('14:00', '')).toBe('14:00');
  });
});
