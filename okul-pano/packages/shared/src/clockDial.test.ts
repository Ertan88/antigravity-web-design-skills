import { describe, expect, it } from 'vitest';
import { bellStarts, dialPick, dialPos, normalizeClock } from './clockDial.ts';

describe('saat kadranı', () => {
  it('dış halka 1–12, iç halka 13–00', () => {
    expect(dialPick(0, -100, 100, 'hour')).toBe(12);
    expect(dialPick(100, 0, 100, 'hour')).toBe(3);
    expect(dialPick(0, -40, 100, 'hour')).toBe(0);
    expect(dialPick(40, 0, 100, 'hour')).toBe(15);
  });
  it('dakika adımı ve konum', () => {
    expect(dialPick(0, 100, 100, 'minute', 5)).toBe(30);
    expect(dialPick(-100, -2, 100, 'minute', 5)).toBe(45);
    expect(dialPos(20, 'hour', 100).inner).toBe(true);
    expect(Math.round(dialPos(3, 'hour', 100).x)).toBe(84);
  });
  it('yazılan saat ve zil saatleri', () => {
    expect(normalizeClock('8.5')).toBe('08:05');
    expect(normalizeClock('0830')).toBe('08:30');
    expect(normalizeClock('25:00')).toBeNull();
    expect(bellStarts([{ periods: [{ start: '09:20' }, { start: '08:30' }] }, { periods: [{ start: '08:30' }] }])).toEqual(['08:30', '09:20']);
  });
});
