import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

/** Ana ekran widget'ları ve uygulama simgesi kısayolları (yalnızca Android uygulamasında; web ve iPhone'da yok) */
export interface WidgetShortcut {
  id: string;
  /** Kısayol adı, ör. "Karekodu okut" */
  label: string;
  /** Uygulama içi yol, ör. "/tahta/okut" */
  path: string;
  /** Simge (res/drawable), ör. "kisayol_qr" */
  icon: 'kisayol_qr' | 'kisayol_izin' | 'kisayol_duyuru' | 'kisayol_sorun';
}

interface HomeWidgetNative {
  /** Bugünkü derslerim: önümüzdeki günlerin dersleri (JSON); null: veri yok */
  setLessons(json: string | null): boolean;
  /** Derslerim: widget'ın kendisi yenilemesi için sunucu adresi ve anahtar; null: anahtar yok */
  setLessonsAccess(apiBase: string | null, token: string | null): boolean;
  lessonsToken(): string | null;
  hasLessonsWidget(): boolean;
  /** Okul durumu: sunucu adresi ve widget anahtarı; null: widget giriş ister */
  setStatusAccess(apiBase: string | null, token: string | null): boolean;
  statusToken(): string | null;
  hasStatusWidget(): boolean;
  refresh(): boolean;
  clear(): boolean;
  setShortcuts(items: WidgetShortcut[]): boolean;
}

export const HomeWidget: HomeWidgetNative | null = Platform.OS === 'android' ? requireOptionalNativeModule<HomeWidgetNative>('HomeWidget') : null;
