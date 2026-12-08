import { customType } from 'drizzle-orm/pg-core';
import { decryptSecret, encryptSecret } from '../lib/crypto.ts';

/**
 * Veritabanında şifreli saklanan kişisel veri (KVKK, KURALLAR 2): telefon numaraları. Veritabanı ya da yedeği tek
 * başına ele geçse de değer okunamaz; uygulama okurken çözer. Anahtar DATA_KEY (yoksa JWT_SECRET) ortam değişkeninden
 * türetilir. Uyarı: anahtar değişirse eski değerler çözülemez (boş görünür); JWT_SECRET değiştirilecekse eski değer
 * önce DATA_KEY olarak yazılır (docs/vps-kurulum.md).
 *
 * Sınır: şifreli kolonda SQL ile arama, sıralama ve eşitlik karşılaştırması yapılamaz (her yazımda farklı şifre).
 * Bu yüzden ad gibi sıralanan ve aranan kolonlar şifrelenmez.
 */
const DEV_KEY = 'gelistirme-icin-degistirin-en-az-32-karakter-uzunlugunda';
let columnKey: string | null = null;

/** Uygulama açılırken ortam değişkenlerinden çağrılır (app.ts) */
export function setColumnKey(key: string) {
  columnKey = key;
}

const keyFor = () => `kolon:${columnKey ?? process.env.DATA_KEY ?? process.env.JWT_SECRET ?? DEV_KEY}`;

let warned = false;

export const encryptedText = customType<{ data: string; driverData: string }>({
  dataType: () => 'text',
  toDriver: (value) => encryptSecret(value, keyFor()),
  fromDriver: (stored) => {
    // Şifrelemeden önce yazılmış değer (ilk açılışta şifrelenir: encryptLegacyColumns)
    if (!stored.startsWith('gcm$')) return stored;
    const value = decryptSecret(stored, keyFor());
    if (value === null && !warned) {
      warned = true;
      console.warn('Şifreli kolon çözülemedi: DATA_KEY / JWT_SECRET değişmiş olabilir.');
    }
    return value ?? '';
  },
});

export const isEncrypted = (stored: string | null) => stored === null || stored.startsWith('gcm$');
