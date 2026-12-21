import { zonedParts } from '@okulpano/shared';
import { and, eq, gte, lte } from 'drizzle-orm';
import type { AppDeps } from '../context.ts';
import { duties, dutySubstitutions } from '../db/schema.ts';
import { addDays, dutyMonthSql, effectiveHolidays, weekdayOf } from './dayinfo.ts';
import { sendDataToUsers, tell, usersForTeacher } from './push.ts';

/*
 * Nöbet ve izin: izin geçerli olunca öğretmenin izinli günlerdeki okul nöbetleri o gün için düşer (panoda yer adı
 * yazar, altı boş kalır; öğretmenin kendi listesinde görünmez). Öğretmene bilgi gider ve telefonundaki o günlerin
 * nöbet hatırlatmaları sessiz iletiyle silinir (uygulama kapalı olsa da; telefon kapalıysa açılınca).
 */

/** En çok bu kadar gün ileriye bakılır (uzun raporlarda bildirim kısa kalsın) */
const HORIZON_DAYS = 62;

const trDay = (iso: string) =>
  new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', weekday: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));

/** İzin günlerinde (bugün ve sonrası) öğretmenin düşen nöbetleri: tatiller ve yerine atanmış olanlar hariç */
export async function droppedDuties(deps: AppDeps, schoolId: string, timezone: string, leave: { teacherId: string; startDate: string; endDate: string }) {
  const today = zonedParts(new Date(), timezone).isoDate;
  const from = leave.startDate > today ? leave.startDate : today;
  const limit = addDays(today, HORIZON_DAYS);
  const to = leave.endDate < limit ? leave.endDate : limit;
  if (from > to) return [];
  const months = [...new Set([from.slice(0, 7), to.slice(0, 7)])];
  const rows = (
    await Promise.all(
      months.map(async (m) =>
        (
          await deps.db
            .select({ id: duties.id, weekday: duties.weekday, area: duties.area })
            .from(duties)
            .where(and(eq(duties.schoolId, schoolId), eq(duties.teacherId, leave.teacherId), eq(duties.month, dutyMonthSql(schoolId, m))))
        ).map((r) => ({ ...r, month: m })),
      ),
    )
  ).flat();
  if (!rows.length) return [];
  const [holidays, subs] = await Promise.all([
    effectiveHolidays(deps.db, schoolId, from, to),
    deps.db.select({ date: dutySubstitutions.date, dutyId: dutySubstitutions.dutyId }).from(dutySubstitutions).where(and(eq(dutySubstitutions.schoolId, schoolId), gte(dutySubstitutions.date, from), lte(dutySubstitutions.date, to))),
  ]);
  const off = new Set(holidays.map((h) => h.date));
  const covered = new Set(subs.map((s) => `${s.date}|${s.dutyId}`));
  const out: { date: string; area: string }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (off.has(d)) continue;
    const wd = weekdayOf(d);
    for (const r of rows) if (r.month === d.slice(0, 7) && r.weekday === wd && !covered.has(`${d}|${r.id}`)) out.push({ date: d, area: r.area });
  }
  return out;
}

/** "22 Aralık Salı · 1. Kat" biçiminde kısa liste (en çok üç nöbet, kalanı sayıyla) */
export function droppedText(list: readonly { date: string; area: string }[]) {
  const shown = list.slice(0, 3).map((x) => `${trDay(x.date)} · ${x.area}`);
  const more = list.length - shown.length;
  return more > 0 ? `${shown.join(', ')} ve ${more} nöbet daha` : shown.join(', ');
}

/**
 * Geçerli izin: öğretmenin hesaplarına "nöbetleriniz düştü" bilgisi ve hatırlatmaları silen sessiz ileti.
 * `skip`: bilgiyi başka bildirimin içinde alan (ör. onay bildirimi) ya da işlemi kendisi yapan kullanıcılar.
 */
export async function notifyDutiesDropped(
  deps: AppDeps,
  schoolId: string,
  timezone: string,
  leave: { teacherId: string; startDate: string; endDate: string },
  skip: readonly string[] = [],
) {
  const list = await droppedDuties(deps, schoolId, timezone, leave);
  if (!list.length) return list;
  const users = await usersForTeacher(deps, schoolId, leave.teacherId);
  // Hatırlatmalar hesap hesap kurulur: ileti her hesaba kendi kimliğiyle gider (aynı telefondaki başka hesap etkilenmez)
  const dates = [...new Set(list.map((x) => x.date))].join(',');
  for (const u of users) sendDataToUsers(deps, [u], { type: 'school-holiday', dates, userId: u });
  const to = users.filter((u) => !skip.includes(u));
  if (to.length)
    await tell(deps, schoolId, to, {
      kind: 'duty-dropped',
      title: list.length === 1 ? 'Nöbetiniz düştü' : 'Nöbetleriniz düştü',
      body: `İzniniz nedeniyle ${list.length === 1 ? 'şu nöbetiniz' : `${list.length} nöbetiniz`} düştü: ${droppedText(list)}.`,
      to: '/',
      url: '/nobet',
    });
  return list;
}
