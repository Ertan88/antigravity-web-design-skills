import { WEEKDAY_NAMES } from '@okulpano/shared';
import { atClock } from '@okulpano/shared/time';
import { lunchIndex, type Period, type Shift } from '@okulpano/shared/bell';
import { useEffect, useState } from 'react';
import { examReminderText, examRoles } from '@okulpano/shared/examCore';
import { useExamSchedule, useInternshipAccess, useMeToday, useMyDuties, useSchoolQuery } from './data.ts';
import type { SheetData } from './intern.tsx';
import { ackExamReminders, scheduleReminders } from './push.ts';
import type { MeToday, MyDuties } from './data.ts';
import { dayBellPeriods, lessonsOn } from './day.ts';
import { onStorageUserChange, userStorage } from './storage.ts';
import { DutyAlarm, type DutyAlarmItem } from '../modules/duty-alarm/index.ts';
import { setAlarmGroup } from './alarms.ts';

/*
 * Nöbet hatırlatmaları: telefonun kendisinde kurulan bildirimler (sunucu ve internet gerekmez). Ayarlar telefonda
 * saklanır; nöbet ya da ders programı değişince ve uygulama her açıldığında yeniden kurulur.
 * Değişiklik bildirimleri (yerinize görevlendirme, yeni görev) sunucudan gelir, burada ayarlanmaz.
 */

export interface ReminderSettings {
  /** Nöbetten önceki akşam */
  evening: { on: boolean; time: string };
  /** Nöbet sabahı: ilk dersten kaç dakika önce ya da kişinin seçtiği saat (`at`) */
  morning: { on: boolean; before: 30 | 15; at: string | null; alarm: boolean };
  /** Nöbet günü her teneffüs başında */
  breaks: { on: boolean };
  /** Taşımalı görev: öğle arası ve servis (son ders) saatinden 10 dk önce */
  transport: { on: boolean };
  /** Gün sonu nöbet defteri: son zilden 2 dk sonra ya da kişinin seçtiği saat (`time`) */
  logbook: { on: boolean; time: string | null };
  /** Mesleki eğitim: öğrencilerin işletmede olduğu günler devam çizelgesini kontrol hatırlatması (koordinatör) */
  internship: { on: boolean; time: string };
}

export const DEFAULT_REMINDERS: ReminderSettings = {
  evening: { on: true, time: '20:00' },
  morning: { on: true, before: 15, at: null, alarm: false },
  breaks: { on: false },
  transport: { on: true },
  logbook: { on: true, time: null },
  internship: { on: true, time: '15:00' },
};

const KEY = 'okulpano.dutyReminders';
const listeners = new Set<(s: ReminderSettings) => void>();

export async function loadReminders(): Promise<ReminderSettings> {
  try {
    const raw = await userStorage.get(KEY);
    if (!raw) return DEFAULT_REMINDERS;
    const saved = JSON.parse(raw) as Partial<ReminderSettings>;
    return {
      evening: { ...DEFAULT_REMINDERS.evening, ...saved.evening },
      // Eski "Ders başında" (0 dk) seçeneği kalktı: 15 dk önceye çekilir
      morning: { ...DEFAULT_REMINDERS.morning, ...saved.morning, ...(saved.morning?.before === (0 as number) ? { before: 15 as const } : {}) },
      breaks: { ...DEFAULT_REMINDERS.breaks, ...saved.breaks },
      transport: { ...DEFAULT_REMINDERS.transport, ...saved.transport },
      logbook: { ...DEFAULT_REMINDERS.logbook, ...saved.logbook },
      internship: { ...DEFAULT_REMINDERS.internship, ...saved.internship },
    };
  } catch {
    return DEFAULT_REMINDERS;
  }
}

export async function saveReminders(s: ReminderSettings) {
  await userStorage.set(KEY, JSON.stringify(s));
  listeners.forEach((l) => l(s));
}

/** Ayarlar (değişince bütün ekranlar ve zamanlayıcı güncellenir) */
export function useReminderSettings(): [ReminderSettings | null, (s: ReminderSettings) => void] {
  const [s, setS] = useState<ReminderSettings | null>(null);
  useEffect(() => {
    void loadReminders().then(setS);
    listeners.add(setS);
    // Hesap değişince o hesabın ayarları okunur
    const off = onStorageUserChange(() => {
      setS(null);
      void loadReminders().then(setS);
    });
    return () => {
      listeners.delete(setS);
      off();
    };
  }, []);
  return [s, (next) => void saveReminders(next)];
}

