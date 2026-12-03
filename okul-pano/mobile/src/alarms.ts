import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { DutyAlarm, type DutyAlarmItem } from '../modules/duty-alarm/index.ts';
import { useUpcomingHolidays } from './data.ts';
import { cancelUserReminders, scheduleReminders } from './push.ts';
import { currentStorageUser, forgetUserData, hasStorageUser, onStorageUserChange, storage, userStorage } from './storage.ts';

/*
 * Alarmlarım: kişinin kendi kurduğu alarmlar (saat, ad, tekrar). "Okul günleri" hafta sonu, tatil ve ara tatilde
 * çalmaz (okulun takviminden). Android'de tam ekran alarm olarak, iPhone'da bildirim olarak kurulur. Alarmlar ve
 * ayarları yalnızca bu telefonda saklanır.
 */

export type AlarmRepeat = 'once' | 'weekdays' | 'school' | 'daily' | 'days';

export interface MyAlarm {
  id: string;
  /** "HH:MM" */
  time: string;
  label: string;
  repeat: AlarmRepeat;
  /** "Günleri seç": ISO hafta günleri (1 Pazartesi … 7 Pazar) */
  days: number[];
  /** "Tek sefer": gün (YYYY-MM-DD) */
  date: string | null;
  on: boolean;
}

