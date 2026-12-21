import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { storage } from './storage.ts';
import { Text } from './text.tsx';
import { font } from './theme.ts';

const ACircle = Animated.createAnimatedComponent(Circle);

const TEAL = '#0E5E66';
const YELLOW = '#F5B83D';
/** Sistemin açılış ekranındaki logonun boyutu (app.json › expo-splash-screen › imageWidth); marka ekranı aynısını kullanır */
const ICON = 200;
/** splash-icon.png içinde çizimin alt kenarı (1024'lük ölçekte): yazılar bunun altından başlar */
const ICON_BOTTOM = 741;

/**
 * Açılış ekranının bugünkü biçimi: günün ilk açılışında yayın dalgaları ve yazının belirmesi (kısa animasyon),
 * sonraki açılışlarda hareketsiz logo. Uygulama yüklenirken bir kez okunur.
 */
const INTRO_KEY = 'splash.introDay';
const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};
export const splashIntro: Promise<boolean> = storage
  .get(INTRO_KEY)
  .then((day) => {
    if (day === todayKey()) return false;
    void storage.set(INTRO_KEY, todayKey()).catch(() => undefined);
    return true;
  })
  .catch(() => false);

/** Açılış ekranının en kısa süresi: günün ilk açılışında bir yayın dalgası tamamlanır, sonrakilerde kısa bir an */
export const SPLASH_MIN_INTRO_MS = 1500;
export const SPLASH_MIN_QUICK_MS = 700;

/**
 * Açılış ekranı. Logo sistemin açılış ekranındakiyle aynı yerde ve boyutta, baştan tam çizili durur; böylece sistem
 * ekranından geçişte logo kaybolup yeniden çizilmez, yer değiştirmez. Günün ilk açılışında sarı noktadan yayın
 * dalgaları yayılır ve yazı belirir; sonraki açılışlarda logo hareketsizdir. Çubukta ışık soldan sağa akar. Telefonda
 * "animasyonları kaldır" açıksa ve web sürümünde her şey hareketsizdir.
 */
export function BrandSplash({ finishing, onHidden }: { finishing: boolean; onHidden: () => void }) {
  const text = useRef(new Animated.Value(0)).current; // yazı logosu ve slogan
  const waves = [useRef(new Animated.Value(0)).current, useRef(new Animated.Value(0)).current, useRef(new Animated.Value(0)).current];
  const sweep = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const [still, setStill] = useState(Platform.OS === 'web');
  const [intro, setIntro] = useState(false);

  useEffect(() => {
    let loops: Animated.CompositeAnimation[] = [];
    let alive = true;
    void Promise.all([AccessibilityInfo.isReduceMotionEnabled().catch(() => false), splashIntro]).then(([reduce, first]) => {
      if (!alive) return;
      if (reduce || Platform.OS === 'web') {
        text.setValue(1);
        setStill(true);
        return;
      }
      setIntro(first);
      if (first) {
        Animated.timing(text, { toValue: 1, duration: 320, delay: 120, useNativeDriver: true }).start();
        // Yayın dalgaları: sarı noktadan sırayla, sürekli
        loops = waves.map((w, i) =>
          Animated.loop(
            Animated.sequence([
              Animated.delay(150 + i * 530),
              Animated.timing(w, { toValue: 1, duration: 1300, easing: Easing.out(Easing.quad), useNativeDriver: false }),
              Animated.timing(w, { toValue: 0, duration: 0, useNativeDriver: false }),
            ]),
          ),
        );
      } else {
        text.setValue(1);
      }
      loops.push(Animated.loop(Animated.timing(sweep, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.quad), useNativeDriver: true })));
      loops.forEach((l) => l.start());
    });
    return () => {
      alive = false;
      loops.forEach((l) => l.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!finishing) return;
    Animated.timing(opacity, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => onHidden());
  }, [finishing, opacity, onHidden]);

  const waveR = (w: Animated.Value) => w.interpolate({ inputRange: [0, 1], outputRange: [40, 140] });
  const waveO = (w: Animated.Value) => w.interpolate({ inputRange: [0, 0.05, 1], outputRange: [0, 0.85, 0] });
  // Yazıların başladığı yer: ekranın ortasındaki logonun çiziminin hemen altı
  const textOffset = ((ICON_BOTTOM - 512) / 1024) * ICON + 14;

  return (
    <Animated.View style={[StyleSheet.absoluteFill, { opacity, backgroundColor: TEAL }]}>
      <StatusBar style="light" />
      {/* Logo: splash-icon.png ile aynı çizim ve aynı 1024'lük ölçek, ekranın tam ortasında */}
      <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]} pointerEvents="none">
        <Svg width={ICON} height={ICON} viewBox="0 0 1024 1024" accessible={false}>
          {intro &&
            !still &&
            waves.map((w, i) => <ACircle key={i} cx={701} cy={353} r={waveR(w)} fill="none" stroke={YELLOW} strokeWidth={10} strokeOpacity={waveO(w)} />)}
          <Rect x={270.5} y={363.5} width={460} height={301} rx={62} fill="none" stroke="#FFFFFF" strokeWidth={35} />
          <Rect x={430} y={705} width={140} height={35} rx={17} fill="#FFFFFF" />
          <Rect x={330} y={424} width={70} height={180} rx={25} fill="#FFFFFF" />
          <Rect x={430} y={424} width={240} height={180} rx={28} fill="#FFFFFF" />
          <Path d="M521 469 L596 514 L521 559 Z" fill={TEAL} />
          <Circle cx={701} cy={353} r={70} fill={TEAL} />
          <Circle cx={701} cy={353} r={40} fill={YELLOW} />
        </Svg>
      </View>
      <View style={{ position: 'absolute', top: '50%', marginTop: textOffset, left: 32, right: 32, alignItems: 'center' }}>
        <Animated.View style={{ opacity: text, alignItems: 'center', alignSelf: 'stretch' }}>
          {/* Satır yüksekliği "y" harflerinin alt uzantısına yer bırakır (dar satırda Android harfin altını keser) */}
          <Text style={{ fontSize: 44, lineHeight: 62, paddingBottom: 2, fontWeight: '800', letterSpacing: -1.6, color: '#FFFFFF', includeFontPadding: false }}>
            okul<Text style={{ color: YELLOW }}>yayın</Text>
          </Text>
          <Text style={{ marginTop: 8, alignSelf: 'stretch', fontSize: font.lg, fontWeight: '600', color: '#FFFFFF', opacity: 0.9, textAlign: 'center' }} numberOfLines={1} adjustsFontSizeToFit>
            Okulunuzun Her Anı, Tek Ekranda
          </Text>
        </Animated.View>
        <Text style={{ marginTop: 28, fontSize: font.md, color: '#FFFFFF', opacity: 0.75 }}>Yükleniyor…</Text>
        <View
          accessibilityRole="progressbar"
          accessibilityLabel="Yükleniyor"
          style={{ marginTop: 10, width: 220, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.18)', overflow: 'hidden' }}
        >
          <Animated.View
            style={{
              width: 77,
              height: '100%',
              borderRadius: 3,
              backgroundColor: YELLOW,
              transform: [{ translateX: still ? 71 : sweep.interpolate({ inputRange: [0, 1], outputRange: [-77, 220] }) }],
            }}
          />
        </View>
      </View>
    </Animated.View>
  );
}
