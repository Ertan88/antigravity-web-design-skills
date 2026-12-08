import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { DutyAlarm, type DutyAlarmItem } from '../modules/duty-alarm/index.ts';
import { useUpcomingHolidays } from './data.ts';
import { cancelUserReminders, scheduleReminders } from './push.ts';
import { currentStorageUser, forgetUserData, hasStorageUser, onStorageUserChange, storage, userStorage } from './storage.ts';

/*
 * Alarmlarım: kişinin kendi kurduğu alarmlar ve alarm grupları. Gün seçilmezse alarm bir kez çalar (seçilen günde
 * ya da saatin en yakın geldiği gün). "Tatillerde çalmasın" seçilen tekrarlı alarm okulun takvimindeki tatil ve ara
 * tatillerde çalmaz. Gruptaki alarmların günü ve tatil ayarı grubundur. Android'de tam ekran alarm olarak, iPhone'da
 * bildirim olarak kurulur. Alarmlar ve gruplar yalnızca bu telefonda saklanır.
 */

export interface MyAlarm {
  id: string;
  /** "HH:MM" */
  time: string;
  label: string;
  /** ISO hafta günleri (1 Pazartesi … 7 Pazar); boşsa alarm bir kez çalar */
  days: number[];
  /** Bir kez çalan alarmın günü (YYYY-MM-DD) */
  date: string | null;
  /** Tekrarlı alarm okulun tatillerinde çalmaz */
  skipHolidays: boolean;
  groupId: string | null;
  on: boolean;
}

export interface AlarmGroup {
  id: string;
  name: string;
  /** Gruptaki bütün alarmların günleri; boşsa her alarm bir kez çalar */
  days: number[];
  /** Bir kez çalan grubun özel günü; yoksa her alarm kendi gününde çalar */
  date: string | null;
  skipHolidays: boolean;
}

export interface AlarmStore {
  alarms: MyAlarm[];
  groups: AlarmGroup[];
}

/** Alarmın geçerli günleri: gruptaysa grubun ayarı */
export type AlarmPlan = Pick<MyAlarm, 'days' | 'date' | 'skipHolidays'>;

export const DAY_SHORT = ['', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
export const DAY_LONG = ['', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

const KEY = 'okulpano.myAlarms';
const GROUPS_KEY = 'okulpano.alarmGroups';
const listeners = new Set<(a: AlarmStore) => void>();

/** Eski sürümün alarmı (tekrar seçenekleriyle): yeni biçime çevrilir */
type OldAlarm = { id: string; time: string; label: string; repeat: 'once' | 'weekdays' | 'school' | 'daily' | 'days'; days: number[]; date: string | null; on: boolean };
const WEEKDAYS = [1, 2, 3, 4, 5];
function migrate(o: OldAlarm): MyAlarm {
  const days = o.repeat === 'once' ? [] : o.repeat === 'daily' ? [1, 2, 3, 4, 5, 6, 7] : o.repeat === 'days' ? o.days : WEEKDAYS;
  return { id: o.id, time: o.time, label: o.label, days, date: o.repeat === 'once' ? o.date : null, skipHolidays: o.repeat === 'school', groupId: null, on: o.on };
}

/** Etkin hesabın alarmları; hesap belli değilse null (o arada telefondaki alarmlar silinmesin) */
export async function loadAlarms(): Promise<AlarmStore | null> {
  if (!hasStorageUser()) return null;
  try {
    const raw = await userStorage.get(KEY);
    if (!raw) return { alarms: [], groups: [] };
    const data = JSON.parse(raw) as AlarmStore | OldAlarm[];
    if (Array.isArray(data)) return { alarms: data.map(migrate), groups: [] };
    return { alarms: data.alarms ?? [], groups: data.groups ?? [] };
  } catch {
    return { alarms: [], groups: [] };
  }
}

export async function saveAlarms(store: AlarmStore) {
  listeners.forEach((l) => l(store));
  await userStorage.set(KEY, JSON.stringify(store));
}

export function useMyAlarms(): [AlarmStore | null, (store: AlarmStore) => void] {
  const [store, setStore] = useState<AlarmStore | null>(null);
  useEffect(() => {
    void loadAlarms().then(setStore);
    listeners.add(setStore);
    // Hesap değişince o hesabın alarmları okunur
    const off = onStorageUserChange(() => {
      setStore(null);
      void loadAlarms().then(setStore);
    });
    return () => {
      listeners.delete(setStore);
      off();
    };
  }, []);
  return [store, (next) => void saveAlarms(next)];
}

export const newAlarmId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const pad = (n: number) => String(n).padStart(2, '0');
/** Telefonun saatiyle gün (YYYY-MM-DD) */
export const localIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const isoWeekday = (d: Date) => ((d.getDay() + 6) % 7) + 1;
const dateOf = (iso: string) => new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));

