import { classBell, dayBells, isoWeekday, type SchoolCalendar } from './schoolDay.ts';

/*
 * Telefonun ana ekranındaki "Bugünkü derslerim" widget'ının verisi. Hem uygulama (açıkken hemen) hem sunucu (widget
 * kendisi yenilerken) aynı hesabı kullanır; zil seçimi panoyla aynıdır. Kişi adı yoktur: görev dersinde izinli
 * öğretmenin adı yazılmaz (ekranı başkası görebilir).
 */

export interface WidgetLesson {
  /** İlk ve son ders numarası (art arda aynı ders tek blok: "2–3. ders") */
  no: number;
  noEnd: number;
  start: string;
  end: string;
  title: string;
  /** İzinli öğretmen yerine girilen ders */
  cover: boolean;
}

export interface WidgetDay {
  date: string;
  holiday: boolean;
  lessons: WidgetLesson[];
  /** Nöbet yeri (başkası tutuyorsa yazılmaz) */
  duty: string | null;
}

type Shift = 'morning' | 'afternoon';

/** Hesap için gereken alanlar (uygulamanın ve sunucunun "me/today" yanıtı) */
export interface WidgetSource {
  today: string;
  dualShift?: boolean;
  lessons: readonly { weekday: number; periodNo: number; className: string; classId?: string | null; shift?: Shift | null; subject: string }[];
  covers?: readonly { date: string; periodNo: number; classId: string; className: string; shift: Shift | null; subject: string }[];
  week: readonly { date: string; weekday: number; holiday: string | null; duties: readonly { area: string; coveredBy: string | null }[] }[];
}

/** Art arda gelen aynı ders (aynı sınıf, aynı ders, ikisi de görev ya da değil) tek blok olur */
export function mergeWidgetLessons(rows: readonly WidgetLesson[]): WidgetLesson[] {
  const out: WidgetLesson[] = [];
  for (const r of [...rows].sort((a, b) => a.start.localeCompare(b.start) || a.no - b.no)) {
    const last = out[out.length - 1];
    if (last && last.title === r.title && last.cover === r.cover && r.no === last.noEnd + 1) {
      last.noEnd = r.no;
      if (r.end > last.end) last.end = r.end;
    } else out.push({ ...r });
  }
  return out;
}

/** Önümüzdeki günlerin dersleri ve nöbet yeri; `label` sınıf adını kısaltır (ana programın öneki yazılmaz) */
export function widgetDays(data: WidgetSource, cal: SchoolCalendar, label: (className: string) => string): WidgetDay[] {
  const dual = Boolean(data.dualShift);
  return data.week
    .filter((w) => w.date >= data.today)
    .map((w) => {
      const bells = dayBells(w.date, cal);
      const holiday = Boolean(w.holiday || cal.holidays.some((h) => h.date === w.date));
      const weekday = w.weekday || isoWeekday(w.date);
      const rows = holiday
        ? []
        : [
            ...data.lessons.filter((l) => l.weekday === weekday).map((l) => ({ ...l, cover: false })),
            ...(data.covers ?? []).filter((c) => c.date === w.date).map((c) => ({ ...c, cover: true })),
          ].flatMap((l) => {
            const p = classBell(bells, l.classId, dual && l.shift === 'afternoon' ? 'afternoon' : 'morning')?.periods.find((x) => x.no === l.periodNo);
            return p ? [{ no: l.periodNo, noEnd: l.periodNo, start: p.start, end: p.end, title: `${label(l.className)} · ${l.subject}`, cover: l.cover }] : [];
          });
      const areas = [...new Set(w.duties.filter((d) => !d.coveredBy).map((d) => d.area))];
      return { date: w.date, holiday, lessons: mergeWidgetLessons(rows), duty: !holiday && areas.length ? areas.join(', ') : null };
    });
}
