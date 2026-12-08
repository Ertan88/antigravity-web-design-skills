import { type ReactNode } from 'react';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from '../text.tsx';
import { type IconName } from '../icons.tsx';
import { colors, radius, tiles, type TileTone, font } from '../theme.ts';
import { Icon } from './icon.tsx';

export const BANNER_TILES = { gold: 'sun', warning: 'peach', primary: 'sky', danger: 'rose' } as const;

/** Renkli bilgi bandı (tatil, arife, uyarı): pastel zemin, solda dolu renkli simge kutusu */
export function Banner({ icon, title, text, tone = 'gold', right }: { icon: IconName; title: string; text?: string | null; tone?: 'gold' | 'warning' | 'primary' | 'danger'; right?: ReactNode }) {
  const t = tiles[BANNER_TILES[tone]];
  const iconBg = { gold: '#f59e0b', warning: '#f97316', primary: '#0284c7', danger: '#e11d48' }[tone];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: t.bg, borderRadius: radius.lg, padding: 16 }}>
      <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: iconBg, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={24} color="#fff" />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: font.lg, fontWeight: '800', color: t.fg, letterSpacing: -0.2 }}>{title}</Text>
        {text ? <Text style={{ fontSize: font.md, fontWeight: '600', color: t.sub, marginTop: 2 }}>{text}</Text> : null}
      </View>
      {right}
    </View>
  );
}

/**
 * Bento kutusu: renkli zemin, üstte simgeli küçük etiket, büyük rakam ve açıklama. Dokunulabiliyorsa sağ üstte
 * ok rozeti görünür. children rakamın altına eklenir (ör. pano listesi).
 */
export function Tile({
  tone = 'paper',
  icon,
  label,
  value,
  unit,
  caption,
  headline,
  onPress,
  children,
  style,
  big,
}: {
  tone?: TileTone;
  icon?: IconName;
  label: string;
  value?: string | number;
  unit?: string;
  caption?: string | null;
  /** Rakam yerine kısa büyük başlık (ör. sınıf adı, nöbet yeri) */
  headline?: string;
  onPress?: () => void;
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  big?: boolean;
}) {
  const t = tiles[tone];
  const body = (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingRight: onPress ? 30 : 0 }}>
        {icon && <Icon name={icon} size={16} color={t.sub} />}
        <Text style={{ fontSize: font.md, fontWeight: '700', color: t.sub, flexShrink: 1 }} numberOfLines={1}>
          {label}
        </Text>
      </View>
      {value != null && (
        <Text style={{ marginTop: 10, fontSize: big ? 46 : 38, lineHeight: big ? 50 : 42, fontWeight: '800', letterSpacing: -1.6, color: t.fg }} numberOfLines={1}>
          {value}
          {unit ? <Text style={{ fontSize: big ? 22 : font.xl, color: t.sub, letterSpacing: -0.5 }}>{unit}</Text> : null}
        </Text>
      )}
      {headline ? (
        <Text style={{ marginTop: 10, fontSize: 24, lineHeight: 28, fontWeight: '800', letterSpacing: -0.8, color: t.fg }} numberOfLines={2}>
          {headline}
        </Text>
      ) : null}
      {caption ? (
        <Text style={{ marginTop: 4, fontSize: font.md, fontWeight: '700', color: t.fg }} numberOfLines={2}>
          {caption}
        </Text>
      ) : null}
      {children}
      {onPress && (
        <View style={{ position: 'absolute', top: 14, right: 14, width: 28, height: 28, borderRadius: 14, backgroundColor: t.chip, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="arrow-forward" size={15} color={t.fg} />
        </View>
      )}
    </>
  );
  const box: StyleProp<ViewStyle> = [
    { backgroundColor: t.bg, borderRadius: radius.xl, padding: 16, minHeight: 132, overflow: 'hidden' },
    tone === 'paper' && { borderWidth: 1, borderColor: colors.border },
    style,
  ];
  return onPress ? (
    <Pressable accessibilityRole="button" accessibilityLabel={[label, value, unit, headline, caption].filter((x) => x != null && x !== '').join(' ')} onPress={onPress} style={({ pressed }) => [box, { opacity: pressed ? 0.88 : 1, transform: [{ scale: pressed ? 0.985 : 1 }] }]}>
      {body}
    </Pressable>
  ) : (
    <View style={box}>{body}</View>
  );
}

/** Bento satırı: kutuları eşit genişlikte yan yana dizer */
export function BentoRow({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: 'row', gap: 10, alignItems: 'stretch' }, style]}>{children}</View>;
}

/** Tatil günü: diğer kartlardan ayrılsın diye kendi renginde (lila), güneş simgeli */
export function HolidayCard({ label, name }: { label: string; name: string }) {
  const t = tiles.lilac;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: t.bg, borderRadius: radius.lg, padding: 16 }}>
      <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: t.chip, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="sunny" size={22} color={t.fg} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: font.md, fontWeight: '700', color: t.sub }}>{label}</Text>
        <Text style={{ fontSize: font.lg, fontWeight: '800', color: t.fg }}>{name}</Text>
        <Text style={{ fontSize: font.md, fontWeight: '600', color: t.sub }}>Tatil · nöbet yok</Text>
      </View>
    </View>
  );
}
