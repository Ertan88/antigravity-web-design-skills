import { errorText, maskPhone, PHONE_TEMPLATE, phoneProblem } from '@okulpano/shared';
import { useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Animated, Easing, Platform, Pressable, View, type TextInputProps } from 'react-native';
import { centeredText, Text, TextInput } from '../text.tsx';
import { type IconName } from '../icons.tsx';
import { colors, radius, tiles, type TileTone, font } from '../theme.ts';
import { Icon } from './icon.tsx';
import { FocusRevealContext, type InputRef, FieldChainContext, noopSubscribe, zero } from './shared.tsx';
import { Card, T } from './basics.tsx';
import { styles } from './styles.ts';
import { Toggle } from './controls.tsx';

/** Telefon kutusu: yazarken şablona oturur, kutudan çıkınca eksik ya da yanlış numara uyarısı verir */
export function PhoneField({ label, value, onChange, template = PHONE_TEMPLATE }: { label: string; value: string; onChange: (v: string) => void; template?: string }) {
  const [left, setLeft] = useState(false);
  return (
    <Field
      label={label}
      value={value}
      onChangeText={(v) => onChange(maskPhone(v))}
      keyboardType="phone-pad"
      autoComplete="off"
      placeholder={template}
      maxLength={30}
      error={left ? phoneProblem(value) : null}
      onFocus={() => setLeft(false)}
      onBlur={() => setLeft(true)}
    />
  );
}

export function Field({ label, error, help, ...input }: TextInputProps & { label: string; error?: string | null; help?: string }) {
  const reveal = useContext(FocusRevealContext);
  const chain = useContext(FieldChainContext);
  const ref = useRef<InputRef | null>(null);
  const id = useRef(0);
  const [focused, setFocused] = useState(false);
  // Şifre kutusunda sağda göz düğmesi: yazılanı gösterir / gizler
  const secret = Boolean(input.secureTextEntry);
  const [shown, setShown] = useState(false);
  // Çok satırlı ve kapalı kutular sıraya girmez (Enter alt satıra geçer / yazılamaz)
  const skip = Boolean(input.multiline) || input.editable === false;
  useEffect(() => {
    if (!chain) return;
    id.current = chain.register(ref, skip);
    return () => chain.unregister(id.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chain]);
  useEffect(() => {
    chain?.setSkip(id.current, skip);
  }, [chain, skip]);
  // Sıra değişince (kutu eklendi / kalktı / yer değiştirdi) klavye tuşu yeniden belirlenir
  useSyncExternalStore(chain?.subscribe ?? noopSubscribe, chain?.snapshot ?? zero);
  const next = chain && !skip ? chain.next(id.current) : null;
  // Ekran kendi tuşunu belirlediyse (ör. giriş ekranında "Git") ona dokunulmaz
  const own = input.returnKeyType !== undefined || input.onSubmitEditing !== undefined;
  const chained = !own && !skip && chain !== null;
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.fieldLabel}>{label}</Text>
      {/* Kutu yuvarlak köşelerle kırpılır: sistemin doldurma / seçim zemini köşelerden taşmaz */}
      <View style={{ borderRadius: radius.md, overflow: 'hidden' }}>
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          placeholderTextColor={colors.subtle}
          {...(chained ? { returnKeyType: next ? 'next' : 'done', submitBehavior: next ? 'submit' : 'blurAndSubmit' } : {})}
          {...input}
          onLayout={(e) => {
            input.onLayout?.(e);
            chain?.measure(id.current);
          }}
          onFocus={(e) => {
            input.onFocus?.(e);
            setFocused(true);
            chain?.measure(id.current);
            // "İleri" ile gelindiğinde klavye zaten açıktır: kutu klavyenin altında kalmasın
            reveal?.();
          }}
          onBlur={(e) => {
            input.onBlur?.(e);
            setFocused(false);
          }}
          onSubmitEditing={(e) => {
            input.onSubmitEditing?.(e);
            if (chained && next) next.ref.current?.focus();
          }}
          style={[
            styles.input,
            input.multiline && { height: undefined, minHeight: 92, paddingTop: 12, textAlignVertical: 'top' },
            // Yazılan kutu belli olsun: kalın, vurgu renginde çerçeve (kalınlık farkı iç boşluktan düşülür)
            focused && { borderWidth: 2, borderColor: colors.info, paddingHorizontal: 15 },
            // Web'de tarayıcının kendi odak çizgisi bu çerçevenin üstüne binmesin
            Platform.OS === 'web' && ({ outlineStyle: 'none' } as object),
            error ? { borderColor: colors.danger } : null,
            secret && { paddingRight: 52 },
            input.style,
          ]}
          secureTextEntry={secret && !shown}
        />
        {secret && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={shown ? 'Şifreyi gizle' : 'Şifreyi göster'}
            onPress={() => setShown((v) => !v)}
            hitSlop={6}
            style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 48, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon name={shown ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.muted} />
          </Pressable>
        )}
      </View>
      {error ? <Text style={{ color: colors.danger, fontSize: font.md }}>{error}</Text> : help ? <Text style={{ color: colors.faint, fontSize: font.sm }}>{help}</Text> : null}
    </View>
  );
}

export function ToggleRow({ label, description, value, onChange }: { label: string; description?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.row}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: font.base, fontWeight: '600', color: colors.ink }}>{label}</Text>
        {description && <Text style={{ fontSize: font.sm, color: colors.muted, marginTop: 2 }}>{description}</Text>}
      </View>
      <Toggle value={value} onValueChange={onChange} accessibilityLabel={label} />
    </View>
  );
}

