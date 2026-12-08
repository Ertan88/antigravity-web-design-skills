import { View } from 'react-native';
import { Text } from '../text.tsx';
import { openConfirm, type ConfirmOptions } from '../confirm.tsx';
import { dark } from '../theme.ts';


/**
 * Geri alınamayan işlemlerden önce onay: ortak alt sayfa penceresi (src/confirm.tsx).
 * Kısa kullanım: confirm(başlık, açıklama, düğme yazısı, kırmızı mı); ayrıntılı kullanım: confirm({ ... }).
 */
export function confirm(options: ConfirmOptions): Promise<boolean>;
export function confirm(title: string, message: string, ok?: string, destructive?: boolean): Promise<boolean>;
export function confirm(a: string | ConfirmOptions, message = '', ok?: string, destructive = true): Promise<boolean> {
  if (typeof a !== 'string') return openConfirm(a);
  return openConfirm({ title: a, message, confirmLabel: ok ?? (destructive ? 'Sil' : 'Evet'), tone: destructive ? 'danger' : 'neutral' });
}

/** Ad soyaddan iki harf (Ayşe Yılmaz → AY); ad yoksa okul adından */
export function initials(name?: string | null): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const pick = parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[parts.length - 1][0];
  return pick.toLocaleUpperCase('tr-TR');
}

// Beyaz baş harfler okunsun diye 600 tonları (açık ve koyu temada)
export const AVATAR_COLORS = ['#4f46e5', '#0284c7', '#0d9488', '#d97706', '#db2777', '#7c3aed', '#16a34a'];

/** Yuvarlak baş harf rozeti; rengi isimden türetilir, her kullanıcıda sabit kalır */
export function Avatar({ name, size = 44 }: { name?: string | null; size?: number }) {
  const key = (name ?? '').split('').reduce((a, c) => a + c.charCodeAt(0), 0);
  // Açık renk zemin, renkli harf (koyu temada beyaz harf)
  const c = AVATAR_COLORS[key % AVATAR_COLORS.length]!;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c + (dark ? '40' : '1f'), alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: dark ? '#ffffff' : c, fontWeight: '800', fontSize: size * 0.36 }}>{initials(name)}</Text>
    </View>
  );
}
