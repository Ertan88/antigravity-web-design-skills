import { useContext, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { centeredText, Text } from '../text.tsx';
import { type IconName } from '../icons.tsx';
import { colors, dark, font } from '../theme.ts';
import { Icon } from './icon.tsx';
import { heroTop, OnHero, OnBand } from './shared.tsx';
import { styles } from './styles.ts';

export function Card({ children, style, tone = 'default' }: { children: ReactNode; style?: StyleProp<ViewStyle>; tone?: 'default' | 'warning' | 'danger' | 'primary' }) {
  return <View style={[styles.card, tone === 'warning' && styles.cardWarning, tone === 'danger' && styles.cardDanger, tone === 'primary' && styles.cardPrimary, style]}>{children}</View>;
}

/** Küçük üst başlık; büyük harfe Türkçe kurala göre çevrilir (i → İ) */
export function Label({ children, color = colors.muted }: { children: ReactNode; color?: string }) {
  return <Text style={[styles.label, { color }]}>{children}</Text>;
}

export function T({ children, size = font.base, weight = '400', color = colors.ink, style, lines }: { children: ReactNode; size?: number; weight?: '400' | '500' | '600' | '700' | '800'; color?: string; style?: StyleProp<import('react-native').TextStyle>; lines?: number }) {
  return (
    <Text style={[{ fontSize: size, fontWeight: weight, color, lineHeight: Math.round(size * 1.35) }, style]} numberOfLines={lines}>
      {children}
    </Text>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <View style={styles.sectionTitle}>
      <Text style={styles.sectionTitleText} accessibilityRole="header">
        {children}
      </Text>
      {right}
    </View>
  );
}

/**
 * delete: silme ve kaldırma düğmelerinin ortak görünüşü (yumuşak kırmızı: açık kırmızı zemin, kırmızı yazı, ince
 * kırmızı çerçeve; koyu temada koyu kırmızı zemin, açık kırmızı yazı). Her silme düğmesi bunu ya da
 * DeleteIconButton'ı kullanır. danger (dolu kırmızı) yalnızca onay penceresindeki son adım gibi yerler içindir.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'delete' | 'success' | 'ghost';

export function Button({
  children,
  onPress,
  variant = 'primary',
  icon,
  loading,
  disabled,
  size = 'md',
  style,
  accessibilityLabel,
}: {
  /** Yazısız (yalnız simgeli) düğmede boş bırakılır; o zaman accessibilityLabel verilmelidir */
  children?: ReactNode;
  accessibilityLabel?: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  size?: 'sm' | 'md' | 'lg';
  style?: StyleProp<ViewStyle>;
}) {
  // Renkli başlık şeridinde ana düğme beyaz, ikincil düğme saydam
  const onHero = useContext(OnHero);
  const onBand = useContext(OnBand);
  const v = onBand && variant === 'primary' ? { bg: colors.brand, fg: dark ? '#10201f' : '#ffffff', border: colors.brand } : onHero && variant === 'primary' ? { bg: '#ffffff', fg: heroTop(), border: '#ffffff' } : onHero && variant === 'secondary' ? { bg: 'rgba(255,255,255,0.14)', fg: '#ffffff', border: 'rgba(255,255,255,0.22)' } : BUTTONS[variant];
  const h = size === 'sm' ? 40 : size === 'lg' ? 56 : 52;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: Boolean(disabled || loading), busy: Boolean(loading) }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { height: h, backgroundColor: v.bg, borderColor: v.border, opacity: disabled ? 0.45 : pressed ? 0.85 : 1 },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={v.fg} /> : icon ? <Icon name={icon} size={size === 'sm' ? 17 : 20} color={v.fg} /> : null}
      {children != null && children !== '' ? <Text style={{ color: v.fg, fontSize: size === 'sm' ? font.md : font.base, fontWeight: '700' }}>{children}</Text> : null}
    </Pressable>
  );
}

// Getter: renkler temaya göre değiştiği için her çizimde güncel değer okunur
export const BUTTONS: Record<ButtonVariant, { bg: string; fg: string; border: string }> = {
  get primary() {
    return { bg: heroTop(), fg: '#ffffff', border: heroTop() };
  },
  get secondary() {
    return { bg: colors.card, fg: colors.ink, border: colors.borderStrong };
  },
  get danger() {
    return { bg: '#e11d48', fg: '#fff', border: '#e11d48' };
  },
  get delete() {
    return { bg: colors.dangerSoft, fg: colors.danger, border: colors.dangerBorder };
  },
  get success() {
    return { bg: colors.success, fg: dark ? '#0f0e0d' : '#fff', border: colors.success };
  },
  get ghost() {
    return { bg: 'transparent', fg: colors.primary, border: 'transparent' };
  },
};