/** Dokunulabilir liste satırı (sağda ok) */
export function ListRow({
  title,
  subtitle,
  icon,
  tile,
  iconTone = 'primary',
  right,
  onPress,
  last,
  small,
}: {
  title: string;
  subtitle?: string | null;
  /** Menü'de: yazı biraz küçük */
  small?: boolean;
  icon?: IconName;
  /** Renkli simge kutusu (zemini bento kutusu tonunda) */
  tile?: { icon: IconName; tone: TileTone };
  iconTone?: 'primary' | 'warning' | 'danger' | 'gold' | 'muted';
  right?: ReactNode;
  onPress?: () => void;
  last?: boolean;
}) {
  const tone = ICON_TONES[iconTone];
  const content = (
    <View style={[styles.listRow, !last && styles.listRowBorder]}>
      {tile ? (
        <View style={[styles.iconBox, { backgroundColor: tiles[tile.tone].bg }]}>
          <Icon name={tile.icon} size={21} color={tiles[tile.tone].fg} />
        </View>
      ) : icon ? (
        <View style={[styles.iconBox, { backgroundColor: tone.bg }]}>
          <Icon name={icon} size={20} color={tone.fg} />
        </View>
      ) : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: small ? font.md : font.base, fontWeight: '700', color: colors.ink, letterSpacing: -0.1 }} numberOfLines={2}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={{ fontSize: font.md, color: colors.muted, marginTop: 1 }} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
      {onPress && <Icon name="chevron-forward" size={18} color={colors.faint} />}
    </View>
  );
  return onPress ? (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
      {content}
    </Pressable>
  ) : (
    content
  );
}

/** Liste simgelerinin pastel kutuları (bento kutularıyla aynı aile) */
export const ICON_TONES = {
  get primary() {
    return { bg: colors.infoSoft, fg: colors.info };
  },
  get warning() {
    return { bg: colors.warningSoft, fg: colors.warning };
  },
  get danger() {
    return { bg: colors.dangerSoft, fg: colors.danger };
  },
  get gold() {
    return { bg: colors.goldSoft, fg: colors.gold };
  },
  get muted() {
    return { bg: colors.primarySoft, fg: colors.muted };
  },
};

export function Badge({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'success' | 'warning' | 'danger' | 'primary' }) {
  const t = { muted: [colors.primarySoft, colors.muted], success: [colors.successSoft, colors.success], warning: [colors.warningSoft, colors.warning], danger: [colors.dangerSoft, colors.danger], primary: [colors.infoSoft, colors.info] }[tone];
  return (
    <View style={{ backgroundColor: t[0], borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4, alignSelf: 'flex-start' }}>
      <Text style={[centeredText(12), { color: t[1], fontWeight: '700' }]}>{children}</Text>
    </View>
  );
}

export function Empty({ icon = 'checkmark-circle-outline', title, text }: { icon?: IconName; title: string; text?: string }) {
  return (
    <View style={{ alignItems: 'center', paddingVertical: 28, gap: 8 }}>
      <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginBottom: 4 }}>
        <Icon name={icon} size={30} color={colors.faint} />
      </View>
      <Text style={{ fontSize: font.lg, fontWeight: '700', color: colors.ink, textAlign: 'center' }}>{title}</Text>
      {text && <Text style={{ fontSize: font.md, color: colors.muted, textAlign: 'center', maxWidth: 300 }}>{text}</Text>}
    </View>
  );
}

/** Belirsiz süreli ilerleme çubuğu: bir parça soldan sağa akar */
export function ProgressBar({ color = colors.ink, track = colors.border, width = 220 }: { color?: string; track?: string; width?: number }) {
  const x = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(x, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [x]);
  const segment = width * 0.4;
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel="Yükleniyor"
      style={{ width, height: 6, borderRadius: 3, backgroundColor: track, overflow: 'hidden' }}
    >
      <Animated.View
        style={{
          width: segment,
          height: '100%',
          borderRadius: 3,
          backgroundColor: color,
          transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [-segment, width] }) }],
        }}
      />
    </View>
  );
}

/**
 * Veri yüklenirken: kısa yüklemelerde hiçbir şey görünmez (göz kırpması olmasın); uzarsa ekranın ortasında ince
 * ilerleme çubuğu belirir.
 */
export function Loading() {
  const [show, setShow] = useState(false);
  const [slow, setSlow] = useState(false);
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const t = setTimeout(() => {
      setShow(true);
      Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: true }).start();
    }, 450);
    // Sunucu uykudan uyanıyorsa ilk yanıt yarım dakikayı bulabilir: kullanıcı neden beklediğini bilsin
    const s = setTimeout(() => setSlow(true), 6000);
    return () => {
      clearTimeout(t);
      clearTimeout(s);
    };
  }, [opacity]);
  return (
    <View style={{ flex: 1, minHeight: 240, alignItems: 'center', justifyContent: 'center', paddingBottom: 48 }}>
      {show && (
        <Animated.View style={{ opacity, alignItems: 'center', gap: 14 }}>
          <ProgressBar width={140} />
          {slow && (
            <Text style={{ fontSize: font.md, color: colors.muted, textAlign: 'center', maxWidth: 260 }}>
              Sunucu uyanıyor, ilk açılış biraz sürebilir…
            </Text>
          )}
        </Animated.View>
      )}
    </View>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <Card tone="danger">
      <T color={colors.danger} weight="600">
        {errorText(error, 'Bir hata oluştu')}
      </T>
    </Card>
  );
}
