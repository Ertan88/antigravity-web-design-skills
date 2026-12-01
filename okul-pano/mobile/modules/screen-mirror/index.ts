import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

/** Telefon ekranını tahtaya yansıtma (yalnızca Android uygulamasında; web ve iPhone'da yok) */
interface ScreenMirrorNative {
  start(url: string, key: string): Promise<boolean>;
  stop(): void;
  isRunning(): boolean;
  status(): 'running' | 'stopped' | 'ended' | 'error';
}

export const ScreenMirror: ScreenMirrorNative | null = Platform.OS === 'android' ? requireOptionalNativeModule<ScreenMirrorNative>('ScreenMirror') : null;
