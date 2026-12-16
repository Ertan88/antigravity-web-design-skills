import { errorText } from '@okulpano/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Pressable, StatusBar, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { api } from '../../src/api.ts';
import { useAuth, useSchoolPath } from '../../src/auth.tsx';
import { type ScanResult } from '../../src/boards.tsx';
import { setLastResult } from '../../src/lastBoard.ts';
import { codeFromQr } from '../../src/pair.tsx';
import { Sheet } from '../../src/sheet.tsx';
import { centeredText, Text, TextInput } from '../../src/text.tsx';
import { colors, font } from '../../src/theme.ts';
import { Button, Card, Empty, Icon, Screen, T, type IconName } from '../../src/ui.tsx';
import { prepareWebScanner } from '../../src/webScanner.ts';

prepareWebScanner();

// Okuma ekranı her temada koyudur (kamera görüntüsü öne çıksın)
const BG = '#05080f';
const DIM = 'rgba(5,8,15,0.72)';
const LINE = '#2f6bff';
const GOLD = '#f5b83d';

/**
 * Tahtadaki karekodu okut: koyu tam ekran, köşeleri belirgin çerçeve, mavi tarama çizgisi; altta bilgi kutusu,
 * "Flaş" ve "Sayıyı yaz" (kamera okumazsa kilit ekranındaki 6 haneli sayı). Yetki sunucuda denetlenir, tahta anında
 * açılır (internet yoksa kod verilir). Pano ve tahta bağlama karekodları da burada okunur.
 */
