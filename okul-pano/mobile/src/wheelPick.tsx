import { memo, useCallback, useEffect, useRef } from 'react';
import { Animated, FlatList, Platform, Pressable, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { centeredText, fontFor, Text } from './text.tsx';
import { colors } from './theme.ts';
import { NativeTimeWheel } from '../modules/duty-alarm/index.ts';

const ROW = 58;
const VISIBLE = 3;
/** Sayılar art arda birkaç kez dizilir: 23'ten sonra 00 gelir (döner sayaç); durunca ortadaki kopyaya dönülür */
const COPIES = 3;
const two = (n: number) => String(n).padStart(2, '0');

/**
 * Tek sütunlu döner sayaç: yukarı-aşağı kaydırılır, ortadaki bant seçili değerdir. Üst ve alttaki sayıya
 * dokunmak bir adım kaydırır. Ek paket gerektirmez; uygulamada ve web sürümünde aynı çalışır.
 *
 * Akıcılık: satırlar sanal listede (FlatList) yalnızca görünen çevresi kadar kurulur; dakika sütununun 180 satırı
 * birden çizilmez. Sütun, değeri değişince yeniden çizilmez (memo); seçim üst bileşene yalnızca durunca bildirilir.
 */
const Wheel = memo(function Wheel({ count, value, onChange, label }: { count: number; value: number; onChange: (v: number) => void; label: string }) {
  const ref = useRef<FlatList<number>>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const middle = Math.floor(COPIES / 2) * count;
  // Kaydırma konumu yerel sürücüde izlenir: sayılar kaydırırken yeniden çizilmez, yalnızca büyüyüp soluklaşır
  const y = useRef(new Animated.Value((middle + value) * ROW)).current;
  const pos = useRef((middle + value) * ROW);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const last = useRef(value);
  const go = (i: number, animated: boolean) => ref.current?.scrollToOffset({ offset: i * ROW, animated });

  // Değer dışarıdan değişince (ör. düzenlenen alarm açılınca) sayaç oraya gider
  useEffect(() => {
    if (value === last.current) return;
    last.current = value;
    go(middle + value, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  useEffect(() => () => void (settle.current && clearTimeout(settle.current)), []);

  const commit = () => {
    if (settle.current) clearTimeout(settle.current);
    settle.current = null;
    const i = Math.max(0, Math.min(count * COPIES - 1, Math.round(pos.current / ROW)));
    const v = ((i % count) + count) % count;
    // Kenardaki kopyaya gelindiyse görünmeden ortadaki kopyaya dönülür (aynı sayı olduğu için fark edilmez)
    if (i !== middle + v) go(middle + v, false);
    else if (Math.abs(pos.current - i * ROW) > 1) go(i, true);
    if (v !== last.current) {
      last.current = v;
      onChangeRef.current(v);
    }
  };
  const later = (ms: number) => {
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(commit, ms);
  };

  return (
    <View style={{ width: 96, height: ROW * VISIBLE }} accessible accessibilityRole="adjustable" accessibilityLabel={label} accessibilityValue={{ text: two(value) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => onChange((value + (e.nativeEvent.actionName === 'increment' ? 1 : count - 1)) % count)}
    >
      <Animated.FlatList
        ref={ref}
        data={DATA[count]}
        keyExtractor={(i: number) => String(i)}
        getItemLayout={(_: unknown, i: number) => ({ length: ROW, offset: ROW + i * ROW, index: i })}
        initialNumToRender={VISIBLE + 4}
        maxToRenderPerBatch={8}
        windowSize={5}
        removeClippedSubviews={Platform.OS === 'android'}
        showsVerticalScrollIndicator={false}
        snapToInterval={ROW}
        decelerationRate="fast"
        scrollEventThrottle={16}
        nestedScrollEnabled
        contentOffset={{ x: 0, y: (middle + value) * ROW }}
        onLayout={() => go(Math.round(pos.current / ROW), false)}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y } } }], {
          useNativeDriver: Platform.OS !== 'web',
          listener: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
            pos.current = e.nativeEvent.contentOffset.y;
            // Web'de kaydırma bitişi olayı yok: kaydırma durunca seçilir
            if (Platform.OS === 'web') later(150);
          },
        })}
        // Parmak kalkınca savrulma başlamazsa kısa süre sonra, savrulma bitince hemen seçilir
        onScrollEndDrag={() => later(220)}
        onMomentumScrollBegin={() => settle.current && clearTimeout(settle.current)}
        onMomentumScrollEnd={commit}
        ListHeaderComponent={<View style={{ height: ROW }} />}
        ListFooterComponent={<View style={{ height: ROW }} />}
        renderItem={({ item: i }: { item: number }) => <Cell i={i} count={count} y={y} onPress={() => Math.abs(i - Math.round(pos.current / ROW)) === 1 && go(i, true)} />}
      />
    </View>
  );
});

