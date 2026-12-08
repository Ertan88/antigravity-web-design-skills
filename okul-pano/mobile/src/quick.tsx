import type { Permission } from '@okulpano/shared/permissions';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { Text } from './text.tsx';
import { useAuth } from './auth.tsx';
import { colors, font } from './theme.ts';
import { HeaderButton, Icon, SectionTitle, type IconName } from './ui.tsx';

const QUICK: { label: string; icon: IconName; to: string; permission: Permission }[] = [
  { label: 'Duyuru', icon: 'megaphone-outline', to: '/duyuru-yeni', permission: 'announcements.manage' },
  { label: 'Kayan yazı', icon: 'reorder-three-outline', to: '/icerik/ticker?yeni=1', permission: 'ticker.manage' },
  { label: 'Başarı', icon: 'trophy-outline', to: '/icerik/achievements?yeni=1', permission: 'highlights.manage' },
  { label: 'Etkinlik', icon: 'calendar-number-outline', to: '/icerik/events?yeni=1', permission: 'highlights.manage' },
  { label: 'Sınav', icon: 'school-outline', to: '/icerik/exams?yeni=1', permission: 'exams.manage' },
  { label: 'Kitap', icon: 'book-outline', to: '/icerik/books?yeni=1', permission: 'highlights.manage' },
];

/** Yuvarlak hap bağlantılar; ilki koyu (birincil işlem) */
export function ChipLinks({ items, fill }: { items: { label: string; icon: IconName; to: string }[]; fill?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {items.map((q, i) => {
        const first = i === 0;
        if (fill) {
          // Eşit genişlikte, marka renginde düğmeler (ana sayfa)
          return (
            <Pressable
              key={q.to}
              accessibilityRole="button"
              onPress={() => router.push(q.to as never)}
              style={({ pressed }) => ({ flex: 1, minWidth: 130, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 48, borderRadius: 16, backgroundColor: colors.brand, opacity: pressed ? 0.85 : 1 })}
            >
              <Icon name="add" size={18} color={colors.onBrand} />
              <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.onBrand }}>{q.label}</Text>
            </Pressable>
          );
        }
        return (
          <Pressable
            key={q.to}
            accessibilityRole="button"
            onPress={() => router.push(q.to as never)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              height: 46,
              paddingHorizontal: 16,
              borderRadius: 23,
              borderWidth: 1,
              borderColor: first ? colors.ink : colors.border,
              backgroundColor: first ? colors.ink : pressed ? colors.primarySoft : colors.card,
              opacity: pressed && first ? 0.85 : 1,
            })}
          >
            <Icon name={q.icon} size={18} color={first ? colors.onPrimary : colors.ink} />
            <Text style={{ fontSize: font.md, fontWeight: '700', color: first ? colors.onPrimary : colors.ink }}>{q.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Hızlı ekle: yetkiye göre içerik türleri; ilki (genelde duyuru) koyu. Kalanlar Menü › İçerik'te. */
export function QuickAdd({ max = 6, title = 'Hızlı ekle', only, fill }: { max?: number; title?: string; only?: string[]; fill?: boolean }) {
  const { can } = useAuth();
  const items = QUICK.filter((q) => can(q.permission) && (!only || only.includes(q.label))).slice(0, max);
  if (!items.length) return null;
  return (
    <View style={{ gap: 10 }}>
      {title ? <SectionTitle>{title}</SectionTitle> : null}
      <ChipLinks items={items} fill={fill} />
    </View>
  );
}

/** Sağ üstteki hesap düğmesi: Menü (profil, şifre, çıkış ve rolün diğer ekranları) */
export function MenuButton() {
  return <HeaderButton icon="person-outline" label="Menü" onPress={() => router.push('/profil')} />;
}