export default function TahtaOkut() {
  const [permission, requestPermission] = useCameraPermissions();
  const path = useSchoolPath('boards/scan');
  const codePath = useSchoolPath('boards/scan-code');
  const { school, can } = useAuth();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [torch, setTorch] = useState(false);
  const [typing, setTyping] = useState(false);
  const done = useRef(false);
  const failed = useRef<string | null>(null);

  const finish = async (r: ScanResult) => {
    if ('setup' in r) return router.replace(`/tahta/kurulum?id=${r.boardId}`);
    // Sonuç tahta kontrol ekranında gösterilir (internetsiz kod ya da açılmama nedeni)
    setLastResult(r);
    router.replace(`/tahta/${r.boardId}`);
    await qc.invalidateQueries({ queryKey: [school?.id, 'boards'] });
  };

  const scan = async (text: string) => {
    if (done.current || typing) return;
    // Tek okuyucu: pano eşleştirme karekodu panoyu bağlar (Ekranlar yetkisiyle)
    const pano = codeFromQr(text);
    if (pano && !text.includes('/tahta#')) {
      if (!can('screens.manage')) return setError('Pano bağlamayı idare yapar.');
      done.current = true;
      return router.replace(`/eslestir/${pano}`);
    }
    // Tahtayı okula bağlama karekodu: idare sınıfı ve katı seçer
    const bind = /\/tahta-bagla#([A-Z0-9]{6})/i.exec(text);
    if (bind) {
      if (!school?.boardManager) return setError('Tahtayı okula idare ve tahta sorumluları bağlar.');
      done.current = true;
      return router.replace(`/tahta/bagla?kod=${bind[1]!.toUpperCase()}`);
    }
    if (!text.includes('/tahta#')) return setError('Bu karekod bir Okul Yayın tahtasına ya da panosuna ait değil.');
    // Reddedilen karekod kamera önünde durdukça sunucuya yeniden gönderilmez; tahtadaki yeni karekod (30 sn) okunur
    if (failed.current === text) return;
    done.current = true;
    setBusy(true);
    setError(null);
    try {
      await finish(await api<ScanResult>(path, { method: 'POST', body: { text } }));
    } catch (e) {
      setError(errorText(e, 'Okunamadı'));
      failed.current = text;
      done.current = false;
    } finally {
      setBusy(false);
    }
  };

  /** "Sayıyı yaz": kilit ekranındaki sayıyla açma; hata alt sayfada gösterilir */
  const sendCode = async (code: string): Promise<string | null> => {
    done.current = true;
    try {
      await finish(await api<ScanResult>(codePath, { method: 'POST', body: { code } }));
      return null;
    } catch (e) {
      done.current = false;
      return errorText(e, 'Açılmadı');
    }
  };

  if (!permission)
    return (
      <Screen back title="Tahtayı aç">
        {null}
      </Screen>
    );
  if (!permission.granted)
    return (
      <Screen back title="Tahtayı aç">
        <Card style={{ gap: 12 }}>
          <Empty icon="camera-outline" title="Kamera izni gerekli" text="Tahtadaki karekodu okutmak için kameraya izin verin." />
          <Button icon="camera-outline" onPress={() => void requestPermission()}>
            Kameraya izin ver
          </Button>
          <Button variant="secondary" icon="keypad-outline" onPress={() => setTyping(true)}>
            Sayıyı yaz
          </Button>
        </Card>
        <CodeSheet open={typing} onClose={() => setTyping(false)} onSend={sendCode} />
      </Screen>
    );

  return (
    <View style={{ flex: 1, backgroundColor: BG }}>
      <StatusBar barStyle="light-content" />
      <CameraView
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        facing="back"
        enableTorch={torch}
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={({ data }) => void scan(data)}
      />
      <ScanFrame />
      <SafeAreaView style={{ flex: 1 }} edges={['top', 'bottom', 'left', 'right']} pointerEvents="box-none">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18, paddingHorizontal: 16, paddingVertical: 12, backgroundColor: BG }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Geri" hitSlop={10} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
            <Icon name="arrow-back" size={26} color="#fff" />
          </Pressable>
          <Text style={{ fontSize: 22, fontWeight: '800', color: '#fff' }}>Tahtayı aç</Text>
        </View>
        <View style={{ flex: 1 }} pointerEvents="none" />
        <View style={{ paddingHorizontal: 20, paddingBottom: 18, gap: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 16, borderRadius: 20, backgroundColor: 'rgba(12,17,30,0.92)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)' }}>
            {busy ? <ActivityIndicator color={GOLD} /> : <Icon name={error ? 'warning-outline' : 'qr-code-outline'} size={24} color={error ? '#fb7185' : GOLD} />}
            <Text style={{ flex: 1, textAlign: 'center', fontSize: font.base, fontWeight: '700', lineHeight: 21, color: error ? '#fecdd3' : '#fff' }}>
              {busy ? 'Tahta açılıyor…' : (error ?? 'Tahtanın kilit ekranındaki karekodu çerçeveye getirin')}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 12 }}>
            <DarkPill icon={torch ? 'bolt' : 'bolt-off'} label="Flaş" on={torch} onPress={() => setTorch(!torch)} />
            <DarkPill icon="keypad-outline" label="Sayıyı yaz" onPress={() => setTyping(true)} />
          </View>
        </View>
      </SafeAreaView>
      <CodeSheet open={typing} onClose={() => setTyping(false)} onSend={sendCode} />
    </View>
  );
}

