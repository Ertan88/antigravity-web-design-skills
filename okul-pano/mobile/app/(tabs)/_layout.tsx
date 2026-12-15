import { router, Tabs, useSegments } from "expo-router";
import * as Haptics from "expo-haptics";
import { setClassNames } from "../../src/day.ts";
import { useSchoolQuery } from "../../src/data.ts";
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactElement } from "react";
import { useTabsBackGuard } from "../../src/exitGuard.ts";
import { useDutyReminders, useExamReminders, useInternshipReminderSync } from "../../src/reminders.ts";
import { useHomeWidgets } from "../../src/widget.ts";
import { useMyAlarmSync } from "../../src/alarms.ts";
import { SpecialDayPopup } from "../../src/specialDay.tsx";
import { centeredText, Text } from "../../src/text.tsx";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth, type AppRole } from "../../src/auth.tsx";
import { getBarTab, setBarTab, setTabBack, useScanButton, visibleTabs, type TabName } from "../../src/tabs.ts";
import Svg, { G, Path } from "react-native-svg";
import { api } from "../../src/api.ts";
import { lastBoard, rememberBoard } from "../../src/lastBoard.ts";
import { confirm } from "../../src/ui.tsx";
import { useAcademicCalendars, useControlCenter, useInbox } from "../../src/data.ts";
import { colors, dark, font } from "../../src/theme.ts";
import { Animated, Keyboard, Platform, Pressable, useWindowDimensions, View } from "react-native";
import { useChromeHidden } from "../../src/scrollChrome.ts";
import { Icon, TabBarInset, type IconName } from "../../src/ui.tsx";

// Sekme ekranlarında beklenmeyen bir hata olursa uygulama kapanmaz, "Yeniden dene" görünür
export { ErrorBoundary } from "../../src/errorBoundary.tsx";

const HOME_TITLE: Record<AppRole, string> = {
  platform: "Platform",
  owner: "Merkez",
  admin: "Merkez",
  editor: "İçerik",
  teacher: "Bugün",
};
const HOME_ICON: Record<AppRole, [IconName, IconName]> = {
  platform: ["grid-outline", "grid"],
  owner: ["grid-outline", "grid"],
  admin: ["grid-outline", "grid"],
  editor: ["create-outline", "create"],
  teacher: ["home-outline", "home"],
};

const BAR_HEIGHT = 66;
/** Ortadaki "Okut" düğmesinin oturduğu tümseğin yüksekliği ve düğmenin çapı */
const HUMP = 16;
const SCAN_SIZE = 60;
const SHADE = 14;

/** Menü zemini: yuvarlak kapsül; Okut düğmesi varsa ortada düğmeyi saran yumuşak tümsek */
function barPath(w: number, h: number, hump: boolean) {
  const c = w / 2;
  const r = h / 2;
  const top = HUMP;
  const bottom = HUMP + h;
  return [
    `M ${r} ${top}`,
    ...(hump ? [`L ${c - 64} ${top}`, `C ${c - 38} ${top}, ${c - 40} 0, ${c} 0`, `C ${c + 40} 0, ${c + 38} ${top}, ${c + 64} ${top}`] : []),
    `L ${w - r} ${top}`,
    `A ${r} ${r} 0 0 1 ${w - r} ${bottom}`,
    `L ${r} ${bottom}`,
    `A ${r} ${r} 0 0 1 ${r} ${top}`,
    'Z',
  ].join(' ');
}

/** Basılı tutunca: son açılan tahtayı kilitle; yoksa Tahtalar */
async function scanLongPress(schoolId: string | undefined) {
  const b = lastBoard();
  if (!b || !schoolId) return router.push('/tahta');
  if (!(await confirm({ title: `${b.name} kilitlensin mi?`, message: 'Tahta hemen kilitlenir; yeniden açmak için karekodu okutun.', confirmLabel: 'Kilitle', tone: 'neutral' }))) return;
  try {
    await api(`/api/schools/${schoolId}/boards/${b.id}/lock`, { method: 'POST', body: {} });
    rememberBoard(null);
  } catch {
    router.push('/tahta');
  }
}

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>["tabBar"]>>[0];

