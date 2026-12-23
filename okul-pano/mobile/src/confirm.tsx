/**
 * Uygulamanın tek onay penceresi: alttan açılan sayfa (webdeki panelle aynı düzen). `await confirm({...})` ile
 * her yerden açılır; `<ConfirmHost />` kök düzende bir kez çizilir. Telefonun kendi uyarı kutusu kullanılmaz.
 *
 * - Ton: nötr, uyarı (turuncu), tehlike (kırmızı); simge ve renk tondan gelir.
 * - `hold`: kritik işlemlerde onay düğmesine 1,5 sn basılı tutmak gerekir; çubuk dolarken bırakılırsa boşalır.
 * - `typed`: en ağır işlerde önce sayı ya da ad yazılır (KURALLAR 3.5); yazılan tutana kadar onay düğmesi kapalıdır.
 * - `info`: soru değil bilgi (ör. "Hesaba geçilemedi"); tek düğme "Tamam" görünür.
 * - Dışarı dokunmak, geri tuşu ve Vazgeç "hayır" sayılır.
 */
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Animated, Easing, KeyboardAvoidingView, Modal, Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { IconName } from './icons.tsx';
import { Text, TextInput } from './text.tsx';
import { colors, dark, font } from './theme.ts';
import { Button, Icon } from './ui.tsx';

export type ConfirmTone = 'neutral' | 'warning' | 'danger';

export type ConfirmOptions = {
  title: string;
  /** Başlığın altındaki soluk satır (ör. okul adı) */
  subtitle?: string;
  message?: string;
  /** "Ne olur?" listesi: ok=true yeşil tik (korunan), diğerleri kırmızı çarpı */
  effects?: { text: string; ok?: boolean }[];
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
  icon?: IconName;
  hold?: boolean;
  /** Yalnızca bilgi verir: Vazgeç yoktur, tek düğme ("Tamam") pencereyi kapatır */
  info?: boolean;
  holdLabel?: string;
  /** Önce yazılacak sayı ya da ad: label "Onaylamak için 24 yazın" */
  typed?: { value: string; label: string };
};

/** Seçenekli soru (ör. duyurudan çıkarken: taslak olarak kaydet / sil / devam et) */
export type Choice<V extends string = string> = { value: V; label: string; kind: 'primary' | 'secondary' | 'delete' };

type Pending = ConfirmOptions & { choices?: Choice[]; resolve: (v: boolean | string | null) => void };

let current: Pending | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function openConfirm(options: ConfirmOptions): Promise<boolean> {
  current?.resolve(current.choices ? null : false);
  return new Promise((resolve) => {
    current = { ...options, resolve: (v) => resolve(v === true) };
    emit();
  });
}

/**
 * Birden çok seçenekli soru (alt sayfa, düğmeler alt alta, en üstte "primary"): seçilen değer döner; dışarı dokunma,
 * geri tuşu ve en alttaki vazgeç (cancelLabel) null döner. Sil seçeneği yumuşak kırmızıdır.
 */
export function openChoice<V extends string>(options: Omit<ConfirmOptions, 'confirmLabel' | 'hold' | 'holdLabel'> & { choices: Choice<V>[] }): Promise<V | null> {
  current?.resolve(current.choices ? null : false);
  return new Promise((resolve) => {
    current = { ...options, resolve: (v) => resolve(typeof v === 'string' ? (v as V) : null) };
    emit();
  });
}

function settle(ok: boolean | string) {
  const p = current;
  current = null;
  emit();
  p?.resolve(p.choices && ok === false ? null : ok);
}

function tones(tone: ConfirmTone) {
  if (tone === 'danger') return { soft: colors.dangerSoft, fg: colors.danger, solid: colors.danger, onSolid: dark ? '#1d0a10' : '#ffffff', icon: 'trash-outline' as IconName };
  if (tone === 'warning') return { soft: colors.warningSoft, fg: colors.warning, solid: colors.warning, onSolid: dark ? '#1c1206' : '#ffffff', icon: 'warning-outline' as IconName };
  return { soft: colors.primarySoft, fg: colors.ink, solid: colors.primary, onSolid: colors.onPrimary, icon: 'alert-circle-outline' as IconName };
}

