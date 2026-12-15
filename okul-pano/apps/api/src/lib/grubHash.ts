import { pbkdf2Sync, randomBytes } from 'node:crypto';

/**
 * Açılış menüsü (GRUB) şifresi: grub-mkpasswd-pbkdf2 ile aynı özet (sha512, 10000 tur, 64 bayt tuz ve özet, büyük harf
 * onaltılık). Sunucu şifrenin kendisini tutmaz; tahtaya yalnızca bu özet gider.
 */
export function grubHash(password: string): string {
  const salt = randomBytes(64);
  const digest = pbkdf2Sync(password, salt, 10000, 64, 'sha512');
  return `grub.pbkdf2.sha512.10000.${salt.toString('hex').toUpperCase()}.${digest.toString('hex').toUpperCase()}`;
}

/**
 * GRUB ekranında klavye İngilizce (US) düzendedir: Türkçe harfler yazılamaz, "i" tuşu da Türkçe klavyede başka harf
 * verir. Bu yüzden yalnızca İngilizce harfler (i ve I hariç) ve rakamlar kabul edilir.
 */
export const GRUB_PASSWORD_RE = /^[A-HJ-Za-hj-z0-9]{8,32}$/;
export const GRUB_PASSWORD_HELP = 'Şifre 8–32 karakter olmalı; yalnızca İngilizce harf ve rakam kullanın (Türkçe harf ve “i” harfi olmaz).';
