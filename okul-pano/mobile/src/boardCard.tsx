import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { useBoards } from './boards.tsx';
import { Text } from './text.tsx';
import { dark, tiles } from './theme.ts';

/**
 * İdarenin Merkez'indeki ET Tahta kartı (tasarım A): büyük sayıyla kilitli tahta, altında renkli haplar (açık, sınavda,
 * kilitli, sorunlu). Dokununca tahta listesi açılır. Okulda tahta yoksa görünmez.
 */
export function BoardSummaryCard() {
  const q = useBoards({ refetchInterval: 30_000 });
  const all = q.data ?? [];
  if (!all.length) return null;
  const exam = all.filter((b) => b.exam).length;
  const open = all.filter((b) => !b.exam && b.unlocked).length;
  const trouble = all.filter((b) => !b.online || b.needsSetup || b.removeRequested).length;
  const locked = all.filter((b) => !b.exam && !b.unlocked).length;
  const pills: { label: string; bg: string; fg: string }[] = [
    open ? { label: `${open} açık`, bg: dark ? '#166534' : '#86efac', fg: tiles.mint.fg } : null,
    exam ? { label: `${exam} sınavda`, bg: tiles.sun.bg, fg: tiles.sun.fg } : null,
    { label: `${locked} kilitli`, bg: tiles.paper.bg, fg: tiles.paper.fg },
    trouble ? { label: `${trouble} sorunlu`, bg: tiles.peach.bg, fg: tiles.peach.fg } : null,
  ].filter((x): x is { label: string; bg: string; fg: string } => Boolean(x));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`ET Tahta: ${locked} / ${all.length} kilitli`}
      onPress={() => router.push('/tahta')}
      style={({ pressed }) => ({ borderRadius: 22, padding: 16, gap: 8, backgroundColor: tiles.mint.bg, opacity: pressed ? 0.85 : 1 })}
    >
      <Text style={{ fontSize: 11.5, fontWeight: '800', letterSpacing: 0.5, color: tiles.mint.sub }}>ET TAHTA</Text>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: -4 }}>
        <Text style={{ fontSize: 34, fontWeight: '800', color: tiles.mint.fg }}>{locked}</Text>
        <Text style={{ fontSize: 15, fontWeight: '700', color: tiles.mint.fg }}>/ {all.length} kilitli</Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {pills.map((p) => (
          <View key={p.label} style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99, backgroundColor: p.bg }}>
            <Text style={{ fontSize: 12, fontWeight: '800', color: p.fg }}>{p.label}</Text>
          </View>
        ))}
      </View>
    </Pressable>
  );
}