/** Menü satırında açık olanların kısa özeti */
export function reminderSummary(s: ReminderSettings | null): string {
  if (!s) return 'Telefonunuza bildirim olarak gelir';
  const on = [s.evening.on && 'akşamdan', s.morning.on && 'sabah', s.breaks.on && 'teneffüslerde', s.transport.on && 'taşımalı', s.logbook.on && 'gün sonu', s.internship.on && 'işletme günü'].filter(Boolean);
  return on.length ? `Açık · ${on.join(', ')}` : 'Kapalı';
}

export interface Reminder {
  at: Date;
  title: string;
  body: string;
  url: string;
  /** Hatırlatmanın ait olduğu nöbet günü (akşamdan hatırlatma bir önceki gün çalar): tatil ilan edilince bu güne göre silinir */
  day?: string;
  /** Nöbet sabahı tam ekran alarm olarak çalacaksa (yalnızca Android) */
  alarm?: { headline: string; place: string; note: string; until: Date };
}

const addMin = (hm: string, n: number) => {
  const t = Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5)) + n;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};
/** Telefonun saatiyle (okul saat dilimi telefonla aynı varsayılır) */
const at = (date: string, hm: string) => new Date(`${date}T${hm}:00`);
const prevDate = (iso: string) => new Date(Date.parse(`${iso}T12:00:00Z`) - 86400_000).toISOString().slice(0, 10);
const DAY_NAMES = WEEKDAY_NAMES;

/**
 * İkili öğretimde öğretmenin o günkü vardiyası: o günkü derslerinden (görev dersleri dahil); o gün dersi yoksa haftalık
 * programında çoğunlukta olan vardiya; hiç dersi yoksa sabahçı. İki vardiyada da dersi olan gün ikisi birden alınır.
 */
export function dutyShifts(me: MeToday, date: string, weekday: number): Shift[] {
  if (!me.dualShift) return ['morning'];
  const of = (l: { shift?: Shift | null }): Shift => (l.shift === 'afternoon' ? 'afternoon' : 'morning');
  const today = lessonsOn(me, date, weekday);
  if (today.length) return (['morning', 'afternoon'] as const).filter((sh) => today.some((l) => of(l) === sh));
  const afternoon = me.lessons.filter((l) => of(l) === 'afternoon').length;
  return afternoon > me.lessons.length - afternoon ? ['afternoon'] : ['morning'];
}

/** O günün zil saatleri, öğretmenin vardiyasına göre (arifede yarım gün saatinden sonrası düşer) */
function periodsOf(me: MeToday, date: string, weekday: number): Period[] {
  let periods = dutyShifts(me, date, weekday)
    .flatMap((sh) => dayBellPeriods(me, weekday, sh, date))
    .sort((a, b) => a.start.localeCompare(b.start));
  if (me.halfDays?.some((h) => h.date === date) && me.halfDayEnd) periods = periods.filter((p) => p.start < me.halfDayEnd!);
  return periods;
}

/**
 * Önümüzdeki günlerin hatırlatmaları (saf hesap). Telefonlar en çok 64 bekleyen bildirim tuttuğu için en yakın 60'ı alınır.
 */
