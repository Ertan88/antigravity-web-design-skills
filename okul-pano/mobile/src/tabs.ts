import type { Permission } from '@okulpano/shared/permissions';
import { useSyncExternalStore } from 'react';
import { useAuth, type AppRole } from './auth.tsx';
import { useSchoolQuery } from './data.ts';

export type TabName =
  | 'index'
  | 'onaylar'
  | 'panolar'
  | 'nobet'
  | 'acil'
  | 'duyurular'
  | 'gorevlendirme'
  | 'gozlem'
  | 'izinlerim'
  | 'program'
  | 'okullar'
  | 'takvim'
  | 'kutu'
  | 'profil';

/**
 * Alt menü role göre kurulur (en çok 5 sekme; son sekme Menü, geri kalanı Menü'de):
 * - Platform yöneticisi: Platform · Abonelikler · Takvim · Menü (bildirimler üstteki zil düğmesinde)
 * - Okul müdürü ve müdür yardımcısı: Merkez · Duyurular · Onaylar · Panolar · Menü (Acil başlıkta, Nöbet Merkez'den)
 * - Kadro dışı görevli (editör): İçerik + en çok 3 görev sekmesi + Menü; Acil yetkisi varsa Acil hiç düşmez
 * - Öğretmen (görevi olan da): Bugün · Nöbetim · Gözlem · Program ya da ilk görevi · Menü
 * - Kadro dışı, görevi yok: Ana sayfa · Menü
 * Ortada "Okut" düğmesi varsa (scan) bir sekme Menü'ye geçer: idarede Panolar, öğretmende görev sekmesi.
 */
export function visibleTabs(role: AppRole, can: (p: Permission) => boolean, isTeacher: boolean, scan = false): TabName[] {
  switch (role) {
    case 'platform':
      return ['index', 'okullar', 'takvim', 'profil'];
    case 'owner':
    case 'admin':
      return scan ? ['index', 'duyurular', 'onaylar', 'profil'] : ['index', 'duyurular', 'onaylar', 'panolar', 'profil'];
    case 'editor': {
      const tasks: TabName[] = [];
      if (can('announcements.manage')) tasks.push('duyurular');
      if (can('announcements.approve') || can('leaves.manage')) tasks.push('onaylar');
      if (can('board.control') || can('screens.manage')) tasks.push('panolar');
      if (can('duties.manage')) tasks.push('nobet');
      const picked = can('emergency.manage') ? [...tasks.slice(0, 2), 'acil' as const] : tasks.slice(0, 3);
      return ['index', ...picked, 'profil'];
    }
    default: {
      // Hesabı olan ama kadroda olmayan (ör. memur): ders, nöbet ve gözlem ekranları ona boş kalır
      if (!isTeacher) return ['index', 'profil'];
      // Görevi olan öğretmen kendi ekranlarını kaybetmez; ilk görevi Program'ın yerine gelir (Program, Bugün'deki karttan da açılır)
      const task: TabName = can('announcements.manage')
        ? 'duyurular'
        : can('duties.manage')
          ? 'gorevlendirme'
          : can('announcements.approve') || can('leaves.manage')
            ? 'onaylar'
            : can('board.control') || can('screens.manage')
              ? 'panolar'
              : 'program';
      return scan ? ['index', 'nobet', 'gozlem', 'profil'] : ['index', 'nobet', 'gozlem', task, 'profil'];
    }
  }
}

/**
 * Alt menünün ortasındaki "Okut" düğmesi: idarede her zaman (pano bağlama, tahta), öğretmende okulda akıllı tahta
 * varsa. Kadro dışı görevlide yok.
 */
export function useScanButton(): boolean {
  const { role, isTeacher } = useAuth();
  const admin = role === 'owner' || role === 'admin';
  const boards = useSchoolQuery<unknown[]>('boards', { enabled: !admin && isTeacher && role !== 'platform' && role !== 'editor' });
  if (admin) return true;
  return role !== 'platform' && role !== 'editor' && isTeacher && (boards.data?.length ?? 0) > 0;
}

export function useVisibleTabs(): TabName[] {
  const { role, can, isTeacher } = useAuth();
  return visibleTabs(role, can, isTeacher, useScanButton());
}

/** Ekran alt menüde değilse (Merkez'den, Menü'den ya da bildirimden açıldıysa) başlıkta geri düğmesi gösterilir */
/*
 * Alt menüdeki düğmeyle en son açılan sekme. Alt menüde de bulunan bir sekme (ör. Gözlem, Duyurular) Menü'den, ana
 * sayfadan ya da bir bağlantıdan açılınca öteki Menü sayfaları gibi davranır: başlıkta geri düğmesi olur, geri
 * geldiği yere döner. Alt menüdeki düğmeyle açılınca geri düğmesi olmaz, geri ana sayfaya gider.
 */
let barTab: string | null = null;
const barListeners = new Set<() => void>();
export function setBarTab(name: string | null) {
  barTab = name;
  barListeners.forEach((l) => l());
}
export const getBarTab = () => barTab;
const subscribeBarTab = (l: () => void) => {
  barListeners.add(l);
  return () => barListeners.delete(l);
};

/** Sekmenin başlığında geri düğmesi: alt menüde olmayan sekmede her zaman, alt menüdekinde düğmeyle açılmadıysa */
export function useTabBack(name: TabName): boolean {
  const visible = useVisibleTabs().includes(name);
  const bar = useSyncExternalStore(subscribeBarTab, getBarTab, getBarTab);
  return !visible || bar !== name;
}

/** Acil yetkisi olup alt menüde Acil sekmesi olmayan kişide Acil düğmesi her ekranın başlığında durur */
export function useEmergencyInHeader(): boolean {
  const { role, can } = useAuth();
  const tabs = useVisibleTabs();
  return role !== 'platform' && can('emergency.manage') && !tabs.includes('acil');
}

/** Sekmelerdeki geri adımı (alt menü kurar): alt menüde olmayan sayfadan geldiği sekmeye, diğerlerinden ana ekrana */
let tabBack: (() => void) | null = null;
export function setTabBack(fn: (() => void) | null) {
  tabBack = fn;
}
/** Sekme içindeki sayfanın geri düğmesi; sekme dışındaysa false döner */
export function goTabBack(): boolean {
  if (!tabBack) return false;
  tabBack();
  return true;
}
