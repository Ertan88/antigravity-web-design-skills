/*
 * Saat kadranı (web ve telefon ortak hesabı): dış halka 1–12, iç halka 13–00; dakika kadranı 00–55.
 * Koordinatlar kadranın merkezine göredir (x sağa, y aşağı artar).
 */

export type DialMode = 'hour' | 'minute';

/** İç halkanın dış halkaya oranı (bu yarıçapın içine dokunulursa 13–00) */
export const DIAL_INNER = 0.62;

const angleOf = (dx: number, dy: number) => {
  const a = Math.atan2(dx, -dy);
  return a < 0 ? a + 2 * Math.PI : a;
};

/** Dokunulan noktadan değer: saatte 0–23, dakikada 0–59 (`step` dakikaya yuvarlar) */
export function dialPick(dx: number, dy: number, radius: number, mode: DialMode, step = 1): number {
  const a = angleOf(dx, dy);
  if (mode === 'minute') {
    const m = Math.round((a / (2 * Math.PI)) * (60 / step)) * step;
    return m % 60;
  }
  const idx = Math.round((a / (2 * Math.PI)) * 12) % 12;
  const inner = Math.hypot(dx, dy) < radius * DIAL_INNER;
  if (inner) return idx === 0 ? 0 : idx + 12;
  return idx === 0 ? 12 : idx;
}

/** Değerin kadrandaki yeri (merkeze göre); saatte iç halkadakiler `inner` */
export function dialPos(value: number, mode: DialMode, radius: number): { x: number; y: number; inner: boolean } {
  const inner = mode === 'hour' && (value === 0 || value > 12);
  const r = inner ? radius * (DIAL_INNER - 0.1) : radius * 0.84;
  const frac = mode === 'minute' ? value / 60 : (value % 12) / 12;
  const a = frac * 2 * Math.PI;
  return { x: r * Math.sin(a), y: -r * Math.cos(a), inner };
}

/** Kadranda yazan rakamlar: saatte dış ve iç halka, dakikada 5'er */
export function dialLabels(mode: DialMode): { value: number; label: string }[] {
  if (mode === 'minute') return Array.from({ length: 12 }, (_, i) => ({ value: i * 5, label: String(i * 5).padStart(2, '0') }));
  const outer = Array.from({ length: 12 }, (_, i) => ({ value: i === 0 ? 12 : i, label: String(i === 0 ? 12 : i) }));
  const inner = Array.from({ length: 12 }, (_, i) => ({ value: i === 0 ? 0 : i + 12, label: String(i === 0 ? 0 : i + 12).padStart(2, '0') }));
  return [...outer, ...inner];
}

/** "8:5", "08.05", "805" → "08:05"; geçersizse null */
export function normalizeClock(v: string | null | undefined): string | null {
  const t = (v ?? '').trim();
  let m = /^(\d{1,2})[:.](\d{1,2})$/.exec(t);
  if (!m && /^\d{3,4}$/.test(t)) m = [t, t.slice(0, t.length - 2), t.slice(-2)] as unknown as RegExpExecArray;
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** Okulun zil düzenlerinden ders başı saatleri (kadranın üstündeki kısayollar) */
export function bellStarts(schedules: readonly { periods: readonly { start: string }[] }[] | null | undefined, max = 10): string[] {
  const all = new Set<string>();
  for (const s of schedules ?? []) for (const p of s.periods) if (/^\d{2}:\d{2}$/.test(p.start)) all.add(p.start);
  return [...all].sort().slice(0, max);
}
