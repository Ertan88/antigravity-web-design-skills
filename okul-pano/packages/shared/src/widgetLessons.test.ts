import { describe, expect, it } from 'vitest';
import { mergeWidgetLessons } from './widgetLessons.ts';

const l = (no: number, start: string, end: string, title: string, cover = false) => ({ no, noEnd: no, start, end, title, cover });

describe('mergeWidgetLessons', () => {
  it('art arda aynı ders tek blok olur; ara verilen, farklı ya da görev dersi ayrı kalır', () => {
    const out = mergeWidgetLessons([
      l(3, '10:20', '11:00', '10-A · Fizik'),
      l(2, '09:30', '10:10', '10-A · Fizik'),
      l(4, '11:10', '11:50', '10-A · Fizik', true),
      l(6, '13:30', '14:10', '10-A · Fizik'),
      l(7, '14:20', '15:00', '9-B · Fizik'),
    ]);
    expect(out).toEqual([
      { no: 2, noEnd: 3, start: '09:30', end: '11:00', title: '10-A · Fizik', cover: false },
      l(4, '11:10', '11:50', '10-A · Fizik', true),
      l(6, '13:30', '14:10', '10-A · Fizik'),
      l(7, '14:20', '15:00', '9-B · Fizik'),
    ]);
  });
});
