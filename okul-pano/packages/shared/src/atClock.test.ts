import { describe, expect, it } from 'vitest';
import { atClock } from './time.ts';

describe('atClock: saate okunuşuna göre bulunma eki', () => {
  it('dakikaya göre', () => {
    expect(['11:10', '09:30', '08:40', '13:05', '10:20', '12:50', '14:06', '15:03', '16:09', '08:15'].map(atClock)).toEqual([
      "11:10'da",
      "09:30'da",
      "08:40'ta",
      "13:05'te",
      "10:20'de",
      "12:50'de",
      "14:06'da",
      "15:03'te",
      "16:09'da",
      "08:15'te",
    ]);
  });
  it('tam saatte saate göre', () => {
    expect(['10:00', '12:00', '09:00', '13:00', '20:00', '00:00', '14:00'].map(atClock)).toEqual(["10:00'da", "12:00'de", "09:00'da", "13:00'te", "20:00'de", "00:00'da", "14:00'te"]);
  });
});