/** Satırlardaki çöp kutusu düğmesi: Button variant="delete" ile aynı yumuşak kırmızı (açık ve koyu temada) */
/**
 * Satır işlemleri (düzenle / sil) her ekranda aynı biçimdedir: 36 px yuvarlatılmış kare, yan yana; kalem gri,
 * çöp yumuşak kırmızı (web ile aynı). Tek tek boyut ve renk verilmez.
 */
export function ActionIconButton({ label, onPress, size = 36, disabled, tone }: { label: string; onPress: () => void; size?: number; disabled?: boolean; tone: 'edit' | 'delete' }) {
  const del = tone === 'delete';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.3),
        borderWidth: 1,
        borderColor: del ? colors.dangerBorder : 'transparent',
        backgroundColor: del ? colors.dangerSoft : colors.brandSoft,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
      })}
    >
      <Icon name={del ? 'trash-outline' : 'create-outline'} size={Math.round(size * 0.47)} color={del ? colors.danger : colors.brand} />
    </Pressable>
  );
}

export function DeleteIconButton(props: { label: string; onPress: () => void; size?: number; disabled?: boolean }) {
  return <ActionIconButton {...props} tone="delete" />;
}

export function EditIconButton(props: { label: string; onPress: () => void; size?: number; disabled?: boolean }) {
  return <ActionIconButton {...props} tone="edit" />;
}

/** Seçilebilir küçük düğme (şablon, süre, görünüm seçimi) */
export function Chip({ label, selected, onPress, icon, onEdit, editLabel }: { label: string; selected?: boolean; onPress?: () => void; icon?: IconName; onEdit?: () => void; editLabel?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(selected) }}
      onPress={onPress}
      style={[styles.chip, selected && styles.chipSelected, onEdit && { paddingRight: 6 }]}
    >
      {icon && <Icon name={icon} size={16} color={selected ? colors.onPrimary : colors.ink} />}
      <Text style={{ flexShrink: 1, fontSize: font.md, fontWeight: selected ? '700' : '600', color: selected ? colors.onPrimary : colors.ink }} numberOfLines={1}>
        {label}
      </Text>
      {/* Çipin içinde kalem (ör. seçili alanın adını değiştirme) */}
      {onEdit && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={editLabel ?? 'Düzenle'}
          hitSlop={8}
          onPress={onEdit}
          style={({ pressed }) => ({ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: selected ? 'rgba(255,255,255,0.22)' : colors.card, opacity: pressed ? 0.7 : 1 })}
        >
          <Icon name="create-outline" size={15} color={selected ? colors.onPrimary : colors.ink} />
        </Pressable>
      )}
    </Pressable>
  );
}

/** Birden çok seçenekten biri (ör. ekran modu): kalın çerçeveli kutular */
export function Choice<V extends string | number>({
  options,
  value,
  onChange,
  columns = 2,
}: {
  options: { value: V; label: string; description?: string }[];
  value: V;
  onChange: (v: V) => void;
  columns?: number;
}) {
  return (
    <View style={styles.choiceGrid}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            onPress={() => onChange(o.value)}
            style={[styles.choice, { width: columns === 1 ? '100%' : `${100 / columns - 2}%` }, on && styles.choiceOn]}
          >
            <Text style={{ fontSize: font.md, fontWeight: '700', color: on ? colors.primary : colors.ink }}>{o.label}</Text>
            {o.description && <Text style={{ fontSize: font.sm, color: colors.muted, marginTop: 2 }}>{o.description}</Text>}
          </Pressable>
        );
      })}
    </View>
  );
}

/** Sekme düğmeleri; `badge` verilirse yanında kırmızı sayı baloncuğu (ör. "Taslaklar 2") */
export function Segmented<V extends string>({ options, value, onChange }: { options: { value: V; label: string; badge?: number }[]; value: V; onChange: (v: V) => void }) {
  return (
    <View style={styles.segmented} accessibilityRole="tablist">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={o.badge ? `${o.label}, ${o.badge}` : o.label}
            onPress={() => onChange(o.value)}
            style={[styles.segment, on && styles.segmentOn, { flexDirection: 'row', gap: 6 }]}
          >
            <Text style={{ fontSize: font.md, fontWeight: on ? '700' : '600', color: on ? '#ffffff' : colors.muted }}>{o.label}</Text>
            {Boolean(o.badge) && (
              <View style={{ minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: '#e11d48', alignItems: 'center', justifyContent: 'center' }}>
                <Text style={[centeredText(11), { fontWeight: '800', color: '#ffffff' }]}>{o.badge}</Text>
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}
