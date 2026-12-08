import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { Text } from './text.tsx';
import { colors, dark, font } from './theme.ts';
import { confirm, Icon, T, type IconName } from './ui.tsx';

/**
 * Tahta menüsünün kutucuğu (sınav sayacı, gönder, uzat…). `locked`: tahta açık değil; kutucuk soluk ve köşesinde
 * kilit simgesiyle görünür, dokununca "Önce tahtayı açın" bilgisi çıkar.
 */
export function BoardTile({ icon, bg, title, text, onPress, disabled, locked }: { icon: IconName; bg: string; title: string; text: string; onPress: () => void; disabled?: boolean; locked?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={locked ? `${title}, önce tahtayı açın` : title}
      disabled={disabled && !locked}
      onPress={locked ? () => void askOpenFirst() : onPress}
      style={({ pressed }) => ({ flex: 1, minHeight: 108, borderRadius: 22, padding: 14, backgroundColor: colors.card, opacity: locked ? 0.6 : disabled ? 0.45 : pressed ? 0.85 : 1, borderWidth: dark ? 1 : 0, borderColor: colors.border })}
    >
      {locked && (
        <View style={{ position: 'absolute', top: 12, right: 12 }}>
          <Icon name="lock-closed-outline" size={16} color={colors.muted} />
        </View>
      )}
      <View style={{ width: 40, height: 40, borderRadius: 13, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}>
        <Icon name={icon} size={20} color={colors.ink} />
      </View>
      <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.ink }}>{title}</Text>
      <T size={font.sm} color={colors.muted}>
        {text}
      </T>
    </Pressable>
  );
}

/** Tahta açık değilken menüden bir işleve dokununca: önce tahtanın açılması gerektiği söylenir, okutmaya gidilir */
export async function askOpenFirst() {
  const ok = await confirm({
    title: 'Önce tahtayı açın',
    message: 'Bu işlevi kullanmak için önce tahtayı açmalısınız. Tahtadaki karekodu okutun ya da tahtadaki sayıyı yazın.',
    confirmLabel: 'Karekodu okut',
    tone: 'warning',
    icon: 'lock-closed-outline',
  });
  if (ok) router.push('/tahta/okut');
}

/** Tahta kutucuklarının renkleri (açık ve koyu tema) */
export const TILE_BG = {
  get exam() {
    return dark ? '#3a300c' : '#fff4dc';
  },
  get send() {
    return dark ? '#123c41' : '#e6f2f3';
  },
  get extend() {
    return dark ? '#1e2547' : '#eef2ff';
  },
  get notice() {
    return dark ? '#10301e' : '#f0fdf4';
  },
  get scan() {
    return dark ? '#2a2620' : '#f5f5f4';
  },
};
