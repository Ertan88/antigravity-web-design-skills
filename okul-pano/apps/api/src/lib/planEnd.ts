import { academicYearOf, planEndFor, zonedParts } from '@okulpano/shared';
import { and, eq, isNull, ne } from 'drizzle-orm';
import type { AppDeps } from '../context.ts';
import { academicCalendars, schools } from '../db/schema.ts';

/*
 * Ücretli paketin bitişi: ders yılının son gününden sonraki ilk pazartesi (platformun çalışma takvimi). Okulda yalnızca
 * paketin geçerli olduğu eğitim yılı saklanır; tarih takvimden hesaplanır. Takvim sonradan açıklanırsa ya da değişirse
 * saatlik iş tarihi düzeltir. Takvimi olmayan yılda bitiş boştur: paket sürer.
 */
type DB = AppDeps['db'];

const lessonsEndOf = async (db: DB, year: number) => (await db.select({ data: academicCalendars.data }).from(academicCalendars).where(eq(academicCalendars.startYear, year)))[0]?.data.lessonsEnd ?? null;

/** Bugün alınan paketin eğitim yılı: süren ders yılı; dersler bittiyse gelecek yıl */
export async function currentPlanYear(db: DB, now = Date.now()): Promise<number> {
  const today = zonedParts(new Date(now), 'Europe/Istanbul').isoDate;
  const year = academicYearOf(today);
  return today > ((await lessonsEndOf(db, year)) ?? `${year + 1}-06-30`) ? year + 1 : year;
}

export async function planDates(db: DB, planYear: number) {
  const last = await lessonsEndOf(db, planYear);
  return { planYear, planEndsAt: last ? planEndFor(last) : null };
}

/** Yılı olmayan ücretli okula yılını yazar, takvimi değişen yılların bitişini düzeltir. Bitmiş paketin tarihine dokunmaz. */
export async function runPlanEnds({ db }: AppDeps, now = Date.now()): Promise<number> {
  await db.update(schools).set({ planYear: await currentPlanYear(db, now) }).where(and(ne(schools.plan, 'trial'), isNull(schools.planYear)));
  const rows = await db.select({ id: schools.id, year: schools.planYear, end: schools.planEndsAt }).from(schools).where(ne(schools.plan, 'trial'));
  let changed = 0;
  for (const s of rows) {
    if (s.year == null || (s.end && s.end.getTime() <= now)) continue;
    const { planEndsAt } = await planDates(db, s.year);
    if (planEndsAt?.getTime() === s.end?.getTime()) continue;
    await db.update(schools).set({ planEndsAt }).where(and(eq(schools.id, s.id), eq(schools.planYear, s.year)));
    changed++;
  }
  return changed;
}
