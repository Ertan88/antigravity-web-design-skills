import { QueryClient, QueryClientProvider, useIsFetching } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { router, Stack, useNavigationContainerRef, useSegments } from 'expo-router';
import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/plus-jakarta-sans';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { FullscreenHost } from '../src/fullscreenHost.tsx';
import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { InAppNotices } from '../src/inAppNotice.tsx';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from '../src/auth.tsx';
import { ConfirmHost, openConfirm } from '../src/confirm.tsx';
import { SwitchingOverlay } from '../src/accountsSheet.tsx';
import { restored } from '../src/persist.ts';
import { registerForPush } from '../src/push.ts';
import { colors } from '../src/theme.ts';
import { BrandSplash, SPLASH_MIN_INTRO_MS, SPLASH_MIN_QUICK_MS, splashIntro } from '../src/BrandSplash.tsx';
import { ThemeProvider, useThemeMode } from '../src/themeMode.tsx';

/**
 * Açılış ekranının en kısa süresi (src/BrandSplash.tsx): günün ilk açılışında yayın dalgası tamamlanır, sonraki
 * açılışlarda kısa bir an. Web sürümünde (/app) logo hareketsizdir.
 */
const splashMinMs = (intro: boolean) => (Platform.OS === 'web' ? SPLASH_MIN_QUICK_MS : intro ? SPLASH_MIN_INTRO_MS : SPLASH_MIN_QUICK_MS);
/** İlk ekranın verisi bundan uzun sürerse açılış ekranı yine kapanır */
const SPLASH_MAX_MS = 3500;

// Sistemin açılış ekranı yazı tipleri yüklenene kadar kalır: marka ekranı ilk karede doğru yazı tipiyle çizilir
void SplashScreen.preventAutoHideAsync().catch(() => undefined);
// Sistem ekranı solarak kapanmaz: marka ekranı aynı renkte ve logo aynı yerde, aynı boyutta olduğu için anında geçiş
// fark edilmez.
SplashScreen.setOptions({ fade: false, duration: 0 });

