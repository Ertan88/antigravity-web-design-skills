import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { Text } from './text.tsx';
import { font } from './theme.ts';

const ARect = Animated.createAnimatedComponent(Rect);
const ACircle = Animated.createAnimatedComponent(Circle);
const APath = Animated.createAnimatedComponent(Path);

const TEAL = '#0E5E66';
const YELLOW = '#F5B83D';
/** Ekran çerçevesinin çevresi (yuvarlak köşeli dikdörtgen, 460 × 301, köşe 62) */
const FRAME_LEN = 1420;
/**
 * Açılış ekranı en az bu kadar kalır: çerçeve çizilir, simgeler ve yazı belirir (0,9 sn), ardından sarı noktadan ilk
 * yayın dalgası baştan sona yayılır (0,8 + 1,6 sn). Animasyon yarıda kesilmeden görünsün.
 */
export const SPLASH_INTRO_MS = 2400;

/**
 * Açılış ekranı (tasarım B + A'nın çizilen çerçevesi): ekran çerçevesi çizilerek belirir, içi ve oynat simgesi gelir,
 * sarı nokta çıkar ve ondan yayın dalgaları yayılır. Çubukta ışık soldan sağa akar; yükleme sürdükçe hareket
 * kesilmez. Telefonda "animasyonları kaldır" açıksa her şey baştan yerinde, hareketsiz görünür.
 */
export function BrandSplash({ finishing, onHidden }: { finishing: boolean; onHidden: () => void }) {
  const draw = useRef(new Animated.Value(0)).current; // çerçeve: 0 → 1
  const inner = useRef(new Animated.Value(0)).current; // ekranın içi ve ayak
  const dot = useRef(new Animated.Value(0)).current; // sarı nokta
  const text = useRef(new Animated.Value(0)).current; // yazı logosu ve slogan
  const waves = [useRef(new Animated.Value(0)).current, useRef(new Animated.Value(0)).current, useRef(new Animated.Value(0)).current];
  const sweep = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const [still, setStill] = useState(false);

  useEffect(() => {
    let loops: Animated.CompositeAnimation[] = [];
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((reduce) => {
        if (!alive) return;
        // Web sürümünde (/app) svg özellikleri canlandırılamıyor: logo baştan tam görünür
        if (reduce || Platform.OS === 'web') {
          [draw, inner, dot, text].forEach((v) => v.setValue(1));
          setStill(true);
          return;
        }
        Animated.parallel([
          Animated.timing(draw, { toValue: 1, duration: 550, easing: Easing.out(Easing.cubic), useNativeDriver: false }),
          Animated.timing(inner, { toValue: 1, duration: 260, delay: 380, useNativeDriver: false }),
          Animated.timing(dot, { toValue: 1, duration: 320, delay: 560, easing: Easing.out(Easing.back(2)), useNativeDriver: false }),
          Animated.timing(text, { toValue: 1, duration: 320, delay: 450, useNativeDriver: false }),
        ]).start();
        // Yayın dalgaları: sarı nokta çıkınca sırayla, sürekli
        loops = waves.map((w, i) =>
          Animated.loop(
            Animated.sequence([
              Animated.delay(800 + i * 530),
              Animated.timing(w, { toValue: 1, duration: 1600, easing: Easing.out(Easing.quad), useNativeDriver: false }),
              Animated.timing(w, { toValue: 0, duration: 0, useNativeDriver: false }),
            ]),
          ),
        );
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

  return (
    <Animated.View style={[StyleSheet.absoluteFill, { opacity, backgroundColor: TEAL, alignItems: 'center', justifyContent: 'center', padding: 32 }]}>
      <StatusBar style="light" />
      {/* Logo (splash-icon.png ile aynı çizim, 1024'lük ölçekte) */}
      <Svg width={180} height={164} viewBox="180 190 680 620" accessible={false}>
        {!still &&
          waves.map((w, i) => (
            <ACircle key={i} cx={701} cy={353} r={waveR(w)} fill="none" stroke={YELLOW} strokeWidth={10} strokeOpacity={waveO(w)} />
          ))}
        <ARect
          x={270.5}
          y={363.5}
          width={460}
          height={301}
          rx={62}
          fill="none"
          stroke="#FFFFFF"
          strokeWidth={35}
          strokeDasharray={[FRAME_LEN, FRAME_LEN]}
          strokeDashoffset={draw.interpolate({ inputRange: [0, 1], outputRange: [FRAME_LEN, 0] })}
        />
        <ARect x={430} y={705} width={140} height={35} rx={17} fill="#FFFFFF" opacity={inner} />
        <ARect x={330} y={424} width={70} height={180} rx={25} fill="#FFFFFF" opacity={inner} />
        <ARect x={430} y={424} width={240} height={180} rx={28} fill="#FFFFFF" opacity={inner} />
        <APath d="M521 469 L596 514 L521 559 Z" fill={TEAL} opacity={dot} />
        <ACircle cx={701} cy={353} r={dot.interpolate({ inputRange: [0, 1], outputRange: [0, 70] })} fill={TEAL} />
        <ACircle cx={701} cy={353} r={dot.interpolate({ inputRange: [0, 1], outputRange: [0, 40] })} fill={YELLOW} />
      </Svg>
      <Animated.View style={{ opacity: text, alignItems: 'center', alignSelf: 'stretch' }}>
        {/* Satır yüksekliği "y" harflerinin alt uzantısına yer bırakır (dar satırda Android harfin altını keser) */}
        <Text style={{ marginTop: 4, fontSize: 44, lineHeight: 62, paddingBottom: 2, fontWeight: '800', letterSpacing: -1.6, color: '#FFFFFF', includeFontPadding: false }}>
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
    </Animated.View>
  );
}
