import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

/** Tam ekran alarm (yalnızca Android uygulamasında; web ve iPhone'da yok) */
export interface DutyAlarmItem {
  id: string;
  /** Çalma anı (epoch ms) */
  at: number;
  /** Üst satır, ör. "Bugün nöbetçisiniz" */
  headline: string;
  /** Büyük satır, ör. "2. Kat" */
  place: string;
  /** Alt satır, ör. "İlk ders 08.30" */
  note: string;
  /** Bu andan sonra ertelenmez (ilk ders başı, epoch ms); 0: her zaman ertelenebilir */
  until: number;
  /** Ekranın altındaki küçük yazı, ör. "Okul Yayın · Nöbet sabahı" */
  footer?: string;
}

interface DutyAlarmNative {
  schedule(items: DutyAlarmItem[]): boolean;
  canExact(): boolean;
  canFullScreen(): boolean;
  openExactSettings(): void;
  openFullScreenSettings(): void;
}

export const DutyAlarm: DutyAlarmNative | null = Platform.OS === 'android' ? requireOptionalNativeModule<DutyAlarmNative>('DutyAlarm') : null;