/** Alarmın geçerli günleri (gruptaysa grubunki) */
export function planOf(a: MyAlarm, groups: AlarmGroup[]): AlarmPlan {
  const g = a.groupId ? groups.find((x) => x.id === a.groupId) : undefined;
  if (!g) return a;
  return { days: g.days, date: g.days.length ? null : (g.date ?? a.date), skipHolidays: g.skipHolidays };
}

/** Bir kez çalan alarmın geçmişte kalıp kalmadığı */
export function isPast(a: MyAlarm, plan: AlarmPlan, now = new Date()): boolean {
  return !plan.days.length && (!plan.date || new Date(`${plan.date}T${a.time}:00`).getTime() <= now.getTime());
}

/** Önümüzdeki günlerde çalacağı anlar (telefonun saatiyle); "tatillerde çalmasın" tatilleri atlar */
export function occurrences(a: MyAlarm, plan: AlarmPlan, holidays: Set<string>, now = new Date(), days = 14, first = false): Date[] {
  if (!a.on) return [];
  const out: Date[] = [];
  for (let i = 0; i <= days; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const iso = localIso(d);
    const ok = plan.days.length ? plan.days.includes(isoWeekday(d)) && !(plan.skipHolidays && holidays.has(iso)) : plan.date === iso;
    if (!ok) continue;
    const at = new Date(`${iso}T${a.time}:00`);
    if (at.getTime() > now.getTime()) {
      out.push(at);
      if (first) break;
    }
  }
  return out;
}

/** Bütün açık alarmlar arasından en yakın çalacak olan (bir yıl içinde) */
export function nextAlarm(store: AlarmStore, holidays: Set<string>, now = new Date()): { alarm: MyAlarm; at: Date } | null {
  let best: { alarm: MyAlarm; at: Date } | null = null;
  for (const a of store.alarms) {
    const at = occurrences(a, planOf(a, store.groups), holidays, now, 370, true)[0];
    if (at && (!best || at < best.at)) best = { alarm: a, at };
  }
  return best;
}

/** Gün listesinin adı: "Her gün", "Hafta içi", "Hafta sonu", "Her Çarşamba", "Pzt, Çar, Cum" */
export function daysText(days: number[], single: 'her' | 'plain' = 'her'): string {
  const s = [...days].sort();
  if (s.length === 7) return 'Her gün';
  if (s.join() === '1,2,3,4,5') return 'Hafta içi';
  if (s.join() === '6,7') return 'Hafta sonu';
  if (s.length === 1) return single === 'her' ? `Her ${DAY_LONG[s[0]!]}` : DAY_LONG[s[0]!]!;
  return s.map((d) => DAY_SHORT[d]).join(', ');
}

