import { describe, expect, it } from 'vitest';
import { DEFAULT_REPORT_SETTINGS, pickReportTopics, reportSettingsSchema, schoolSettingsSchema } from './index.ts';

describe('rehberlik raporu', () => {
  it('otomatik konu seçimi işletme ve aya göre sabit, farklı işletmede değişebilir, tekrar etmez', () => {
    const t = DEFAULT_REPORT_SETTINGS.topics;
    const a = pickReportTopics(t, 'isletme-1|2026-11');
    expect(a).toHaveLength(2);
    expect(new Set(a).size).toBe(2);
    expect(pickReportTopics(t, 'isletme-1|2026-11')).toEqual(a);
    const seen = new Set(Array.from({ length: 12 }, (_, i) => pickReportTopics(t, `isletme-${i}|2026-11`).join('|')));
    expect(seen.size).toBeGreaterThan(3);
    expect(pickReportTopics([], 'x')).toEqual([]);
    expect(pickReportTopics(['Tek'], 'x')).toEqual(['Tek']);
  });

  it('varsayılan form şemaya uyar; okul ayarında boşsa MEB formu kullanılır', () => {
    expect(reportSettingsSchema.parse(DEFAULT_REPORT_SETTINGS)).toEqual(DEFAULT_REPORT_SETTINGS);
    const s = schoolSettingsSchema.parse({});
    expect(s.internshipReport).toBeNull();
    expect(s.internshipCoordinatorSign).toBe(true);
  });
});
