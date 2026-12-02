import { describe, expect, it } from 'vitest';
import { isSleepTime, resolveScreenDisplay } from './screen.ts';

const settings = { sleepMode: 'screensaver' as const, sleepAfterMin: 30, sleepBeforeMin: 30, sleepOffDays: true };
const periods = [
  { no: 1, start: '08:30', end: '09:10' },
  { no: 2, start: '09:20', end: '15:00' },
];
const at = (hm: string) => {
  const [h, m] = hm.split(':').map(Number);
  return h! * 3600 + m! * 60;
};

describe('isSleepTime', () => {
  it('ders saatlerinde ve yarım saat öncesi/sonrasında uyanık', () => {
    expect(isSleepTime({ settings, periods, secondsOfDay: at('08:00'), offDay: false })).toBe(false);
    expect(isSleepTime({ settings, periods, secondsOfDay: at('12:00'), offDay: false })).toBe(false);
    expect(isSleepTime({ settings, periods, secondsOfDay: at('15:29'), offDay: false })).toBe(false);
  });
  it('gece uyur', () => {
    expect(isSleepTime({ settings, periods, secondsOfDay: at('07:59'), offDay: false })).toBe(true);
    expect(isSleepTime({ settings, periods, secondsOfDay: at('15:30'), offDay: false })).toBe(true);
    expect(isSleepTime({ settings, periods, secondsOfDay: at('23:00'), offDay: false })).toBe(true);
  });
  it('hafta sonu ayara göre, kapalıyken hiç', () => {
    expect(isSleepTime({ settings, periods: null, secondsOfDay: at('12:00'), offDay: true })).toBe(true);
    expect(isSleepTime({ settings: { ...settings, sleepOffDays: false }, periods: null, secondsOfDay: at('12:00'), offDay: true })).toBe(false);
    expect(isSleepTime({ settings: { ...settings, sleepMode: 'off' }, periods, secondsOfDay: at('23:00'), offDay: false })).toBe(false);
  });
  it('zil çizelgesi yoksa iş günü uyumaz', () => {
    expect(isSleepTime({ settings, periods: null, secondsOfDay: at('23:00'), offDay: false })).toBe(false);
  });
});

describe('resolveScreenDisplay', () => {
  it('varsayılanlar ve sınırlar', () => {
    expect(resolveScreenDisplay(null).mode).toBe('board');
    expect(resolveScreenDisplay({ mode: 'wall' as never }).mode).toBe('board');
    expect(resolveScreenDisplay({ orientation: 'portrait', mode: 'slides' })).toEqual({ orientation: 'portrait', mode: 'slides', classIds: [], animations: 'auto' });
  });
});

describe('nextWake ve zonedToEpoch', () => {
  const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
  // 2026-12-04 Cuma, 05-06 hafta sonu, 07 Pazartesi
  const dayAt = (d: string) => {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    return wd === 0 || wd === 6 ? { periods: null, offDay: true } : { periods, offDay: false };
  };
  it('akşam uyuyunca ertesi ders gününün ilk dersinden 30 dk önce uyanır; hafta sonu atlanır', async () => {
    const { nextWake } = await import('./screen.ts');
    expect(nextWake({ settings, fromIsoDate: '2026-12-03', fromSecondsOfDay: at('16:00'), addDays, dayAt })).toEqual({ isoDate: '2026-12-04', secondsOfDay: at('08:00') });
    expect(nextWake({ settings, fromIsoDate: '2026-12-04', fromSecondsOfDay: at('16:00'), addDays, dayAt })).toEqual({ isoDate: '2026-12-07', secondsOfDay: at('08:00') });
    // Sabah erken: aynı gün
    expect(nextWake({ settings, fromIsoDate: '2026-12-07', fromSecondsOfDay: at('06:10'), addDays, dayAt })).toEqual({ isoDate: '2026-12-07', secondsOfDay: at('08:00') });
    // Hafta sonu uyumuyorsa gece yarısı uyanır
    expect(nextWake({ settings: { ...settings, sleepOffDays: false }, fromIsoDate: '2026-12-04', fromSecondsOfDay: at('16:00'), addDays, dayAt })).toEqual({ isoDate: '2026-12-05', secondsOfDay: 0 });
    expect(nextWake({ settings: { ...settings, sleepMode: 'off' }, fromIsoDate: '2026-12-04', fromSecondsOfDay: at('16:00'), addDays, dayAt })).toBeNull();
  });
  it('okul saatini gerçek zamana çevirir (İstanbul UTC+3)', async () => {
    const { zonedToEpoch } = await import('./time.ts');
    expect(new Date(zonedToEpoch('2026-12-07', at('08:00'), 'Europe/Istanbul')).toISOString()).toBe('2026-12-07T05:00:00.000Z');
    expect(new Date(zonedToEpoch('2026-03-29', at('03:30'), 'Europe/Berlin')).toISOString()).toBe('2026-03-29T01:30:00.000Z');
  });
});

describe('belirlenen açılış ve kapanış saatleri', () => {
  const fixed = { ...settings, sleepHoursMode: 'fixed' as const, sleepWakeAt: '07:30', sleepAt: '17:30' };
  it('okul günlerinde belirlenen saatlere göre; zil çizelgesi yoksa da çalışır', () => {
    expect(isSleepTime({ settings: fixed, periods, secondsOfDay: at('07:29'), offDay: false })).toBe(true);
    expect(isSleepTime({ settings: fixed, periods, secondsOfDay: at('07:30'), offDay: false })).toBe(false);
    expect(isSleepTime({ settings: fixed, periods, secondsOfDay: at('16:30'), offDay: false })).toBe(false);
    expect(isSleepTime({ settings: fixed, periods: null, secondsOfDay: at('18:00'), offDay: false })).toBe(true);
  });
  it('tatilde hafta sonu ayarına göre; geçersiz saatte zil çizelgesine döner', () => {
    expect(isSleepTime({ settings: fixed, periods: null, secondsOfDay: at('10:00'), offDay: true })).toBe(true);
    const bad = { ...fixed, sleepWakeAt: '18:00', sleepAt: '08:00' };
    // Zil çizelgesine göre 15:30'da uyur (son ders 15:00 + 30 dk)
    expect(isSleepTime({ settings: bad, periods, secondsOfDay: at('16:00'), offDay: false })).toBe(true);
    expect(isSleepTime({ settings: bad, periods, secondsOfDay: at('12:00'), offDay: false })).toBe(false);
  });
});