export function buildReminders(me: MeToday, duties: MyDuties, s: ReminderSettings, now = new Date()): Reminder[] {
  const out: Reminder[] = [];
  // Ay sonunda me/duties yalnızca bu ayı verir; önümüzdeki 8 günün nöbetleri me/today'den eklenir
  const seen = new Set(duties.days.map((d) => d.date));
  const days = [...duties.days, ...me.week.filter((w) => !seen.has(w.date)).map((w) => ({ ...w, transport: null }))];
  for (const d of days) {
    if (d.holiday) continue;
    const mine = d.duties.filter((x) => !x.coveredBy);
    const transport = d.transport;
    if (!mine.length && !transport) continue;
    const periods = periodsOf(me, d.date, d.weekday);
    if (!periods.length) continue;
    const first = periods[0]!;
    const last = periods[periods.length - 1]!;
    const area = mine.map((x) => x.area).join(', ');
    const partners = [...new Set(mine.flatMap((x) => x.partners))];
    const withWho = partners.length ? ` · birlikte: ${partners.join(', ')}` : '';
    const what = mine.length ? area : 'Taşımalı görev';

    if (s.evening.on)
      out.push({ at: at(prevDate(d.date), s.evening.time), title: 'Yarın nöbetçisiniz', body: `${DAY_NAMES[d.weekday]} · ${what}${withWho}`, url: '/nobet', day: d.date });
    if (s.morning.on && mine.length)
      out.push({
        at: at(d.date, s.morning.at ?? addMin(first.start, -s.morning.before)),
        title: `Bugün nöbetçisiniz · ${area}`,
        body: `İlk ders ${first.start}${partners.length ? `. Birlikte: ${partners.join(', ')}` : ''}`,
        url: '/nobet', day: d.date,
        ...(s.morning.alarm
          ? { alarm: { headline: 'Bugün nöbetçisiniz', place: area, note: `İlk ders ${first.start.replace(':', '.')}${partners.length ? ` · Birlikte: ${partners.join(', ')}` : ''}`, until: at(d.date, s.morning.at && s.morning.at >= first.start ? addMin(s.morning.at, 15) : first.start) } }
          : {}),
      });
    if (s.breaks.on && mine.length)
      periods.slice(0, -1).forEach((p, i) => {
        const next = periods[i + 1]!;
        out.push({ at: at(d.date, p.end), title: `Teneffüs · nöbet yeriniz ${area}`, body: `${atClock(next.start)} ${next.no}. ders başlar`, url: '/nobet', day: d.date });
      });
    if (s.transport.on && transport) {
      // Öğle arası: günün en uzun arası (panodaki hesapla aynı)
      const lunchAt = lunchIndex(periods, me.lunchThresholdMin);
      if (lunchAt > 0) out.push({ at: at(d.date, addMin(periods[lunchAt - 1]!.end, -10)), title: 'Öğle nöbeti 10 dk sonra', body: 'Taşımalı öğrencilerin öğle yemeği', url: '/nobet', day: d.date });
      out.push({ at: at(d.date, addMin(last.end, -10)), title: 'Servis nöbeti 10 dk sonra', body: `Son ders ${atClock(last.end)} biter · taşımalı öğrencilerin uğurlanması`, url: '/nobet', day: d.date });
    }
    if (s.logbook.on && mine.length) out.push({ at: at(d.date, s.logbook.time ?? addMin(last.end, 2)), title: 'Nöbet defteri', body: 'Nöbet defterini imzalamayı unutmayın', url: '/nobet', day: d.date });
  }
  return out
    .filter((r) => r.at.getTime() > now.getTime() && r.at.getTime() < now.getTime() + 21 * 86400_000)
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(0, 60);
}

/** Öğretmen kaydı olan herkes için: nöbet, program ya da ayar değişince telefondaki hatırlatmalar yeniden kurulur */
export function useDutyReminders(enabled: boolean) {
  const me = useMeToday();
  const duties = useMyDuties();
  const [settings] = useReminderSettings();
  useEffect(() => {
    if (!enabled || !me.data?.teacher || !duties.data || !settings) return;
    const all = buildReminders(me.data, duties.data, settings);
    // Alarm seçiliyse ve telefon destekliyorsa nöbet sabahı tam ekran alarm olarak kurulur (bildirim olarak ayrıca gelmez)
    const alarms: DutyAlarmItem[] = DutyAlarm
      ? all.flatMap((r) => (r.alarm ? [{ id: `nobet-${r.day ?? ''}-${r.at.getTime()}`, at: r.at.getTime(), headline: r.alarm.headline, place: r.alarm.place, note: r.alarm.note, until: r.alarm.until.getTime() }] : []))
      : [];
    void setAlarmGroup('nobet', alarms.map((x) => ({ ...x, footer: 'Okul Yayın · Nöbet sabahı' })));
    void scheduleReminders(DutyAlarm ? all.filter((r) => !r.alarm) : all).catch(() => undefined);
  }, [enabled, me.data, duties.data, settings]);
}

