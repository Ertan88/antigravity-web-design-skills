import { isHalfDayHoliday } from '@okulpano/shared';
import { and, eq, gte, lte } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { dutySupervisors } from '../db/schema.ts';
import { holidaysInRange, lessonTermsInRange } from '../routes/holidays.ts';
import { monthRange } from './months.ts';
import { rosterSpelling } from './rosterNames.ts';

/**
 * Okul ve servis nöbet çizelgelerinin ortak ay kuralları. Derslerin başladığı günden önceki ve bittiği günden sonraki
 * tarihler (seminer, yaz tatili) yazılmaz. Dönem içindeki tam gün tatiller tarihiyle yazılır, yanında tatil adı çıkar;
 * arife nöbet günüdür. Müdür yardımcıları yalnızca dolu çizelgede (withData) gelir.
 */
export async function sheetCalendar(db: DB, schoolId: string, month: string, withData: boolean) {
  const [from, to] = monthRange(month);
  const [terms, holidayList, sups, spell] = await Promise.all([
    lessonTermsInRange(db, schoolId, from, to),
    holidaysInRange(db, schoolId, from, to),
    withData
      ? db
          .select({ date: dutySupervisors.date, name: dutySupervisors.name })
          .from(dutySupervisors)
          .where(and(eq(dutySupervisors.schoolId, schoolId), gte(dutySupervisors.date, from), lte(dutySupervisors.date, to)))
      : Promise.resolve([]),
    rosterSpelling(db, schoolId),
  ]);
  return {
    isListed: (iso: string) => !terms || terms.some((t) => iso >= t.start && iso <= t.end),
    holidays: new Map(holidayList.filter((h) => !isHalfDayHoliday(h.name)).map((h) => [h.date, h.name])),
    supervisors: new Map(sups.map((x) => [x.date, spell(x.name)])),
  };
}
