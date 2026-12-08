import { classBell, dayBells } from '@okulpano/shared/schoolDay';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { HomeWidget, type WidgetShortcut } from '../modules/home-widget/index.ts';
import { api, session } from './api.ts';
import { useAuth } from './auth.tsx';
import { useMeToday, type MeToday } from './data.ts';
import { bellCalendar, classLabel, lessonsOn } from './day.ts';
import { storage } from './storage.ts';

/*
 * Telefonun ana ekranı (yalnızca Android):
 * - "Bugünkü derslerim": önümüzdeki günlerin dersleri telefona verilir, widget sunucuya gitmeden çalışır. Kişi adı
 *   yoktur (yerine girilen dersin izinli öğretmeni yazılmaz; ekranı başkası görebilir).
 * - "Okul durumu" (müdür ve müdür yardımcısı): widget ana ekrana eklendiyse ayrı, yalnızca sayıları okuyabilen bir
 *   anahtar alınır. Çıkışta, okul ya da hesap değişince eski anahtar bırakılır.
 * - Kısayollar: uygulama simgesine basılı tutunca, kişinin yetkisine göre.
 */

const STATUS_KEY = 'okulpano.widgetStatus';

export interface WidgetDay {
  date: string;
  holiday: boolean;
  lessons: { no: number; start: string; end: string; title: string; cover: boolean }[];
  duty: string | null;
}

/** Önümüzdeki günlerin dersleri ve nöbet yeri (saf hesap; panoyla aynı zil seçimi) */
export function widgetDays(data: MeToday): WidgetDay[] {
  const cal = bellCalendar(data);
  const dual = Boolean(data.dualShift);
  return data.week
    .filter((w) => w.date >= data.today)
    .map((w) => {
      const bells = dayBells(w.date, cal);
      const holiday = Boolean(w.holiday || cal.holidays.some((h) => h.date === w.date));
      const lessons = holiday
        ? []
        : lessonsOn(data, w.date, w.weekday)
            .flatMap((l) => {
              const p = classBell(bells, l.classId, dual && l.shift === 'afternoon' ? 'afternoon' : 'morning')?.periods.find((x) => x.no === l.periodNo);
              return p ? [{ no: l.periodNo, start: p.start, end: p.end, title: `${classLabel(l.className)} · ${l.subject}`, cover: Boolean(l.coverFor) }] : [];
            })
            .sort((a, b) => a.start.localeCompare(b.start));
      const areas = [...new Set(w.duties.filter((d) => !d.coveredBy).map((d) => d.area))];
      return { date: w.date, holiday, lessons, duty: !holiday && areas.length ? areas.join(', ') : null };
    });
}

/** Uygulama öne geldikçe artan sayaç (widget eklenip geri dönülünce yeniden bakılır) */
function useForeground(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s === 'active' && setN((x) => x + 1));
    return () => sub.remove();
  }, []);
  return n;
}

async function releaseStatus() {
  if (!HomeWidget) return;
  const token = HomeWidget.statusToken();
  HomeWidget.setStatusAccess(null, null);
  await storage.set(STATUS_KEY, null).catch(() => undefined);
  if (token) await fetch(`${session.server}/api/widget/token`, { method: 'DELETE', headers: { 'x-widget-token': token } }).catch(() => undefined);
}

/** Çıkışta: widget'lar boşalır, okul durumu anahtarı bırakılır, kısayollar kalkar */
export async function clearHomeWidgets() {
  if (!HomeWidget) return;
  try {
    await releaseStatus();
    HomeWidget.clear();
    HomeWidget.setShortcuts([]);
  } catch {
    /* eski uygulama sürümü */
  }
}

export function useHomeWidgets() {
  const { role, school, me, isTeacher, can } = useAuth();
  const today = useMeToday();
  const fg = useForeground();
  const manager = role === 'owner' || role === 'admin';

  // Bugünkü derslerim
  useEffect(() => {
    if (!HomeWidget) return;
    try {
      if (!isTeacher || role === 'platform') HomeWidget.setLessons(null);
      else if (today.data) HomeWidget.setLessons(JSON.stringify({ tz: today.data.timezone, days: widgetDays(today.data) }));
    } catch {
      /* eski uygulama sürümü */
    }
  }, [isTeacher, role, today.data]);

  // Okul durumu: yalnızca widget eklendiyse anahtar alınır
  useEffect(() => {
    if (!HomeWidget) return;
    const key = me && school ? `${me.user.id}:${school.id}` : null;
    let cancelled = false;
    void (async () => {
      try {
        const has = HomeWidget.hasStatusWidget();
        const saved = await storage.get(STATUS_KEY);
        if (!manager || school?.support || !has || !key) {
          if (HomeWidget.statusToken()) await releaseStatus();
          return;
        }
        if (saved === key && HomeWidget.statusToken()) {
          HomeWidget.refresh();
          return;
        }
        await releaseStatus();
        const { token } = await api<{ token: string }>(`/api/schools/${school!.id}/widget-token`, { method: 'POST', body: {} });
        if (cancelled) return;
        HomeWidget.setStatusAccess(session.server, token);
        await storage.set(STATUS_KEY, key);
      } catch {
        /* bağlantı yok ya da eski sürüm: bir sonraki açılışta yeniden denenir */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [manager, school, me, fg]);

  // Kısayollar
  const scan = manager || isTeacher;
  const leave = isTeacher && !manager;
  const announce = can('announcements.manage');
  useEffect(() => {
    if (!HomeWidget) return;
    const items: WidgetShortcut[] =
      role === 'platform'
        ? []
        : [
            ...(scan ? [{ id: 'okut', label: 'Karekodu okut', path: '/tahta/okut', icon: 'kisayol_qr' as const }] : []),
            ...(announce ? [{ id: 'duyuru', label: 'Duyuru ekle', path: '/duyuru-yeni', icon: 'kisayol_duyuru' as const }] : []),
            ...(leave ? [{ id: 'izin', label: 'İzin bildir', path: '/izin', icon: 'kisayol_izin' as const }] : []),
            { id: 'sorun', label: 'Okula bildir', path: '/sorun-bildir', icon: 'kisayol_sorun' as const },
          ];
    try {
      HomeWidget.setShortcuts(items);
    } catch {
      /* eski uygulama sürümü */
    }
  }, [role, scan, leave, announce]);
}