/**
 * Yüzer alt menü (tasarım B): ortada kapsül; seçili sekme hap içinde simge ve adıyla, diğerleri yalnızca simge.
 * Kapsül temanın renginde (açık temada beyaz, koyu temada koyu), ince çerçeve ve gölgeyle sayfadan ayrışır; Okut
 * düğmesi varsa ortası tümseklidir. Simgeye uzun basınca adı kısa süre görünür. Klavye açıkken gizlenir.
 */
/*
 * Sekme geçişinin yönü. Kütüphanenin "shift" geçişi yönü sekme sırasından seçer: Menü en sonda olduğu için Menü'den
 * açılan sekme (Gözlem, Onaylar…) soldan geliyordu, öteki sayfalar (Zil saatleri, Kadro…) sağdan. Artık:
 * - alt menüdeki düğmeyle açılan sekme kaymadan, anında görünür;
 * - öteki yollarla açılan sekme (Menü'den, ana sayfadan, bir bağlantıdan) sayfalar gibi sağdan gelir, eskisi sola gider;
 * - geri dönüşte tersi (soldan gelir, eskisi sağa gider).
 */
let tabMotion: "open" | "back" | "bar" = "open";
// Alt menüde basılan sekme. Odak bilgisi (useSegments) bir çizim geç geldiği için alt menü geçişinde görünecek sayfa
// buradan seçilir; eski sayfa aynı çizimde gizlenir, arkada izi kalmaz.
let barTarget: string | null = null;
type ShiftArgs = { current: { progress: Animated.AnimatedInterpolation<number> } };
const shiftBy = (name: string, focused: boolean) => ({ current }: ShiftArgs) => {
  if (tabMotion === "bar") return { sceneStyle: { opacity: name === barTarget ? 1 : 0 } };
  const opacity = current.progress.interpolate({ inputRange: [-1, 0, 1], outputRange: [0, 1, 0] });
  // Gelen sayfa (odakta) açılışta sağdan, geri dönüşte soldan; giden sayfa ters yöne
  const side = (tabMotion === "open" ? 50 : -50) * (focused ? 1 : -1);
  return { sceneStyle: { opacity, transform: [{ translateX: current.progress.interpolate({ inputRange: [-1, 0, 1], outputRange: [side, 0, side] }) }] } };
};

