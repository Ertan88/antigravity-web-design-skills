import { useKeepAwake } from 'expo-keep-awake';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useEffect, useState, type ReactNode } from 'react';
import { Modal, Platform, Pressable, StatusBar, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from './ui.tsx';

/*
 * Pano önizlemesinin tam ekranı (tasarım B): önizlemenin köşesindeki düğmeyle ya da telefon yan çevrilince (otomatik
 * döndürme açıksa) önizleme ekranı kaplar. Uygulama dikeye kilitlidir; yalnızca önizleme ekranındayken telefonla döner.
 * Dikey kurulmuş panoda döndürme açılmaz (yan çevirmek görüntüyü küçültür); düğme önizlemeyi dikey tam ekran açar.
 * Web sürümünde yön değiştirilemez, yalnızca düğme çalışır. Kapat'a basılınca yan çevirme bu ekranda bir daha tam
 * ekranı açmaz (telefon hâlâ yan tutuluyorsa ekran yeniden açılmasın diye); ekrana yeniden girilince yine çalışır.
 * Tahta planındaki tam ekranla aynı davranır (src/boardPlan.tsx).
 */

const native = Platform.OS !== 'web';

/** Yön kilidi: hata (web, desteklemeyen cihaz) yutulur */
const orient = (lock: ScreenOrientation.OrientationLock | null) => {
  if (!native) return;
  void (lock ? ScreenOrientation.lockAsync(lock) : ScreenOrientation.unlockAsync()).catch(() => {});
};

/** enabled: önizleme hazır; portrait: pano dikey kurulmuş */
export function useFullPreview(enabled: boolean, portrait: boolean) {
  const [full, setFull] = useState<'button' | 'rotate' | null>(null);
  const [rotateOk, setRotateOk] = useState(true);
  const { width, height } = useWindowDimensions();
  const landscape = width > height;
  const rotate = enabled && rotateOk && !portrait;
  useEffect(() => {
    if (!native) return;
    if (full === 'button') orient(portrait ? ScreenOrientation.OrientationLock.PORTRAIT_UP : ScreenOrientation.OrientationLock.LANDSCAPE);
    else if (full === 'rotate' || rotate) orient(null);
    else orient(ScreenOrientation.OrientationLock.PORTRAIT_UP);
  }, [full, rotate, portrait]);
  // Ekrandan çıkınca uygulama yine dikey
  useEffect(() => () => orient(ScreenOrientation.OrientationLock.PORTRAIT_UP), []);
  useEffect(() => {
    if (!native) return;
    if (landscape && !full && rotate) setFull('rotate');
    else if (!landscape && full === 'rotate') setFull(null);
  }, [landscape, full, rotate]);
  return {
    open: full !== null,
    show: () => setFull('button'),
    close: () => {
      setRotateOk(false);
      setFull(null);
    },
  };
}

export function FullButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Tam ekran"
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => ({ position: 'absolute', top: 8, right: 8, width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.55)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.85)', opacity: pressed ? 0.7 : 1 })}
    >
      <Icon name="maximize" size={18} color="#ffffff" />
    </Pressable>
  );
}

/** Tam ekran: siyah zeminde pano oranını koruyarak ekranı kaplar, sağ üstte kapat */
export function FullPreview({ portrait, onClose, children }: { portrait: boolean; onClose: () => void; children: ReactNode }) {
  useKeepAwake('okulyayin-onizleme', { suppressDeactivateWarnings: true });
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const ratio = portrait ? 9 / 16 : 16 / 9;
  const w = Math.min(width, height * ratio);
  return (
    <Modal visible animationType="fade" statusBarTranslucent navigationBarTranslucent supportedOrientations={['portrait', 'landscape', 'landscape-left', 'landscape-right']} onRequestClose={onClose}>
      <StatusBar hidden />
      <View style={{ flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: w, height: w / ratio }}>{children}</View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tam ekranı kapat"
          hitSlop={8}
          onPress={onClose}
          style={({ pressed }) => ({ position: 'absolute', top: insets.top + 12, right: insets.right + 12, width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.55)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.5)', opacity: pressed ? 0.6 : 1 })}
        >
          <Icon name="close" size={20} color="#ffffff" />
        </Pressable>
      </View>
    </Modal>
  );
}