/** Satır numaraları (sütun başına bir kez kurulur) */
const DATA: Record<number, number[]> = {
  24: Array.from({ length: 24 * COPIES }, (_, i) => i),
  60: Array.from({ length: 60 * COPIES }, (_, i) => i),
};

/** Tek satır: ortaya yaklaştıkça büyür ve belirginleşir (yerel sürücüde, kaydırırken yeniden çizilmez) */
const Cell = memo(function Cell({ i, count, y, onPress }: { i: number; count: number; y: Animated.Value; onPress: () => void }) {
  const at = i * ROW;
  const range = [at - ROW * 1.5, at - ROW, at, at + ROW, at + ROW * 1.5];
  const scale = y.interpolate({ inputRange: range, outputRange: [0.55, 0.68, 1, 0.68, 0.55], extrapolate: 'clamp' });
  const opacity = y.interpolate({ inputRange: range, outputRange: [0, 0.4, 1, 0.4, 0], extrapolate: 'clamp' });
  return (
    <Pressable onPress={onPress} style={{ height: ROW, alignItems: 'center', justifyContent: 'center' }} importantForAccessibility="no">
      <Animated.Text style={{ ...centeredText(50), fontFamily: fontFor('800'), color: colors.ink, fontVariant: ['tabular-nums'], opacity, transform: [{ scale }] }}>{two(i % count)}</Animated.Text>
    </Pressable>
  );
}, (a, b) => a.i === b.i && a.count === b.count && a.y === b.y);

/** Saat ve dakika sayacı ("HH:MM"): iki döner sütun, ortada seçili değerin bandı */
export function TimeWheel({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  // Android uygulamasında telefonun kendi çarkı: kaydırma tamamen yerelde, takılmaz
  if (NativeTimeWheel) return <NativeWheel value={value} onChange={onChange} />;
  return <JsTimeWheel value={value} onChange={onChange} />;
}

function NativeWheel({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const Wheel = NativeTimeWheel!;
  const h = Number(value.slice(0, 2)) || 0;
  const m = Number(value.slice(3, 5)) || 0;
  return (
    <View style={{ height: ROW * VISIBLE, justifyContent: 'center' }} accessibilityLabel={`Saat ${two(h)}:${two(m)}`}>
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: ROW, height: ROW, borderRadius: 16, backgroundColor: colors.primarySoft }} />
      <Wheel style={{ height: ROW * VISIBLE, alignSelf: 'stretch' }} hour={h} minute={m} color={colors.ink} onTimeChange={(e) => onChange(`${two(e.nativeEvent.hour)}:${two(e.nativeEvent.minute)}`)} />
    </View>
  );
}

function JsTimeWheel({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const h = Number(value.slice(0, 2)) || 0;
  const m = Number(value.slice(3, 5)) || 0;
  // Güncel değer ref'te: sütunlara her seferinde aynı işlev verilir, birinin değişmesi ötekini yeniden çizmez
  const cur = useRef({ h, m, onChange });
  cur.current = { h, m, onChange };
  const setH = useCallback((v: number) => cur.current.onChange(`${two(v)}:${two(cur.current.m)}`), []);
  const setM = useCallback((v: number) => cur.current.onChange(`${two(cur.current.h)}:${two(v)}`), []);
  return (
    <View style={{ height: ROW * VISIBLE, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 18 }}>
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: ROW, height: ROW, borderRadius: 16, backgroundColor: colors.primarySoft }} />
      <Wheel count={24} value={h} label="Saat" onChange={setH} />
      <Text style={{ ...centeredText(44), fontWeight: '800', color: colors.ink }}>:</Text>
      <Wheel count={60} value={m} label="Dakika" onChange={setM} />
    </View>
  );
}
