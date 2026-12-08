import { useId, useState } from 'react';
import { View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { Text } from './text.tsx';
import { dark, font } from './theme.ts';

/** Tahta ekranlarının canlı durum kartı (tasarım A): renkli geçiş, durum etiketi, büyük saat ya da sayaç */
export function BoardHero({ pill, big, sub, tone = 'teal', center }: { pill: string; big: string; sub: string; tone?: 'teal' | 'amber' | 'slate'; center?: boolean }) {
  // Her kartın renk geçişine ayrı ad (aynı sayfada iki kart varsa biri ötekinin rengini almasın)
  const gid = `hero${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [a, b] = tone === 'amber' ? ['#7a5410', '#3b2806'] : tone === 'slate' ? ['#334155', '#1e293b'] : ['#0E5E66', '#0a3c42'];
  // Geçiş kartın gerçek ölçüsüyle çizilir: yüzdelik ölçü Android'de ilk ölçüde kalıyor, kart büyüyünce (büyük sayaç,
  // iki satırlık alt yazı) sağda ve altta renksiz alan kalıyordu. Ölçü gelene kadar düz renk zemin görünür.
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  return (
    <View
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        if (!size || Math.abs(size.w - width) > 0.5 || Math.abs(size.h - height) > 0.5) setSize({ w: width, h: height });
      }}
      style={{ borderRadius: 26, overflow: 'hidden', padding: 18, minHeight: 150, backgroundColor: b, borderWidth: dark ? 1 : 0, borderColor: 'rgba(255,255,255,0.12)', alignItems: center ? 'center' : 'stretch' }}
    >
      {size && (
      <Svg style={{ position: 'absolute', top: 0, left: 0 }} width={size.w} height={size.h}>
        <Defs>
          <LinearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={a} />
            <Stop offset="1" stopColor={b} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width={size.w} height={size.h} fill={`url(#${gid})`} />
      </Svg>
      )}
      <View style={{ position: 'absolute', right: -40, top: -40, width: 170, height: 170, borderRadius: 85, backgroundColor: 'rgba(245,184,61,0.16)' }} />
      <View style={{ alignSelf: center ? 'center' : 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99, backgroundColor: 'rgba(255,255,255,0.14)' }}>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: tone === 'slate' ? '#cbd5e1' : '#5ed499' }} />
        <Text style={{ color: '#fff', fontSize: font.xs, fontWeight: '800' }}>{pill}</Text>
      </View>
      <Text style={{ color: '#fff', fontSize: center ? 56 : 46, fontWeight: '800', marginTop: 8, fontVariant: ['tabular-nums'] }}>{big}</Text>
      <Text style={{ color: 'rgba(255,255,255,0.82)', fontSize: font.md, textAlign: center ? 'center' : 'left' }}>{sub}</Text>
    </View>
  );
}