function FloatingTabBar({ state, descriptors, emitter, navigateToTab, bottom, scan, visible }: TabBarProps & { bottom: number; scan: boolean; visible: TabName[] }) {
  const { school } = useAuth();
  const [keyboard, setKeyboard] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const { width: winWidth } = useWindowDimensions();
  // Aşağı kaydırırken alt menü ekranın altına kayar, yukarı kaydırınca geri gelir
  const hidden = useChromeHidden();
  // Geri: alt menüde olmayan sayfadan (Menü'den, Merkez'den açılan) geldiği sekmeye; alt menüdeki sekmeden ana
  // ekrana; ana ekranda iki kez basınca çıkış. Hem Android geri tuşu hem başlıktaki geri düğmesi bunu kullanır.
  const homeKey = state.routes.find((r) => r.name === "index")?.key;
  const current = state.routes[state.index];
  const onHome = current?.name === "index";
  const trail = useRef<string[]>([]);
  // Alt menüdeki düğmeyle açılan sekme: geri ana ekrana. Menü'den, Merkez'den ya da bir bağlantıdan açılan sekme
  // (alt menüde de olsa): geri geldiği yere (ör. Menü → Gözlem → geri: Menü). Bkz. setBarTab (src/tabs.ts).
  useEffect(() => {
    if (!current) return;
    const t = trail.current;
    if (t[t.length - 1] !== current.key) t.push(current.key);
    // Geçiş bitince (240 ms) yön varsayılana döner; geçiş sırasında yeniden çizimde yön değişmez
    if (t.length > 20) t.splice(0, t.length - 20);
    const reset = setTimeout(() => (tabMotion = "open"), 400);
    return () => clearTimeout(reset);
  }, [current]);
  const goBack = useCallback(() => {
    tabMotion = "back";
    const t = trail.current;
    const hiddenTab = current && (!visible.includes(current.name as TabName) || getBarTab() !== current.name);
    if (hiddenTab) {
      while (t.length && t[t.length - 1] === current.key) t.pop();
      const prev = t[t.length - 1];
      if (prev && state.routes.some((r) => r.key === prev)) {
        navigateToTab(prev);
        return;
      }
    }
    if (homeKey) navigateToTab(homeKey);
  }, [current, visible, state.routes, homeKey, navigateToTab]);
  useEffect(() => {
    setTabBack(goBack);
    return () => setTabBack(null);
  }, [goBack]);
  useTabsBackGuard(onHome || !homeKey, goBack);
  const slide = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(slide, { toValue: hidden ? BAR_HEIGHT + bottom + 24 : 0, duration: 220, useNativeDriver: Platform.OS !== "web" }).start();
  }, [hidden, bottom, slide]);
  useEffect(() => {
    const a = Keyboard.addListener("keyboardDidShow", () => setKeyboard(true));
    const b = Keyboard.addListener("keyboardDidHide", () => setKeyboard(false));
    return () => {
      a.remove();
      b.remove();
    };
  }, []);
  // Sekme değişince klavye durumu yeniden okunur: klavye başka ekranda kapanıp "kapandı" olayı kaçarsa alt menü
  // hiç geri gelmiyordu
  useEffect(() => {
    setKeyboard(Keyboard.isVisible());
  }, [state.index]);
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(null), 1600);
    return () => clearTimeout(t);
  }, [hint]);
  if (keyboard) return null;
  const items = state.routes
    .map((route, index) => ({ route, index, options: descriptors[route.key]!.options }))
    // Rolde olmayan sekmeler (tabBarButton gizli) çizilmez
    .filter((x) => typeof x.options.tabBarButton !== "function");
  const barWidth = Math.min(winWidth - 28, 520);
  return (
    <Animated.View pointerEvents={hidden ? "none" : "box-none"} style={{ position: "absolute", left: 0, right: 0, bottom, alignItems: "center", transform: [{ translateY: slide }] }}>
      {hint && (
        <View style={{ marginBottom: 8, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5, backgroundColor: colors.elevated, borderWidth: 1, borderColor: colors.elevatedBorder }}>
          <Text style={{ fontSize: font.sm, fontWeight: "700", color: colors.ink }}>{hint}</Text>
        </View>
      )}
      {/* Zemin ve gölgesi çizimle: Android'de yarı saydam zemine düşen kutu gölgesi köşeli bir çerçeve gibi görünüyordu */}
      <View pointerEvents="none" style={{ position: "absolute", bottom: -SHADE, width: barWidth + SHADE * 2, height: BAR_HEIGHT + HUMP + SHADE * 2 }}>
        <Svg width={barWidth + SHADE * 2} height={BAR_HEIGHT + HUMP + SHADE * 2}>
          <G transform={`translate(${SHADE} ${SHADE})`}>
            {[18, 11, 5].map((sw) => (
              <Path key={sw} d={barPath(barWidth, BAR_HEIGHT, scan)} transform="translate(0 5)" fill="#000" fillOpacity={dark ? 0.12 : 0.025} stroke="#000" strokeOpacity={dark ? 0.12 : 0.025} strokeWidth={sw} strokeLinejoin="round" />
            ))}
            <Path d={barPath(barWidth, BAR_HEIGHT, scan)} fill={dark ? "#2b2723" : "#ffffff"} stroke={dark ? "rgba(255,255,255,0.14)" : "rgba(28,25,23,0.08)"} strokeWidth={1} />
          </G>
        </Svg>
      </View>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          width: barWidth,
          gap: 2,
          height: BAR_HEIGHT,
          paddingHorizontal: 7,
          borderRadius: BAR_HEIGHT / 2,
        }}
      >
        {items.flatMap(({ route, index, options }, i) => {
          const focused = state.index === index;
          const label = typeof options.title === "string" ? options.title : route.name;
          const badge = options.tabBarBadge;
          const color = focused ? colors.ink : colors.muted;
          const onPress = () => {
            const e = emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
            if (!focused && !e.defaultPrevented) {
              // Hafif "tık" titreşimi (web'de yok sayılır)
              if (Platform.OS !== "web") void Haptics.selectionAsync().catch(() => {});
              tabMotion = "bar";
              barTarget = route.name;
              setBarTab(route.name);
              navigateToTab(route.key);
            }
          };
          const spacer = scan && i === Math.floor(items.length / 2) ? [<View key="okut-yeri" style={{ width: SCAN_SIZE + 22 }} />] : [];
          return [
            ...spacer,
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={badge ? `${label}, ${badge}` : label}
              onPress={onPress}
              style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 3, height: BAR_HEIGHT - 8 }}
            >
              {/* Alt menü A: simge üstte (seçiliyse hafif zeminde), adı her zaman altında */}
              <View style={{ paddingHorizontal: 14, paddingVertical: 3 }}>
                {/* Seçili zemin ayrı katmanda: Android bazı cihazlarda zemin rengi olan kutunun köşesini yuvarlamıyor,
                    seçili sekme kare görünüyordu */}
                {focused && (
                  <View
                    collapsable={false}
                    pointerEvents="none"
                    style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, borderRadius: 999, overflow: "hidden", backgroundColor: colors.primarySoft }}
                  />
                )}
                {options.tabBarIcon?.({ focused, color, size: 22 })}
                {badge != null && badge !== "" && (
                  <View style={{ position: "absolute", top: -4, right: 2, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: colors.danger, alignItems: "center", justifyContent: "center" }}>
                    <Text style={{ ...centeredText(10), fontWeight: "800", color: "#fff" }}>{String(badge)}</Text>
                  </View>
                )}
              </View>
              <Text numberOfLines={1} style={{ fontSize: 10.5, fontWeight: focused ? "800" : "700", color: focused ? colors.ink : colors.muted, maxWidth: "100%" }}>
                {label}
              </Text>
            </Pressable>,
          ];
        })}
      </View>
      {scan && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Okut: tahta ya da pano karekodu"
          accessibilityHint="Basılı tutunca son açılan tahtayı kilitler"
          onPress={() => {
            if (Platform.OS !== "web") void Haptics.selectionAsync().catch(() => {});
            router.push("/tahta/okut");
          }}
          onLongPress={() => void scanLongPress(school?.id)}
          style={({ pressed }) => ({
            position: "absolute",
            bottom: BAR_HEIGHT + HUMP - SCAN_SIZE + 1,
            width: SCAN_SIZE,
            height: SCAN_SIZE,
            borderRadius: SCAN_SIZE / 2,
            backgroundColor: colors.brand,
            alignItems: "center",
            justifyContent: "center",
            transform: [{ scale: pressed ? 0.94 : 1 }],
            shadowColor: colors.brand,
            shadowOpacity: 0.55,
            shadowRadius: 14,
            shadowOffset: { width: 0, height: 6 },
            elevation: 8,
          })}
        >
          <Icon name="qr-code-outline" size={30} color={dark ? "#0b1220" : "#ffffff"} />
        </Pressable>
      )}
    </Animated.View>
  );
}

