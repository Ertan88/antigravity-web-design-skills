import { widgetDays as sharedWidgetDays, type WidgetDay } from '@okulpano/shared/widgetLessons';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { HomeWidget, type WidgetShortcut } from '../modules/home-widget/index.ts';
import { api, session } from './api.ts';
import { useAuth } from './auth.tsx';
import { useMeToday, type MeToday } from './data.ts';
import { bellCalendar, classLabel } from './day.ts';
import { storage } from './storage.ts';

/*
 * Telefonun ana ekranı (yalnızca Android):
 * - "Bugünkü derslerim": uygulama açıkken önümüzdeki günlerin dersleri hemen verilir; widget eklendiyse ayrıca yalnızca
 *   kendi derslerini okuyabilen bir anahtar alınır, widget yarım saatte bir kendisi yenilenir (program ya da zil
 *   değişince uygulama açılmasa da doğru kalır). Kişi adı yoktur (yerine girilen dersin izinli öğretmeni yazılmaz).
 * - "Okul durumu" (müdür ve müdür yardımcısı): widget ana ekrana eklendiyse ayrı, yalnızca sayıları okuyabilen bir
 *   anahtar alınır. Çıkışta, okul ya da hesap değişince eski anahtar bırakılır.
 * - Kısayollar: uygulama simgesine basılı tutunca, kişinin yetkisine göre.
 */

type Kind = 'status' | 'lessons';
const KEYS: Record<Kind, string> = { status: 'okulpano.widgetStatus', lessons: 'okulpano.widgetLessons' };

export type { WidgetDay };

/** Önümüzdeki günlerin dersleri ve nöbet yeri (saf hesap; panoyla aynı zil seçimi, sunucuyla aynı hesap) */
export function widgetDays(data: MeToday): WidgetDay[] {
  return sharedWidgetDays(data, bellCalendar(data), classLabel);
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

const tokenOf = (kind: Kind) => (kind === 'status' ? HomeWidget!.statusToken() : HomeWidget!.lessonsToken());
const setAccess = (kind: Kind, base: string | null, token: string | null) =>
  kind === 'status' ? HomeWidget!.setStatusAccess(base, token) : HomeWidget!.setLessonsAccess(base, token);

async function release(kind: Kind) {
  if (!HomeWidget) return;
  const token = tokenOf(kind);
  setAccess(kind, null, null);
  await storage.set(KEYS[kind], null).catch(() => undefined);
  if (token) await fetch(`${session.server}/api/widget/token`, { method: 'DELETE', headers: { 'x-widget-token': token } }).catch(() => undefined);
}

/** Widget ana ekrandaysa ve kişi uygunsa anahtar alınır; değilse (ya da hesap, okul değiştiyse) eski anahtar bırakılır */
async function syncAccess(kind: Kind, eligible: boolean, has: boolean, schoolId: string | null, key: string | null, cancelled: () => boolean) {
  const saved = await storage.get(KEYS[kind]);
  if (!eligible || !has || !key || !schoolId) {
    if (tokenOf(kind)) await release(kind);
    return;
  }
  if (saved === key && tokenOf(kind)) {
    HomeWidget!.refresh();
    return;
  }
  await release(kind);
  const { token } = await api<{ token: string }>(`/api/schools/${schoolId}/widget-token`, { method: 'POST', body: { kind } });
  if (cancelled()) return;
  setAccess(kind, session.server, token);
  await storage.set(KEYS[kind], key);
}

/** Çıkışta: widget'lar boşalır, widget anahtarları bırakılır, kısayollar kalkar */
export async function clearHomeWidgets() {
  if (!HomeWidget) return;
  try {
    await release('status');
    await release('lessons');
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

  // Widget anahtarları: yalnızca widget ana ekrana eklendiyse alınır (okul durumu: müdür ve müdür yardımcısı; derslerim:
  // ders programında adı olan öğretmen)
  const teacher = isTeacher && role !== 'platform';
  useEffect(() => {
    if (!HomeWidget) return;
    const key = me && school ? `${me.user.id}:${school.id}` : null;
    const schoolId = school?.id ?? null;
    const support = Boolean(school?.support);
    let cancelled = false;
    const run = async (kind: Kind, eligible: boolean, has: () => boolean) => {
      try {
        await syncAccess(kind, eligible && !support, has(), schoolId, key, () => cancelled);
      } catch {
        /* bağlantı yok ya da eski sürüm: bir sonraki açılışta yeniden denenir */
      }
    };
    void run('status', manager, () => HomeWidget!.hasStatusWidget());
    void run('lessons', teacher, () => HomeWidget!.hasLessonsWidget());
    return () => {
      cancelled = true;
    };
  }, [manager, teacher, school, me, fg]);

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