export const REPEAT_LABELS: Record<AlarmRepeat, string> = {
  once: 'Tek sefer',
  weekdays: 'Hafta içi',
  school: 'Okul günleri',
  daily: 'Her gün',
  days: 'Günleri seç',
};
export const DAY_SHORT = ['', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

const KEY = 'okulpano.myAlarms';
const GROUPS_KEY = 'okulpano.alarmGroups';
const listeners = new Set<(a: MyAlarm[]) => void>();

/** Etkin hesabın alarmları; hesap belli değilse null (o arada telefondaki alarmlar silinmesin) */
export async function loadAlarms(): Promise<MyAlarm[] | null> {
  if (!hasStorageUser()) return null;
  try {
    const raw = await userStorage.get(KEY);
    return raw ? (JSON.parse(raw) as MyAlarm[]) : [];
  } catch {
    return [];
  }
}

export async function saveAlarms(list: MyAlarm[]) {
  await userStorage.set(KEY, JSON.stringify(list));
  listeners.forEach((l) => l(list));
}

export function useMyAlarms(): [MyAlarm[] | null, (list: MyAlarm[]) => void] {
  const [list, setList] = useState<MyAlarm[] | null>(null);
  useEffect(() => {
    void loadAlarms().then(setList);
    listeners.add(setList);
    // Hesap değişince o hesabın alarmları okunur
    const off = onStorageUserChange(() => {
      setList(null);
      void loadAlarms().then(setList);
    });
    return () => {
      listeners.delete(setList);
      off();
    };
  }, []);
  return [list, (next) => void saveAlarms(next)];
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Telefonun saatiyle gün (YYYY-MM-DD) */
export const localIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const isoWeekday = (d: Date) => ((d.getDay() + 6) % 7) + 1;

/** "Tek sefer" alarmın geçmişte kalıp kalmadığı */
export function isPast(a: MyAlarm, now = new Date()): boolean {
  return a.repeat === 'once' && (!a.date || new Date(`${a.date}T${a.time}:00`).getTime() <= now.getTime());
}

/** Önümüzdeki günlerde çalacağı anlar (telefonun saatiyle); okul günleri tatilleri atlar */
export function occurrences(a: MyAlarm, holidays: Set<string>, now = new Date(), days = 14): Date[] {
  if (!a.on) return [];
  const out: Date[] = [];
  for (let i = 0; i <= days; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const iso = localIso(d);
    const wd = isoWeekday(d);
    const ok =
      a.repeat === 'once'
        ? a.date === iso
        : a.repeat === 'daily'
          ? true
          : a.repeat === 'weekdays'
            ? wd <= 5
            : a.repeat === 'school'
              ? wd <= 5 && !holidays.has(iso)
              : a.days.includes(wd);
    if (!ok) continue;
    const at = new Date(`${iso}T${a.time}:00`);
    if (at.getTime() > now.getTime()) out.push(at);
  }
  return out;
}

/** Listede görünen tekrar yazısı */
export function repeatText(a: MyAlarm): string {
  if (a.repeat === 'once') {
    if (!a.date) return 'Tek sefer';
    const d = new Date(`${a.date}T12:00:00`);
    return `Yalnızca ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  }
  if (a.repeat === 'days') return a.days.length ? [...a.days].sort().map((d) => DAY_SHORT[d]).join(', ') : 'Gün seçilmedi';
  return REPEAT_LABELS[a.repeat];
}

/** Tek sefer alarmın varsayılan günü: saat bugün geçmediyse bugün, geçtiyse yarın */
export function nextDateFor(time: string, now = new Date()): string {
  const today = localIso(now);
  if (new Date(`${today}T${time}:00`).getTime() > now.getTime()) return today;
  return localIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
}

async function readGroups(): Promise<Record<string, DutyAlarmItem[]>> {
  try {
    return JSON.parse((await storage.get(GROUPS_KEY)) ?? '{}') as Record<string, DutyAlarmItem[]>;
  } catch {
    return {};
  }
}

/**
 * Tam ekran alarm modülüne gruplar birlikte verilir (nöbet sabahı ve kişinin alarmları birbirini silmez). Gruplar
 * hesap hesap ve telefonda saklanır: başka hesaba geçince önceki hesabın alarmları çalmaya devam eder (bildirimleri
 * gibi) ama yeni hesabın listesinde görünmez; biri internetsiz kurulamasa bile diğerinin kurulumu onu silmez.
 */
export async function setAlarmGroup(group: 'nobet' | 'ozel', items: DutyAlarmItem[]) {
  const user = currentStorageUser();
  if (!DutyAlarm || !user) return;
  const groups = await readGroups();
  // Eski sürümün hesapsız grupları: yerlerine hesabın grubu kurulur
  delete groups.nobet;
  delete groups.ozel;
  groups[`${group}:${user}`] = items;
  await storage.set(GROUPS_KEY, JSON.stringify(groups));
  try {
    DutyAlarm.schedule(Object.values(groups).flat());
  } catch {
    /* eski uygulama sürümü */
  }
}

/** Hesaptan çıkılınca ya da hesap telefondan kaldırılınca: o hesabın alarmları, hatırlatmaları ve kayıtları silinir */
export async function forgetUserAlarms(userId: string) {
  if (DutyAlarm) {
    const groups = await readGroups();
    delete groups[`nobet:${userId}`];
    delete groups[`ozel:${userId}`];
    await storage.set(GROUPS_KEY, JSON.stringify(groups)).catch(() => undefined);
    try {
      DutyAlarm.schedule(Object.values(groups).flat());
    } catch {
      /* eski uygulama sürümü */
    }
  }
  await cancelUserReminders(userId).catch(() => undefined);
  await forgetUserData(userId).catch(() => undefined);
}

/**
 * Tam ekran alarm izinleri: Android 12+ "Alarmlar ve hatırlatıcılar" (saatinde çalsın), 14+ "Tam ekran bildirimler"
 * (ekran kapalıyken alarm ekranı açılsın). İzin yoksa alarm çalar ama ekran açılmaz. Ayarlardan dönünce yeniden bakılır.
 */
export function useAlarmPermission() {
  const read = () => {
    try {
      return DutyAlarm ? { exact: DutyAlarm.canExact(), full: DutyAlarm.canFullScreen() } : null;
    } catch {
      return null;
    }
  };
  const [perm, setPerm] = useState(read);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => st === 'active' && setPerm(read()));
    return () => sub.remove();
  }, []);
  const missing = Boolean(perm && (!perm.exact || !perm.full));
  /** Eksik olan ilk iznin ayar sayfasını açar */
  const fix = () => {
    if (!DutyAlarm || !perm) return;
    if (!perm.exact) DutyAlarm.openExactSettings();
    else if (!perm.full) DutyAlarm.openFullScreenSettings();
  };
  return { perm, missing, fix };
}

/** Uygulama açıkken alarmlar ve okul takvimi değişince kurulur (14 gün ilerisi) */
export function useMyAlarmSync() {
  const [list] = useMyAlarms();
  const holidays = useUpcomingHolidays();
  useEffect(() => {
    if (!list || Platform.OS === 'web') return;
    const off = new Set((holidays.data?.holidays ?? []).map((h) => h.date));
    const items = list
      .flatMap((a) => occurrences(a, off).map((at) => ({ a, at })))
      .sort((x, y) => x.at.getTime() - y.at.getTime())
      .slice(0, 40);
    if (DutyAlarm) {
      void setAlarmGroup(
        'ozel',
        items.map(({ a, at }) => ({ id: `ozel-${a.id}-${at.getTime()}`, at: at.getTime(), headline: a.label || 'Alarm', place: a.time.replace(':', '.'), note: repeatText(a), until: 0, footer: 'Okul Yayın · Alarm' })),
      );
    } else {
      void scheduleReminders(
        items.map(({ a, at }) => ({ at, title: a.label || 'Alarm', body: `${a.time.replace(':', '.')} · ${repeatText(a)}`, url: '/alarmlar' })),
        'alarm',
      ).catch(() => undefined);
    }
  }, [list, holidays.data]);
}