export default function TabsLayout() {
  // Odaktaki sekme adresten okunur: kütüphanenin isFocused() bilgisi geçiş anında henüz eski sekmeyi gösterir
  const segments = useSegments() as string[];
  const focusedTab = segments[0] === "(tabs)" ? (segments[1] ?? "index") : null;
  const { role, can, isManager, isTeacher, me } = useAuth();
  // Platform yöneticisi iki adımlı doğrulamayı açana kadar kurulum ekranına yönlendirilir (sunucu da platform uçlarını kapatır)
  const mfaPending = Boolean(me?.user.mfaRequired && !me.user.mfaEnabled);
  useEffect(() => {
    if (mfaPending) router.push('/hesap/dogrulama');
  }, [mfaPending]);
  // Nöbet hatırlatmaları: öğretmen kaydı olan herkesin telefonunda kurulur
  useDutyReminders(isTeacher);
  useExamReminders(isTeacher);
  // İşletme günü hatırlatmaları: yalnızca koordinatör öğretmenin telefonunda
  useInternshipReminderSync(isTeacher);
  useMyAlarmSync();
  // Ana ekran widget'ları ve uygulama simgesi kısayolları (Android)
  useHomeWidgets();
  // Telefonun alt sistem çubuğu (üç düğmeli gezinme) menünün üstüne binmesin
  const insets = useSafeAreaInsets();
  // Yüzer alt menü: kenarlardan boşluklu, yuvarlak köşeli, yarı saydam kart. Sayfalar menünün altından akar;
  // son satırlar menünün arkasında kalmasın diye Screen alta bu kadar boşluk bırakır (TabBarInset)
  const barBottom = Math.max(insets.bottom, 8) + 10;
  const barInset = BAR_HEIGHT + barBottom + 12 + HUMP;
  const center = useControlCenter(isManager && role !== "platform");
  const inbox = useInbox("unread");
  // Platform: onay bekleyen MEB takvimi sayısı Takvim simgesinde rozet olur (ana ekranda bölüm yok)
  const calendars = useAcademicCalendars();
  const calendarReview = role === "platform" ? (calendars.data ?? []).filter((c) => Boolean(c.pending) || c.status === "review").length : 0;
  const pending =
    (center.data?.pending.announcements ?? 0) +
    (center.data?.pending.leaves ?? 0);
  const scan = useScanButton();
  // Sınıf adı kuralı: okulun ana programı sınıflardan çıkar (classLabel)
  const classList = useSchoolQuery<{ name: string }[]>('classes');
  useEffect(() => {
    if (classList.data) setClassNames(classList.data.map((c) => c.name));
  }, [classList.data]);
  const visible = visibleTabs(role, can, isTeacher, scan);
  const shown = new Set(visible);
  // Rolde olmayan sekmenin yalnızca düğmesi gizlenir (href: null rotayı da kapatır; bildirimden ya da Menü'den açılamaz)
  const hide = (name: TabName) =>
    shown.has(name)
      ? {}
      : {
          tabBarButton: () => null,
          tabBarItemStyle: { display: "none" as const },
        };
  const icon = (name: IconName, active: IconName) =>
    function TabIcon({ focused, color }: { focused: boolean; color: unknown }) {
      // Seçili sekmede simge dolu, diğerlerinde ince çizgili (zemin ve renk FloatingTabBar'da)
      return <Icon name={focused ? active : name} size={22} color={typeof color === "string" ? color : colors.subtle} />;
    };
  // Sekmeler alt menüde rolün sırasıyla dizilir (önce görünenler, sonra gizli rotalar)
  const screens: Record<TabName, ReactElement> = {
    index: (
      <Tabs.Screen
        key="index"
        name="index"
        options={{
          // Kadroda olmayan, görevi de olmayan kişinin ana sayfası "Bugün" değil
          title:
            role === "teacher" && !isTeacher ? "Ana sayfa" : HOME_TITLE[role],
          tabBarIcon: icon(...HOME_ICON[role]),
        }}
      />
    ),
    okullar: (
      <Tabs.Screen
        key="okullar"
        name="okullar"
        options={{
          title: "Abonelikler",
          ...hide("okullar"),
          tabBarIcon: icon("business-outline", "business"),
        }}
      />
    ),
    takvim: (
      <Tabs.Screen
        key="takvim"
        name="takvim"
        options={{
          title: "Takvim",
          ...hide("takvim"),
          tabBarBadge: calendarReview || undefined,
          tabBarIcon: icon("calendar-outline", "calendar"),
        }}
      />
    ),
    onaylar: (
      <Tabs.Screen
        key="onaylar"
        name="onaylar"
        options={{
          title: "Onaylar",
          ...hide("onaylar"),
          tabBarIcon: icon("checkmark-done-outline", "checkmark-done"),
          tabBarBadge: pending || undefined,
        }}
      />
    ),
    duyurular: (
      <Tabs.Screen
        key="duyurular"
        name="duyurular"
        options={{
          title: "Duyurular",
          ...hide("duyurular"),
          tabBarIcon: icon("megaphone-outline", "megaphone"),
        }}
      />
    ),
    gorevlendirme: (
      <Tabs.Screen
        key="gorevlendirme"
        name="gorevlendirme"
        options={{
          title: "Görevlendirme",
          ...hide("gorevlendirme"),
          tabBarIcon: icon("people-outline", "people"),
        }}
      />
    ),
    gozlem: (
      <Tabs.Screen
        key="gozlem"
        name="gozlem"
        options={{
          title: "Gözlem",
          ...hide("gozlem"),
          tabBarIcon: icon("clipboard-outline", "clipboard"),
        }}
      />
    ),
    panolar: (
      <Tabs.Screen
        key="panolar"
        name="panolar"
        options={{
          title: "Panolar",
          ...hide("panolar"),
          tabBarIcon: icon("tv-outline", "tv"),
        }}
      />
    ),
    nobet: (
      <Tabs.Screen
        key="nobet"
        name="nobet"
        options={{
          title: role === "teacher" ? "Nöbetim" : "Nöbet",
          ...hide("nobet"),
          tabBarIcon: icon("shield-checkmark-outline", "shield-checkmark"),
        }}
      />
    ),
    program: (
      <Tabs.Screen
        key="program"
        name="program"
        options={{
          title: "Program",
          ...hide("program"),
          tabBarIcon: icon("time-outline", "time"),
        }}
      />
    ),
    izinlerim: (
      <Tabs.Screen
        key="izinlerim"
        name="izinlerim"
        options={{
          title: "İzin",
          ...hide("izinlerim"),
          tabBarIcon: icon("calendar-clear-outline", "calendar-clear"),
        }}
      />
    ),
    acil: (
      <Tabs.Screen
        key="acil"
        name="acil"
        options={{
          title: "Acil",
          ...hide("acil"),
          // Acil sekmesi her zaman kırmızı (diğer sekmelerin rengini değiştirmeden)
          tabBarIcon: ({ focused }) => (
            <Icon
              name={focused ? "warning" : "warning-outline"}
              size={24}
              color={colors.danger}
            />
          ),
          tabBarLabel: () => (
            <Text
              style={{
                fontSize: font.xs,
                fontWeight: "700",
                color: colors.danger,
                marginTop: 3,
              }}
            >
              Acil
            </Text>
          ),
        }}
      />
    ),
    kutu: (
      <Tabs.Screen
        key="kutu"
        name="kutu"
        options={{
          title: "Bildirimler",
          ...hide("kutu"),
          tabBarIcon: icon("notifications-outline", "notifications"),
          tabBarBadge: inbox.data?.unread || undefined,
        }}
      />
    ),
    profil: (
      <Tabs.Screen
        key="profil"
        name="profil"
        options={{
          // Herkeste son sekme Menü (profil, şifre, çıkış ve rolün diğer ekranları)
          title: "Menü",
          ...hide("profil"),
          tabBarIcon: icon("reorder-three-outline", "reorder-three-outline"),
        }}
      />
    ),
  };
  const order = [
    ...visible,
    ...(Object.keys(screens) as TabName[]).filter((n) => !shown.has(n)),
  ];
  return (
    <>
      {/* Geri hareketi bir önceki sekmeye döner (ör. Menü → İzinlerim → geri: Menü); varsayılan ana sayfaya atıyordu */}
      <TabBarInset.Provider value={barInset}>
      <Tabs
        backBehavior="firstRoute"
        safeAreaInsets={{ bottom: 0 }}
        tabBar={(props) => <FloatingTabBar {...props} bottom={barBottom} scan={scan} visible={visible} />}
        screenOptions={({ route }) => ({
          headerShown: false,
          sceneStyle: { backgroundColor: colors.bg },
          // Sekme değişince yeni sayfa hafifçe kayarak gelir (alt menüden açılınca anında); yön tabMotion'a göre
          // Alt menüden geçişte süre 0 ve eski sekme hemen saydam (shiftBy); "none" telefonda bir kare eski sayfayı gösteriyordu
          animation: 'shift',
          sceneStyleInterpolator: shiftBy(route.name, route.name === focusedTab),
          transitionSpec: { animation: 'timing', config: { duration: tabMotion === "bar" ? 0 : 240 } },
        })}
      >
        {order.map((n) => screens[n])}
      </Tabs>
      </TabBarInset.Provider>
      {role !== "platform" && <SpecialDayPopup />}
    </>
  );
}
