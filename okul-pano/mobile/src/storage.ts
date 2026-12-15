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

/*
 * Hesaba ait veriler (alarmlarım, hatırlatma ayarları, son görülen bildirim, form tercihleri) etkin hesabın
 * anahtarıyla saklanır: telefonda hesaplar arasında geçince biri ötekine taşınmaz. Tema gibi telefon ayarları ortaktır.
 */
let storageUser: string | null = null;
const userListeners = new Set<() => void>();

/** Etkin hesap değişince (giriş, hesap değiştirme, çıkış) çağrılır; hesaba ait veriyi okuyanlar yeniden okur */
export function setStorageUser(id: string | null) {
  if (id === storageUser) return;
  storageUser = id;
  userListeners.forEach((l) => l());
}

export const hasStorageUser = () => storageUser !== null;
export const currentStorageUser = () => storageUser;

export function onStorageUserChange(l: () => void): () => void {
  userListeners.add(l);
  return () => void userListeners.delete(l);
}

/** Hesaba ait bütün kayıtlar: hesaptan çıkınca ya da hesap telefondan kaldırılınca silinir */
export const USER_KEYS = ['okulpano.myAlarms', 'okulpano.dutyReminders', 'okulpano.inboxLastSeen', 'okulpano.examNote', 'okulpano.examEndNote', 'okulpano.internshipFormPrefs', 'okulpano.boardLinks', 'okulpano.passkey'];

export async function forgetUserData(userId: string) {
  await Promise.all(USER_KEYS.map((k) => storage.set(`${k}.u.${userId}`, null).catch(() => undefined)));
}

export const userStorage = {
  /** Hesap yokken null. Eski sürümde ortak saklanan veri, güncellemeden sonra ilk açılan hesaba bir kez taşınır. */
  async get(key: string): Promise<string | null> {
    const user = storageUser;
    if (!user) return null;
    const own = await storage.get(`${key}.u.${user}`);
    if (own !== null) return own;
    const legacy = await storage.get(key).catch(() => null);
    if (legacy === null) return null;
    await storage.set(`${key}.u.${user}`, legacy);
    await storage.set(key, null).catch(() => undefined);
    return legacy;
  },
  async set(key: string, value: string | null): Promise<void> {
    if (!storageUser) return;
    await storage.set(`${key}.u.${storageUser}`, value);
  },
};