/** "Bugün", "Yarın" ya da "10 Aralık Perşembe" */
export function dayWord(iso: string, now = new Date()): string {
  const today = localIso(now);
  if (iso === today) return 'Bugün';
  if (iso === localIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))) return 'Yarın';
  const d = dateOf(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${DAY_LONG[isoWeekday(d)]}`;
}

/** Kartta görünen tekrar yazısı: "Hafta içi · tatilde çalmaz", "Bir kez · 10 Aralık Perşembe" */
export function repeatText(plan: AlarmPlan, now = new Date()): string {
  if (!plan.days.length) return plan.date ? `Bir kez · ${dayWord(plan.date, now)}` : 'Bir kez';
  return plan.skipHolidays ? `${daysText(plan.days)} · tatilde çalmaz` : daysText(plan.days);
}

/** Kalan süre: "10 sa 16 dk", "1 gün 20 sa", "16 dk" (bir dakikadan az kaldıysa "1 dk") */
export function untilText(at: Date, now = new Date()): string {
  const mins = Math.max(1, Math.ceil((at.getTime() - now.getTime()) / 60000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d) return h ? `${d} gün ${h} sa` : `${d} gün`;
  if (h) return m ? `${h} sa ${m} dk` : `${h} sa`;
  return `${m} dk`;
}

/** Çalacağı günün yazısı: "Bugün · 20:30", "Yarın · Çarşamba 06:30", "Perşembe, 10 Aralık · 17:00" */
export function whenText(at: Date, now = new Date()): string {
  const iso = localIso(at);
  const time = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  const w = dayWord(iso, now);
  if (w === 'Bugün') return `Bugün · ${time}`;
  if (w === 'Yarın') return `Yarın · ${DAY_LONG[isoWeekday(at)]} ${time}`;
  return `${DAY_LONG[isoWeekday(at)]}, ${at.getDate()} ${MONTHS[at.getMonth()]} · ${time}`;
}

/** Bir kez çalan alarmın varsayılan günü: saat bugün geçmediyse bugün, geçtiyse yarın */
export function nextDateFor(time: string, now = new Date()): string {
  const today = localIso(now);
  if (new Date(`${today}T${time}:00`).getTime() > now.getTime()) return today;
  return localIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
}

/** Günü olmayan (bir kez çalan) alarmlardan tarihi kalmayana saatin en yakın geldiği gün verilir */
export function fillOnceDates(store: AlarmStore, now = new Date()): AlarmStore {
  return {
    ...store,
    alarms: store.alarms.map((a) => {
      const plan = planOf(a, store.groups);
      return !plan.days.length && !plan.date ? { ...a, date: nextDateFor(a.time, now) } : a;
    }),
  };
}

/** Alarm açılırken: günü geçmiş tek seferlik alarm saatin en yakın geldiği güne taşınır */
export function turnOn(a: MyAlarm, groups: AlarmGroup[]): MyAlarm {
  const plan = planOf(a, groups);
  return { ...a, on: true, ...(isPast(a, plan) && !plan.days.length ? { date: nextDateFor(a.time) } : {}) };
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

/**
 * Tatil ilan edilen günlerin nöbet alarmları (uygulama kapalıyken arka plan görevinden de çağrılır). `userId` verilirse
 * yalnızca o hesabın alarmları, verilmezse telefondaki bütün hesaplarınki.
 */
export async function dropDutyAlarmsOn(dates: readonly string[], userId?: string) {
  if (!DutyAlarm) return;
  const days = new Set(dates);
  const groups = await readGroups();
  let changed = false;
  for (const [key, items] of Object.entries(groups)) {
    if (!key.startsWith('nobet:') || (userId && key !== `nobet:${userId}`)) continue;
    const kept = items.filter((a) => !days.has(localIso(new Date(a.at))) && ![...days].some((d) => a.id.includes(d)));
    if (kept.length !== items.length) {
      groups[key] = kept;
      changed = true;
    }
  }
  if (!changed) return;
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
  const [store] = useMyAlarms();
  const holidays = useUpcomingHolidays();
  useEffect(() => {
    if (!store || Platform.OS === 'web') return;
    const off = new Set((holidays.data?.holidays ?? []).map((h) => h.date));
    const items = store.alarms
      .flatMap((a) => {
        const plan = planOf(a, store.groups);
        return occurrences(a, plan, off).map((at) => ({ a, plan, at }));
      })
      .sort((x, y) => x.at.getTime() - y.at.getTime())
      .slice(0, 40);
    const title = (a: MyAlarm) => a.label || store.groups.find((g) => g.id === a.groupId)?.name || 'Alarm';
    if (DutyAlarm) {
      void setAlarmGroup(
        'ozel',
        items.map(({ a, plan, at }) => ({ id: `ozel-${a.id}-${at.getTime()}`, at: at.getTime(), headline: title(a), place: a.time.replace(':', '.'), note: repeatText(plan), until: 0, footer: 'Okul Yayın · Alarm' })),
      );
    } else {
      void scheduleReminders(
        items.map(({ a, plan, at }) => ({ at, title: title(a), body: `${a.time.replace(':', '.')} · ${repeatText(plan)}`, url: '/alarmlar' })),
        'alarm',
      ).catch(() => undefined);
    }
  }, [store, holidays.data]);
}