const HOLD_MS = 1500;

/** Basılı tutunca soldan dolan onay düğmesi; dolunca onaylar, erken bırakılırsa boşalır */
function HoldButton({ label, tone, onDone, disabled }: { label: string; tone: ConfirmTone; onDone: () => void; disabled?: boolean }) {
  const t = tones(tone);
  const p = useRef(new Animated.Value(0)).current;
  const [w, setW] = useState(0);
  const done = useRef(false);
  const begin = () => {
    if (done.current || disabled) return;
    void Haptics.selectionAsync().catch(() => {});
    Animated.timing(p, { toValue: 1, duration: HOLD_MS, easing: Easing.linear, useNativeDriver: false }).start(({ finished }) => {
      if (!finished || done.current) return;
      done.current = true;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onDone();
    });
  };
  const end = () => {
    if (done.current) return;
    p.stopAnimation();
    Animated.timing(p, { toValue: 0, duration: 200, useNativeDriver: false }).start();
  };
  const width = p.interpolate({ inputRange: [0, 1], outputRange: [0, w] });
  const text = { fontSize: font.base, fontWeight: '800' as const };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Onaylamak için basılı tutun"
      accessibilityState={{ disabled: Boolean(disabled) }}
      onPressIn={begin}
      onPressOut={end}
      delayLongPress={HOLD_MS + 1000}
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      style={{ flex: 1, height: 52, borderRadius: 16, backgroundColor: t.soft, overflow: 'hidden', justifyContent: 'center', opacity: disabled ? 0.45 : 1 }}
    >
      <Text style={[text, { color: t.fg, textAlign: 'center' }]}>{label}</Text>
      <Animated.View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width, backgroundColor: t.solid, overflow: 'hidden' }}>
        <View style={{ width: w, height: '100%', justifyContent: 'center' }}>
          <Text style={[text, { color: t.onSolid, textAlign: 'center' }]} numberOfLines={1}>
            {label}
          </Text>
        </View>
      </Animated.View>
    </Pressable>
  );
}