/** Ortadaki kare çerçeve: dışı karartılır, köşeleri beyaz ve yuvarlak, içinde aşağı-yukarı giden mavi çizgi */
function ScanFrame() {
  const { width, height } = useWindowDimensions();
  const size = Math.min(width * 0.72, height * 0.42, 340);
  const top = (height - size) / 2 - 20;
  const left = (width - size) / 2;
  const y = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(y, { toValue: 1, duration: 1800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(y, { toValue: 0, duration: 1800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [y]);
  const r = 34;
  const arm = 56;
  const w = 6;
  const corner = (rot: number) => (
    <Svg width={arm + w} height={arm + w} style={{ position: 'absolute', transform: [{ rotate: `${rot}deg` }], ...(rot === 0 ? { left: -w / 2, top: -w / 2 } : rot === 90 ? { right: -w / 2, top: -w / 2 } : rot === 180 ? { right: -w / 2, bottom: -w / 2 } : { left: -w / 2, bottom: -w / 2 }) }}>
      <Path d={`M${w / 2} ${arm} V${r} A${r - w / 2} ${r - w / 2} 0 0 1 ${r} ${w / 2} H${arm}`} stroke="#fff" strokeWidth={w} strokeLinecap="round" fill="none" />
    </Svg>
  );
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
      {/* Karartma tek parça: ortadaki açıklığın köşeleri de beyaz köşelerle aynı yuvarlaklıkta (kare kenar kalmaz) */}
      <Svg width={width} height={height} style={{ position: 'absolute', top: 0, left: 0 }}>
        <Path
          d={`M0 0H${width}V${height}H0Z M${left + r} ${top} H${left + size - r} A${r} ${r} 0 0 1 ${left + size} ${top + r} V${top + size - r} A${r} ${r} 0 0 1 ${left + size - r} ${top + size} H${left + r} A${r} ${r} 0 0 1 ${left} ${top + size - r} V${top + r} A${r} ${r} 0 0 1 ${left + r} ${top} Z`}
          fill={DIM}
          fillRule="evenodd"
        />
      </Svg>
      <View style={{ position: 'absolute', top, left, width: size, height: size, borderRadius: r, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' }}>
        {corner(0)}
        {corner(90)}
        {corner(180)}
        {corner(270)}
        <Animated.View
          style={{
            position: 'absolute',
            left: size * 0.08,
            right: size * 0.08,
            top: size * 0.1,
            height: 4,
            borderRadius: 2,
            backgroundColor: LINE,
            shadowColor: LINE,
            shadowOpacity: 0.9,
            shadowRadius: 10,
            shadowOffset: { width: 0, height: 0 },
            elevation: 6,
            transform: [{ translateY: y.interpolate({ inputRange: [0, 1], outputRange: [0, size * 0.8] }) }],
          }}
        />
      </View>
    </View>
  );
}

function DarkPill({ icon, label, onPress, on }: { icon: IconName; label: string; onPress: () => void; on?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={on === undefined ? undefined : { selected: on }}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        height: 56,
        paddingHorizontal: 24,
        borderRadius: 28,
        backgroundColor: on ? 'rgba(245,184,61,0.22)' : 'rgba(255,255,255,0.12)',
        borderWidth: 1,
        borderColor: on ? GOLD : 'rgba(255,255,255,0.22)',
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Icon name={icon} size={22} color={on ? GOLD : '#fff'} />
      <Text style={{ fontSize: font.lg, fontWeight: '800', color: '#fff' }}>{label}</Text>
    </Pressable>
  );
}

/** "Sayıyı yaz": tahtanın kilit ekranında karekodun altındaki 6 haneli sayı (30 sn'de bir değişir) */
function CodeSheet({ open, onClose, onSend }: { open: boolean; onClose: () => void; onSend: (code: string) => Promise<string | null> }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setCode('');
      setError(null);
    }
  }, [open]);
  const digits = code.replace(/\D/g, '');
  const send = async () => {
    setBusy(true);
    setError(null);
    const e = await onSend(digits);
    setBusy(false);
    if (e) setError(e);
    else onClose();
  };
  return (
    <Sheet open={open} onClose={onClose}>
      <View style={{ gap: 12 }}>
        <Text style={{ fontSize: font.xl, fontWeight: '800', color: colors.ink }}>Tahtadaki sayıyı yazın</Text>
        <T size={font.md} color={colors.muted}>
          Sayı, tahtanın kilit ekranında karekodun altındadır ve 30 saniyede bir değişir.
        </T>
        <TextInput
          autoFocus
          value={code}
          onChangeText={(v) => setCode(v.replace(/[^\d ]/g, '').slice(0, 7))}
          keyboardType="number-pad"
          maxLength={7}
          placeholder="000 000"
          placeholderTextColor={colors.subtle}
          onSubmitEditing={() => digits.length === 6 && void send()}
          style={{ ...centeredText(32), fontWeight: '800', letterSpacing: 6, borderWidth: 1, borderColor: colors.border, borderRadius: 16, paddingVertical: 14, color: colors.ink, backgroundColor: colors.card }}
        />
        {error && (
          <T size={font.md} color={colors.danger} weight="600">
            {error}
          </T>
        )}
        <Button icon="lock-open-outline" loading={busy} disabled={digits.length !== 6} onPress={() => void send()}>
          Tahtayı aç
        </Button>
      </View>
    </Sheet>
  );
}
