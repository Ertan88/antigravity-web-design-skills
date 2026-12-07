import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { centeredText, Text } from './text.tsx';
import { colors } from './theme.ts';

const ROW = 58;
const VISIBLE = 3;
/** Sayılar art arda birkaç kez dizilir: 23'ten sonra 00 gelir (döner sayaç); durunca ortadaki kopyaya dönülür */
const COPIES = 5;
const two = (n: number) => String(n).padStart(2, '0');

/**
 * Tek sütunlu döner sayaç: yukarı-aşağı kaydırılır, ortadaki bant seçili değerdir. Üst ve alttaki sayıya
 * dokunmak bir adım kaydırır. Ek paket gerektirmez; uygulamada ve web sürümünde aynı çalışır.
 */
function Wheel({ count, value, onChange, label }: { count: number; value: number; onChange: (v: number) => void; label: string }) {
  const ref = useRef<ComponentRef<typeof ScrollView>>(null);
  const middle = Math.floor(COPIES / 2) * count;
  const [index, setIndex] = useState(middle + value);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const last = useRef(value);
  const go = (i: number, animated: boolean) => ref.current?.scrollTo({ y: i * ROW, animated });

  // Değer dışarıdan değişince (ör. düzenlenen alarm açılınca) sayaç oraya gider
  useEffect(() => {
    if (value === last.current) return;
    last.current = value;
    setIndex(middle + value);
    go(middle + value, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  useEffect(() => () => void (settle.current && clearTimeout(settle.current)), []);

  const commit = (y: number) => {
    const i = Math.max(0, Math.min(count * COPIES - 1, Math.round(y / ROW)));
    const v = ((i % count) + count) % count;
    // Kenardaki kopyaya yaklaşıldıysa görünmeden ortadaki kopyaya dönülür
    const centred = middle + v;
    if (Math.abs(y - i * ROW) > 0.5 || i !== centred) go(i !== centred ? centred : i, false);
    setIndex(centred);
    if (v !== last.current) {
      last.current = v;
      onChange(v);
    }
  };
  const onScroll = (y: number) => {
    setIndex(Math.round(y / ROW));
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(() => commit(y), Platform.OS === 'web' ? 140 : 90);
  };
  const step = (n: number) => go(index + n, true);

  return (
    <View style={{ width: 96, height: ROW * VISIBLE }} accessible accessibilityRole="adjustable" accessibilityLabel={label} accessibilityValue={{ text: two(value) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => onChange((value + (e.nativeEvent.actionName === 'increment' ? 1 : count - 1)) % count)}
    >
      <ScrollView
        ref={ref}
        showsVerticalScrollIndicator={false}
        snapToInterval={ROW}
        decelerationRate="fast"
        scrollEventThrottle={16}
        nestedScrollEnabled
        onLayout={() => go(index, false)}
        onScroll={(e) => onScroll(e.nativeEvent.contentOffset.y)}
        contentContainerStyle={{ paddingVertical: ROW }}
      >
        {Array.from({ length: count * COPIES }, (_, i) => {
          const d = Math.abs(i - index);
          return (
            <Pressable key={i} disabled={d !== 1} onPress={() => step(i - index)} style={{ height: ROW, alignItems: 'center', justifyContent: 'center' }} importantForAccessibility="no">
              <Text style={{ ...centeredText(d === 0 ? 50 : 34), fontWeight: d === 0 ? '800' : '600', color: d === 0 ? colors.ink : colors.subtle, fontVariant: ['tabular-nums'] }}>{two(i % count)}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** Saat ve dakika sayacı ("HH:MM"): iki döner sütun, ortada seçili değerin bandı */
export function TimeWheel({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const h = Number(value.slice(0, 2)) || 0;
  const m = Number(value.slice(3, 5)) || 0;
  return (
    <View style={{ height: ROW * VISIBLE, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 18 }}>
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: ROW, height: ROW, borderRadius: 16, backgroundColor: colors.primarySoft }} />
      <Wheel count={24} value={h} label="Saat" onChange={(v) => onChange(`${two(v)}:${two(m)}`)} />
      <Text style={{ ...centeredText(44), fontWeight: '800', color: colors.ink }}>:</Text>
      <Wheel count={60} value={m} label="Dakika" onChange={(v) => onChange(`${two(h)}:${two(v)}`)} />
    </View>
  );
}