export function ConfirmHost() {
  const pending = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
  const insets = useSafeAreaInsets();
  // Son içerik kapanış sırasında da görünsün (pencere boşalarak kapanmasın)
  const [shown, setShown] = useState<Pending | null>(null);
  const [typedText, setTypedText] = useState('');
  useEffect(() => {
    if (pending) setShown(pending);
    setTypedText('');
  }, [pending]);
  const o = pending ?? shown;
  if (!o) return null;
  const typedOk = !o.typed || typedText.trim().toLocaleUpperCase('tr') === o.typed.value.trim().toLocaleUpperCase('tr');

  const tone = o.tone ?? 'danger';
  const t = tones(tone);
  const label = o.confirmLabel ?? (o.info ? 'Tamam' : tone === 'danger' ? 'Sil' : 'Onayla');
  return (
    <Modal visible={Boolean(pending)} transparent animationType="slide" statusBarTranslucent onRequestClose={() => settle(false)} onDismiss={() => setShown(null)}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable accessibilityLabel={o.info ? 'Kapat' : 'Vazgeç'} onPress={() => settle(false)} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.scrim }} />
        <View
          accessibilityViewIsModal
          style={{ backgroundColor: colors.elevated, borderTopWidth: 1, borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.elevatedBorder, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingTop: 10, paddingBottom: 20 + insets.bottom }}
        >
          <View style={{ width: 40, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong, alignSelf: 'center', marginBottom: 16 }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: t.soft, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={o.icon ?? t.icon} size={24} color={t.fg} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: font.xl, fontWeight: '800', color: colors.ink }} accessibilityRole="header">
                {o.title}
              </Text>
              {o.subtitle ? <Text style={{ fontSize: font.md, color: colors.muted, marginTop: 2 }}>{o.subtitle}</Text> : null}
            </View>
          </View>
          {o.message ? <Text style={{ fontSize: font.md, lineHeight: 20, color: colors.muted, marginTop: 14 }}>{o.message}</Text> : null}
          {o.effects?.length ? (
            <View style={{ marginTop: 16, paddingTop: 16, borderTopWidth: 1, borderTopColor: colors.border, gap: 10 }}>
              {o.effects.map((e) => (
                <View key={e.text} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
                  <View
                    style={{
                      width: 20,
                      height: 20,
                      borderRadius: 10,
                      marginTop: 0,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: e.ok ? colors.successSoft : colors.dangerSoft,
                    }}
                  >
                    <Icon name={e.ok ? 'checkmark' : 'close'} size={12} strokeWidth={3} color={e.ok ? colors.success : colors.danger} />
                  </View>
                  <Text style={{ flex: 1, fontSize: font.md, lineHeight: 20, color: colors.ink }}>{e.text}</Text>
                </View>
              ))}
            </View>
          ) : null}
          {o.typed && !o.choices ? (
            <View style={{ marginTop: 18, gap: 8 }}>
              <Text style={{ fontSize: font.md, fontWeight: '700', color: colors.ink }}>{o.typed.label}</Text>
              <TextInput
                value={typedText}
                onChangeText={setTypedText}
                accessibilityLabel={o.typed.label}
                autoCorrect={false}
                autoCapitalize="none"
                keyboardType={/^\d+$/.test(o.typed.value) ? 'number-pad' : 'default'}
                placeholder={o.typed.value}
                placeholderTextColor={colors.faint}
                style={{ height: 48, borderRadius: 14, borderWidth: 1, borderColor: typedOk && typedText ? t.fg : colors.borderStrong, backgroundColor: colors.card, paddingHorizontal: 14, fontSize: font.base, color: colors.ink }}
              />
            </View>
          ) : null}
          {o.choices ? (
            <View style={{ gap: 10, marginTop: 22 }}>
              {o.choices.map((c) => (
                <Button key={c.value} variant={c.kind} size="lg" icon={c.kind === 'delete' ? 'trash-outline' : undefined} onPress={() => settle(c.value)}>
                  {c.label}
                </Button>
              ))}
              <Pressable accessibilityRole="button" onPress={() => settle(false)} style={{ alignSelf: 'center', paddingVertical: 12, paddingHorizontal: 24 }}>
                <Text style={{ fontSize: font.base, fontWeight: '700', color: colors.muted }}>{o.cancelLabel ?? 'Vazgeç'}</Text>
              </Pressable>
            </View>
          ) : (
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 22 }}>
            {o.hold || o.info ? null : (
              <Pressable
                accessibilityRole="button"
                onPress={() => settle(false)}
                style={({ pressed }) => ({ flex: 1, height: 52, borderRadius: 16, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}
              >
                <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.ink }}>{o.cancelLabel ?? 'Vazgeç'}</Text>
              </Pressable>
            )}
            {o.hold ? (
              <HoldButton key={String(pending !== null)} label={o.holdLabel ?? 'Onaylamak için basılı tutun'} tone={tone} disabled={!typedOk} onDone={() => settle(true)} />
            ) : (
              <Pressable
                accessibilityRole="button"
                onPress={() => typedOk && settle(true)}
                accessibilityState={{ disabled: !typedOk }}
                style={({ pressed }) => ({ flex: 1, height: 52, borderRadius: 16, backgroundColor: o.info ? colors.primary : t.solid, alignItems: 'center', justifyContent: 'center', opacity: !typedOk ? 0.45 : pressed ? 0.8 : 1 })}
              >
                <Text style={{ fontSize: font.base, fontWeight: '800', color: o.info ? colors.onPrimary : t.onSolid }}>{label}</Text>
              </Pressable>
            )}
          </View>
          )}
          {o.hold && !o.choices ? (
            <Pressable accessibilityRole="button" onPress={() => settle(false)} style={{ alignSelf: 'center', paddingVertical: 12, paddingHorizontal: 24, marginTop: 4 }}>
              <Text style={{ fontSize: font.base, fontWeight: '700', color: colors.muted }}>{o.cancelLabel ?? 'Vazgeç'}</Text>
            </Pressable>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
