import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { isTrouble, useBoards } from './boards.tsx';
import { Text } from './text.tsx';
import { colors, dark, tiles, font } from './theme.ts';
import { IconChip } from './hero.tsx';
import { Icon } from './ui.tsx';

/**
 * İdarenin ana sayfasındaki Akıllı tahta kartı: başlık ve tahta sayısı, altında renkli haplar (açık, sınavda,
 * kilitli, çevrimdışı, sorunlu). Dokununca tahta listesi açılır. Okulda tahta yoksa görünmez.
 */
export function BoardSummaryCard() {
  const q = useBoards({ refetchInterval: 30_000 });
  const all = q.data ?? [];
  if (!all.length) return null;
  const exam = all.filter((b) => b.exam).length;
  const open = all.filter((b) => !b.exam && b.unlocked).length;
  const trouble = all.filter(isTrouble).length;
  // Kapalı ya da internetsiz tahta (ders saatinde de) çevrimdışıdır; sorunlu sayılmaz
  const offline = all.filter((b) => b.paired && !b.online).length;
  const locked = all.filter((b) => b.online && !b.exam && !b.unlocked).length;
  const pills: { label: string; bg: string; fg: string; border?: boolean }[] = [
    open ? { label: `${open} açık`, bg: dark ? '#166534' : '#86efac', fg: tiles.mint.fg } : null,
    exam ? { label: `${exam} sınavda`, bg: tiles.sun.bg, fg: tiles.sun.fg } : null,
    { label: `${locked} kilitli`, bg: colors.primarySoft, fg: colors.ink, border: true },
    offline ? { label: `${offline} çevrimdışı`, bg: tiles.paper.chip, fg: tiles.paper.sub } : null,
    trouble ? { label: `${trouble} sorunlu`, bg: dark ? '#7f1d1d' : '#fecaca', fg: dark ? '#fecaca' : '#991b1b' } : null,
  ].filter((x): x is { label: string; bg: string; fg: string; border?: boolean } => Boolean(x));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Akıllı tahta: ${locked} / ${all.length} kilitli${trouble ? `, ${trouble} sorunlu` : ''}`}
      onPress={() => router.push('/tahta')}
      style={({ pressed }) => ({ borderRadius: 20, padding: 14, gap: 10, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, opacity: pressed ? 0.85 : 1 })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <IconChip name="qr-code-outline" bg={tiles.lilac.bg} fg={tiles.lilac.fg} size={34} />
        <Text style={{ flex: 1, fontSize: font.base, fontWeight: '800', color: colors.ink }}>Akıllı tahta</Text>
        <Text style={{ fontSize: font.md, fontWeight: '600', color: colors.muted }}>{all.length} tahta</Text>
        <Icon name="chevron-forward" size={18} color={colors.subtle} />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {pills.map((p) => (
          <View key={p.label} style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99, backgroundColor: p.bg, borderWidth: p.border ? 1 : 0, borderColor: colors.border }}>
            <Text style={{ fontSize: font.sm, fontWeight: '800', color: p.fg }}>{p.label}</Text>
          </View>
        ))}
      </View>
    </Pressable>
  );
}
