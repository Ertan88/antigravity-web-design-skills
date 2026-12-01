import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Telefonun şifreli deposu anahtar adında yalnızca harf, rakam, ".", "-" ve "_" kabul eder; başka karakter (ör. ":")
 * olunca okuma ve yazma hata verir. Anahtar bu yüzden telefonda bu karakterlere çevrilir.
 */
const safeKey = (key: string) => key.replace(/[^\w.-]/g, '_');

/** Oturum bilgisi: telefonda şifreli depoda, web önizlemesinde tarayıcı deposunda */
export const storage = {
  async get(key: string): Promise<string | null> {
    if (Platform.OS === 'web') {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    }
    return SecureStore.getItemAsync(safeKey(key));
  },
  async set(key: string, value: string | null): Promise<void> {
    if (Platform.OS === 'web') {
      try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      } catch {
        /* gizli pencere */
      }
      return;
    }
    if (value === null) await SecureStore.deleteItemAsync(safeKey(key));
    else await SecureStore.setItemAsync(safeKey(key), value);
  },
};