/**
 * Sınav hatırlatmaları: öğretmenin gözetmen ya da dersin öğretmeni olduğu sınavlar için, sınavdan önceki
 * teneffüsün başında (1. derste ilk zilden 15 dk önce). Zaman sunucuda o sınıfın zilinden hesaplanır;
 * takvim ya da zil değişince uygulama açıldığında yeniden kurulur.
 */
export function useExamReminders(enabled: boolean) {
  const me = useMeToday();
  const exams = useExamSchedule();
  useEffect(() => {
    const teacherId = me.data?.teacher?.id;
    if (!enabled || !teacherId || !exams.data) return;
    const now = Date.now();
    const items = exams.data.exams
      .flatMap((e) => {
        const roles = examRoles(e, teacherId);
        if (!e.notifyAt || (!roles.proctor && !roles.subject)) return [];
        const at = new Date(e.notifyAt);
        if (at.getTime() <= now || at.getTime() > now + 21 * 86400_000) return [];
        return [{ at, examId: e.id, notifyAt: e.notifyAt, ...examReminderText(e, roles), url: `/sinav-takvimi?gun=${e.date}` }];
      })
      .sort((a, b) => a.at.getTime() - b.at.getTime())
      .slice(0, 30);
    // Kurulan hatırlatmalar sunucuya bildirilir: sunucu yalnızca kurmamış telefonlara gönderir
    void scheduleReminders(items, 'exam')
      .then((ok) => (ok ? ackExamReminders(items.map((i) => ({ examId: i.examId, notifyAt: i.notifyAt }))) : undefined))
      .catch(() => undefined);
  }, [enabled, me.data, exams.data]);
}

/**
 * İşletme günü hatırlatması (koordinatör öğretmen): kendi işletmelerindeki öğrencilerden birinin işletmede olduğu
 * günler (okul günü, tatil ve hafta sonu değil; ders programından) seçilen saatte "devam çizelgesini kontrol edin".
 * Günler bu ayın ve gelecek ayın çizelgesinden çıkarılır; önümüzdeki 21 gün kurulur.
 */
export function internshipReminderDays(sheets: readonly { today: string; days: readonly { date: string }[]; students: readonly { mine?: boolean; editable: boolean; cells: readonly (readonly string[])[] }[] }[]): string[] {
  const out = new Set<string>();
  for (const sh of sheets)
    sh.days.forEach((d, i) => {
      if (d.date < sh.today) return;
      // Gelecek işletme günü boş (''), bugünkü işaretsiz gün '?'; işaretlenmiş gün de işletme günüdür
      if (sh.students.some((st) => (st.mine ?? st.editable) && st.cells[i]?.some((c) => c === '' || c === '?' || c === 'X'))) out.add(d.date);
    });
  return [...out].sort().slice(0, 21);
}

export function useInternshipReminders(enabled: boolean, coordinator: boolean, sheets: Parameters<typeof internshipReminderDays>[0] | null) {
  const [s] = useReminderSettings();
  const key = sheets ? internshipReminderDays(sheets).join(',') : null;
  useEffect(() => {
    if (!s || key === null) return;
    const on = enabled && coordinator && s.internship.on;
    const items = on && key
      ? key.split(',').map((date) => ({ at: at(date, s.internship.time), title: 'İşletme günü', body: 'Öğrencilerinizin devamını kontrol edip çizelgeyi işaretleyin.', url: '/isletme-devam', day: date }))
      : [];
    void scheduleReminders(items, 'internship').catch(() => undefined);
  }, [s, key, enabled, coordinator]);
}

/** Koordinatör öğretmenin telefonunda işletme günü hatırlatmalarını kurar (bu ay ve gelecek ay) */
export function useInternshipReminderSync(enabled: boolean) {
  const access = useInternshipAccess();
  const coordinator = Boolean(enabled && access.data?.enabled && access.data.coordinator);
  const now = new Date();
  const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const thisMonth = useSchoolQuery<SheetData>(`internship/sheet?month=${ym(now)}`, { enabled: coordinator });
  const nextMonth = useSchoolQuery<SheetData>(`internship/sheet?month=${ym(new Date(now.getFullYear(), now.getMonth() + 1, 1))}`, { enabled: coordinator });
  const sheets = !access.data ? null : !coordinator ? [] : thisMonth.data && nextMonth.data ? [thisMonth.data, nextMonth.data] : null;
  useInternshipReminders(enabled, coordinator, sheets);
}