/** Oturum yoksa giriş ekranına, varsa uygulamaya yönlendirir; telefon bildirimlerini kaydeder */
function Gate({ fontsReady }: { fontsReady: boolean }) {
  const auth = useAuth();
  const { status, school } = auth;
  const authRef = useRef(auth);
  authRef.current = auth;
  const theme = useThemeMode();
  const nav = useNavigationContainerRef();
  const segments = useSegments();
  const onLogin = segments[0] === 'login';
  // Hesap açma (giriş kodu ya da toplantı QR'ı) oturum açmadan kullanılır
  const onEnroll = segments[0] === 'katil';
  const afterLogin = useRef<string | null>(null);
  // Açılış ekranı en az SPLASH_MIN_MS görünür; arkada ilk ekranın verisi yüklenir (sonra yuvarlak simge görünmesin)
  const fetching = useIsFetching();
  const [minDone, setMinDone] = useState(false);
  const [maxDone, setMaxDone] = useState(false);
  const [splashHidden, setSplashHidden] = useState(false);
  // Süre, marka ekranı (ve animasyonu) yazı tipleri yüklenince başladığı için o andan sayılır
  useEffect(() => {
    if (!fontsReady) return;
    let a: ReturnType<typeof setTimeout> | undefined;
    let alive = true;
    void splashIntro.then((intro) => {
      if (alive) a = setTimeout(() => setMinDone(true), splashMinMs(intro));
    });
    const b = setTimeout(() => setMaxDone(true), SPLASH_MAX_MS);
    return () => {
      alive = false;
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [fontsReady]);
  useEffect(() => {
    if (fontsReady) void SplashScreen.hideAsync().catch(() => undefined);
  }, [fontsReady]);
  // Saklanan veriyle açıldıysa ağ beklenmez (güncel veri arkada gelir)
  const splashFinishing = status !== 'loading' && fontsReady && minDone && (fetching === 0 || maxDone || restored);
  const hideSplash = useRef(() => setSplashHidden(true)).current;

  useEffect(() => {
    if (status === 'signedOut' && !onLogin && !onEnroll) {
      // Tahtanın karekodu kamerayla okutulup giriş yapılmamış tarayıcıda açıldıysa: girişten sonra okutma ekranı açılır
      // (karekod 30 sn'de yenilendiği için eski içerik giriş bitene kadar geçersiz olur)
      afterLogin.current = (segments as string[]).join('/') === 'tahta/ac' ? '/tahta/okut' : null;
      router.replace('/login');
    }
    // Geçici şifreyle giren kişi önce kendi şifresini belirler; uygulamanın geri kalanı ondan sonra açılır
    if (status === 'signedIn' && auth.me?.user.mustChangePassword) {
      if (segments[0] !== 'sifre-belirle') router.replace('/sifre-belirle');
      return;
    }
    if (status === 'signedIn' && (onLogin || segments[0] === 'sifre-belirle')) {
      router.replace((afterLogin.current ?? '/') as never);
      afterLogin.current = null;
    }
  }, [status, onLogin, onEnroll, segments, auth.me?.user.mustChangePassword]);

  useEffect(() => {
    if (status === 'signedIn')
      void registerForPush({ auto: true })
        .then((r) => (r === 'ok' ? authRef.current.linkOtherAccounts() : undefined))
        .catch(() => undefined);
  }, [status, school?.id]);

  // Bildirime dokununca ilgili ekran açılır (ör. onay bekleyen duyuru → Onaylar). Bildirim telefonda kayıtlı başka bir
  // hesaba aitse önce o hesaba geçilir (hızlı hesap geçişi); hesap telefondan kaldırılmışsa kısa bir uyarı çıkar.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = Notifications.addNotificationResponseReceivedListener((r) => {
      const data = r.notification.request.content.data as { url?: string; userId?: string } | undefined;
      const a = authRef.current;
      const open = () => {
        if (data?.url) router.push(data.url as never);
      };
      if (data?.userId && a.me && data.userId !== a.me.user.id) {
        const target = a.accounts.find((x) => x.userId === data.userId);
        if (!target) {
          void openConfirm({ title: 'Bu hesap telefonda kayıtlı değil', message: 'Bildirim, bu telefondan kaldırılmış bir hesaba ait.', confirmLabel: 'Tamam', tone: 'neutral' });
          return;
        }
        void a
          .switchAccount(target.userId)
          .then(() => setTimeout(open, 900))
          .catch(() => undefined);
        return;
      }
      open();
    });
    return () => sub.remove();
  }, []);

  // Tema değişince gezinme yeniden kurulur; açık sekme ve geri yığını aynen geri yüklenir (kullanıcı yerinde kalır)
  useEffect(() => {
    const saved = theme.takeNavState();
    if (saved) setTimeout(() => nav.reset(saved), 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme.key]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <StatusBar style={theme.isDark ? 'light' : 'dark'} />
      {status !== 'loading' && fontsReady && (
        // Web sürümü (/app) bilgisayarda da açılır: ekranlar telefon genişliğinde ortada kalır, yayılmaz
        <View style={Platform.OS === 'web' ? { flex: 1, width: '100%', maxWidth: WEB_MAX_WIDTH, alignSelf: 'center' } : { flex: 1 }}>
          <Stack key={theme.key} screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: 'slide_from_right' }}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="login" />
            <Stack.Screen name="sifre-belirle" options={{ gestureEnabled: false }} />
            <Stack.Screen name="duyuru-yeni" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
            <Stack.Screen name="izin" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          </Stack>
        </View>
      )}
      {status === 'signedIn' && fontsReady && splashHidden && <InAppNotices />}
      <FullscreenHost />
      <ConfirmHost />
      <SwitchingOverlay />
      {!splashHidden &&
        (fontsReady ? (
          <BrandSplash finishing={splashFinishing} onHidden={hideSplash} />
        ) : (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: '#0E5E66' }]} />
        ))}
    </View>
  );
}

/** Bilgisayarda açılan web sürümünde içerik genişliği */
const WEB_MAX_WIDTH = 760;

export { ErrorBoundary } from '../src/errorBoundary.tsx';

export default function RootLayout() {
  // Telefonda yazı tipleri uygulamaya gömülüdür (expo-font eklentisi) ve hemen hazırdır; web'de indirilir.
  // Yazı tipi yüklenemezse (ör. bozuk dosya) uygulama sistem yazı tipiyle açılır
  const [fontsLoaded, fontError] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 10_000, gcTime: 30 * 60_000 } } }));
  return (
    // Güvenli alan ölçüleri ilk karede hazır: alt menü açılışta ya da yeniden kurulurken kaymaz
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <QueryClientProvider client={client}>
        <AuthProvider>
          <ThemeProvider>
            <Gate fontsReady={fontsLoaded || Boolean(fontError)} />
          </ThemeProvider>
        </AuthProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
