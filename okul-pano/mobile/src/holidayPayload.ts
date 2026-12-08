/** Okul tatil ilan edince gelen sessiz iletinin verisi (saf hesap; arka plan görevi kullanır) */
export type HolidayPayload = { type: 'school-holiday'; dates: string[]; userId?: string };

/** İleti verisi telefona farklı biçimlerde gelir: doğrudan alanlar, "dataString" ya da "body" içinde JSON */
export function holidayPayload(raw: unknown): HolidayPayload | null {
  const seen: unknown[] = [raw];
  for (let i = 0; i < seen.length && i < 12; i++) {
    let v = seen[i];
    if (typeof v === 'string') {
      try {
        v = JSON.parse(v);
      } catch {
        continue;
      }
    }
    if (!v || typeof v !== 'object') continue;
    const o = v as Record<string, unknown>;
    if (o.type === 'school-holiday' && typeof o.dates === 'string') {
      const dates = o.dates.split(',').filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
      return dates.length ? { type: 'school-holiday', dates, ...(typeof o.userId === 'string' ? { userId: o.userId } : {}) } : null;
    }
    seen.push(o.data, o.dataString, o.body, o.notification);
  }
  return null;
}
