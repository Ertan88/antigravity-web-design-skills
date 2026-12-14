import { Platform } from 'react-native';
import type { ComponentType } from 'react';
import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core';
import type { ViewProps } from 'react-native';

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
  /** 1.54.26 ve sonrası: yerel saat çarkı var */
  hasTimeWheel?(): boolean;
}

export const DutyAlarm: DutyAlarmNative | null = Platform.OS === 'android' ? requireOptionalNativeModule<DutyAlarmNative>('DutyAlarm') : null;

export type NativeTimeWheelProps = ViewProps & {
  hour: number;
  minute: number;
  color: string;
  onTimeChange: (e: { nativeEvent: { hour: number; minute: number } }) => void;
};

/** Android'in kendi çark bileşeniyle saat sayacı; uygulamanın eski sürümünde (yerel parça yoksa) null */
export const NativeTimeWheel: ComponentType<NativeTimeWheelProps> | null = (() => {
  try {
    return DutyAlarm?.hasTimeWheel?.() ? requireNativeViewManager<NativeTimeWheelProps>('DutyAlarm') : null;
  } catch {
    return null;
  }
})();
