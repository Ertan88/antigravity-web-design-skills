import { useChromeHidden } from '../scrollChrome.ts';
import { useIsFocused } from 'expo-router';
import { useContext, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, View } from 'react-native';
import { Text } from '../text.tsx';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, dark, font } from '../theme.ts';
import type { UploadProgress } from '../api.ts';
import { Icon } from './icon.tsx';
import { TabBarInset } from './shared.tsx';

/** Aç/kapa anahtarı renkleri (bütün uygulamada): açık yeşil, kapalı kırmızı; koyu temada biraz daha yumuşak tonlar */
/**
 * Açma/kapama düğmesi (her yerde bu kullanılır): açıkken yeşil, kapalıyken kırmızı. Dokununca top hemen ve yumuşakça
 * kayar, zemin rengi geçişle değişir; kayıt sunucuya giderken beklemez (değer gelince ona uyar).
 */
export function Toggle({ value, onValueChange, disabled, accessibilityLabel }: { value: boolean; onValueChange: (v: boolean) => void; disabled?: boolean; accessibilityLabel?: string }) {
  const [local, setLocal] = useState(value);
  useEffect(() => setLocal(value), [value]);
  const anim = useRef(new Animated.Value(value ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(anim, { toValue: local ? 1 : 0, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [local, anim]);
  const { trackColor } = switchColors();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: local, disabled }}
      aria-checked={local}
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      hitSlop={8}
      onPress={() => {
        setLocal(!local);
        onValueChange(!local);
      }}
      style={{ opacity: disabled ? 0.5 : 1 }}
    >
      <Animated.View style={{ width: 48, height: 28, borderRadius: 14, padding: 3, backgroundColor: anim.interpolate({ inputRange: [0, 1], outputRange: [trackColor.false, trackColor.true] }) }}>
        <Animated.View
          style={{
            width: 22,
            height: 22,
            borderRadius: 11,
            backgroundColor: '#ffffff',
            shadowColor: '#000',
            shadowOpacity: 0.18,
            shadowRadius: 2,
            shadowOffset: { width: 0, height: 1 },
            elevation: 2,
            transform: [{ translateX: anim.interpolate({ inputRange: [0, 1], outputRange: [0, 20] }) }],
          }}
        />
      </Animated.View>
    </Pressable>
  );
}

export function switchColors() {
  const on = dark ? '#22a55a' : '#16a34a';
  const off = dark ? '#c53030' : '#dc2626';
  return { trackColor: { true: on, false: off }, thumbColor: '#ffffff', ios_backgroundColor: off };
}

/**
 * Sağ alttaki "+" (ekle) düğmesi: sayfanın başında "＋ Ekle" yazılı hap; aşağı kaydırınca yazı kaybolur, yuvarlak
 * "+" olur. Alt menülü sekmede alt menünün üstünde durur; alt menü gizlenince onun boşalttığı yere iner.
 */
export function AddFab({ label = 'Ekle', onPress }: { label?: string; onPress: () => void }) {
  const tabInset = useContext(TabBarInset);
  const insets = useSafeAreaInsets();
  // Başka ekran açılırken (bu ekran arkada kalınca) düğme o anki hâlinde donar: yeni ekranın açılışı alt menüyü
  // sıfırlasa da geçiş sırasında küçük "+" birden "Hesap aç" gibi uzun hâline dönmez
  const hiddenNow = useChromeHidden();
  const focused = useIsFocused();
  const frozen = useRef(hiddenNow);
  if (focused) frozen.current = hiddenNow;
  const small = focused ? hiddenNow : frozen.current;
  const base = Math.max(insets.bottom, 8) + 14;
  const bottom = tabInset && !small ? tabInset + 4 : base;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        position: 'absolute',
        right: 18,
        bottom,
        height: small ? 52 : 54,
        minWidth: small ? 52 : undefined,
        paddingHorizontal: small ? 0 : 20,
        borderRadius: 27,
        backgroundColor: colors.primary,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        opacity: pressed ? 0.88 : 1,
        shadowColor: '#000',
        shadowOpacity: 0.28,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 6 },
        elevation: 8,
      })}
    >
      <Icon name="add" size={small ? 26 : 20} color={colors.onPrimary} />
      {!small && <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.onPrimary }}>{label}</Text>}
    </Pressable>
  );
}

/**
 * Dosya yükleme göstergesi (web paneliyle aynı): önce gerçek gönderim yüzdesi, gönderim bitince "kaydediliyor"
 * aşamasında kayan şerit (sunucunun süresi önceden bilinemez, yüzde uydurulmaz).
 */
export function UploadBar({ progress, reading = 'Kaydediliyor…' }: { progress: UploadProgress | null; reading?: string }) {
  const uploading = !progress || progress.phase === 'upload';
  const percent = progress?.phase === 'upload' ? progress.percent : 100;
  const x = useRef(new Animated.Value(0)).current;
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (uploading) return;
    x.setValue(0);
    const loop = Animated.loop(Animated.timing(x, { toValue: 1, duration: 1200, easing: Easing.inOut(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [uploading, x]);
  return (
    <View style={{ gap: 6, alignSelf: 'stretch' }} accessibilityRole="progressbar" accessibilityLabel={uploading ? `Fotoğraf gönderiliyor yüzde ${percent}` : reading}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ fontSize: font.md, fontWeight: '600', color: colors.muted }}>{uploading ? 'Fotoğraf gönderiliyor' : reading}</Text>
        {uploading && <Text style={{ fontSize: font.md, fontWeight: '700', color: colors.muted }}>%{percent}</Text>}
      </View>
      <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ height: 8, borderRadius: 4, backgroundColor: colors.border, overflow: 'hidden' }}>
        {uploading ? (
          <View style={{ height: 8, borderRadius: 4, width: `${percent}%`, backgroundColor: colors.primary }} />
        ) : (
          <Animated.View
            style={{
              height: 8,
              borderRadius: 4,
              width: width * 0.4,
              backgroundColor: colors.primary,
              transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [-width * 0.4, width] }) }],
            }}
          />
        )}
      </View>
    </View>
  );
}
