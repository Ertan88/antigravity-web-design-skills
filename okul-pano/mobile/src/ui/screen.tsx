import { reportScroll, resetScrollChrome } from '../scrollChrome.ts';
import { router, useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useContext, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { FlatList, Keyboard, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, View, type ScrollViewProps } from 'react-native';
import { Text } from '../text.tsx';
import { type IconName } from '../icons.tsx';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { scrollMemory, scrollRestore } from '../scroll.ts';
import { colors, dark, space } from '../theme.ts';
import { goTabBack } from '../tabs.ts';
import { Icon } from './icon.tsx';
import { useScrollKey, revealFocused, FocusRevealContext, FieldChainContext, useFieldChain, TabBarInset, OnBand, type ScreenList } from './shared.tsx';
import { styles } from './styles.ts';

/**
 * Ekran iskeleti: güvenli alan, başlık (geri düğmesi isteğe bağlı), kaydırılabilir gövde ve
 * altta sabit düğme alanı. Aşağı çekince yenilenir.
 */

export function Screen<T = never>({
  title,
  subtitle,
  back,
  right,
  children,
  footer,
  refreshing,
  onRefresh,
  tone = 'default',
  scroll = true,
  onBack,
  backIcon = 'chevron-back',
  fab,
  topColor,
  list,
}: {
  list?: ScreenList<T>;
  /** Ekranın en üstünün rengi (ör. ana sayfanın renkli başlık alanı durum çubuğunun altına da uzansın) */
  topColor?: string;
  /** Geri düğmesinin simgesi (ör. seçim modunda kapatma için 'close') */
  backIcon?: IconName;
  /** Sağ alttaki ekle düğmesi (AddFab); son kartlar düğmenin altında kalmasın diye alta boşluk bırakılır */
  fab?: ReactNode;
  title?: string;
  subtitle?: ReactNode;
  back?: boolean;
  /** Geri düğmesinin işi (ör. adım adım ekranda önceki adım); verilmezse önceki ekrana döner */
  onBack?: () => void;
  right?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  tone?: 'default' | 'danger';
  scroll?: boolean;
}) {
  const bg = tone === 'danger' ? colors.dangerTint : colors.bg;
  const tabInset = useContext(TabBarInset);
  const insets = useSafeAreaInsets();
  // Kaydırma konumu saklanır; tema değişince ekran yeniden kurulduğunda aynı yere dönülür
  const path = useScrollKey();
  // Ekran açılınca ya da sekmeye geri dönülünce alt menü yeniden görünür (başka ekranda kaydırırken gizlenmiş
  // olabilir; sekmeler açık kaldığı için yalnızca ilk açılışta sıfırlamak yetmez, kısa sayfada menü hiç geri gelmezdi)
  const focused = useIsFocused();
  useEffect(() => {
    if (focused) resetScrollChrome(scrollMemory.get(path) ?? 0);
  }, [focused, path]);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const flat = useRef<FlatList<T>>(null);
  // Kaydırma alanı: düz ekranda ScrollView, uzun listede FlatList'in içindeki ScrollView
  const scrollNode = () => (list ? ((flat.current?.getNativeScrollRef() ?? null) as ComponentRef<typeof ScrollView> | null) : scroller.current);
  const viewH = useRef(0);
  const contentH = useRef(0);
  // Tema değişince ekran yeniden kurulur ve saklı konuma dönülür. İçerik birkaç adımda yerine oturur (sonradan
  // gelen veriler, üstteki kartlar); o yüzden kısa bir süre boyunca içerik her değiştiğinde konum yeniden uygulanır.
  // Böylece ekran bırakıldığı yerde kalır. Kullanıcı bu sırada kendisi kaydırırsa geri yükleme hemen biter.
  const settling = useRef(false);
  const target = useRef(0);
  if (scrollRestore.has(path) && !settling.current) {
    settling.current = true;
    target.current = scrollMemory.get(path) ?? 0;
    scrollRestore.delete(path);
  }
  const tryRestore = () => {
    if (!settling.current || !viewH.current) return;
    const max = Math.max(0, contentH.current - viewH.current);
    scrollNode()?.scrollTo({ y: Math.min(target.current, max), animated: false });
  };
  useEffect(() => {
    if (!settling.current) return;
    const t = setTimeout(() => {
      tryRestore();
      settling.current = false;
      scrollMemory.set(path, Math.min(target.current, Math.max(0, contentH.current - viewH.current)));
    }, 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- yalnızca ekran değişince; tryRestore ref okur
  }, [path]);
  // Odaktaki yazı kutusu klavyenin üstünde kalacak şekilde kaydırılır: klavye açılınca ve kutudan kutuya geçince.
  // İçerik kısaldıktan sonra ölçülür (görünen yükseklik güncellensin)
  const reveal = useCallback(() => {
    if (!scroll) return;
    setTimeout(() => revealFocused(scrollNode(), viewH.current, scrollMemory.get(path) ?? 0), 120);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scrollNode yalnızca ref okur
  }, [scroll, path]);
  useEffect(() => {
    if (!scroll) return;
    const sub = Keyboard.addListener('keyboardDidShow', reveal);
    return () => sub.remove();
  }, [scroll, reveal]);
  // Yenileme simgesi yalnızca kullanıcı aşağı çekince görünür; ekran açılırken arkada yapılan tazelemede görünmez
  const [pulled, setPulled] = useState(false);
  const sawRefresh = useRef(false);
  useEffect(() => {
    if (!pulled) return;
    if (refreshing) sawRefresh.current = true;
    else if (sawRefresh.current) setPulled(false);
    // Tazeleme hiç başlamazsa (ör. veri zaten güncel) simge kısa süre sonra kalkar
    const t = setTimeout(() => setPulled(false), 4000);
    return () => clearTimeout(t);
  }, [pulled, refreshing]);
  const pull = () => {
    sawRefresh.current = false;
    setPulled(true);
    onRefresh?.();
    setTimeout(() => !sawRefresh.current && setPulled(false), 600);
  };
  // Ana sayfa dışındaki bütün sayfalarda başlık açık petrol tonlu şeritte durur (tasarım C): sekme sayfası, alt sayfa
  // ve Menü'den açılan sayfa aynı görünür. Ana sayfanın kendi renkli alanı (topColor) ve acil durum ekranı dışında.
  const band = Boolean((title || back) && tone !== 'danger' && !topColor);
  const chain = useFieldChain(() => scrollNode()?.getInnerViewRef?.() ?? null);
  const body = (
    <FieldChainContext.Provider value={chain}>
      <FocusRevealContext.Provider value={reveal}>
        <View style={[styles.body, list && { flexGrow: 0 }]}>{children}</View>
      </FocusRevealContext.Provider>
    </FieldChainContext.Provider>
  );
  const scrollProps: ScrollViewProps = {
    showsVerticalScrollIndicator: false,
    style: { flex: 1 },
    scrollEventThrottle: 100,
    onScroll: (e) => {
      // Geri yükleme sürerken gelen kaydırma olayları (yeniden kurulumdaki 0 gibi) saklı konumu ezmesin
      if (!settling.current) scrollMemory.set(path, e.nativeEvent.contentOffset.y);
      reportScroll(e.nativeEvent.contentOffset.y);
    },
    onScrollBeginDrag: () => {
      // Kullanıcı kaydırmaya başladı: geri yükleme biter, artık onun konumu geçerli
      settling.current = false;
    },
    onMomentumScrollEnd: (e) => {
      if (!settling.current) scrollMemory.set(path, e.nativeEvent.contentOffset.y);
    },
    onScrollEndDrag: (e) => {
      if (!settling.current) scrollMemory.set(path, e.nativeEvent.contentOffset.y);
    },
    onLayout: (e) => {
      viewH.current = e.nativeEvent.layout.height;
      tryRestore();
    },
    onContentSizeChange: (_, h) => {
      contentH.current = h;
      tryRestore();
    },
    contentContainerStyle: { paddingBottom: 32 + (footer ? 0 : tabInset) + (fab ? 72 : 0), flexGrow: 1, backgroundColor: topColor ? bg : undefined },
    keyboardShouldPersistTaps: 'handled',
    refreshControl: onRefresh ? <RefreshControl refreshing={pulled} onRefresh={pull} tintColor={colors.primary} colors={[colors.primary]} /> : undefined,
  };
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: topColor ?? bg }]} edges={['left', 'right']}>
      {(title || back) && (
        <OnBand.Provider value={band}>
          {band && focused && <StatusBar style={dark ? 'light' : 'dark'} />}
          <View style={band ? { backgroundColor: colors.band, borderBottomWidth: 1, borderBottomColor: colors.bandBorder, paddingTop: insets.top } : { paddingTop: insets.top }}>
            <View style={[styles.header, band && { paddingBottom: 12 }]}>
              {back && (
                <Pressable accessibilityRole="button" accessibilityLabel={backIcon === 'close' ? 'Kapat' : 'Geri'} onPress={() => (onBack ? onBack() : tabInset > 0 && goTabBack() ? undefined : router.canGoBack() ? router.back() : router.replace('/'))} style={[styles.iconButton, band && { backgroundColor: colors.bandButton, borderColor: colors.bandBorder }]}>
                  <Icon name={backIcon} size={22} color={band ? colors.bandInk : colors.ink} />
                </Pressable>
              )}
              <View style={{ flex: 1, minWidth: 0, paddingLeft: back ? 0 : space.xs }}>
                {title && (
                  <Text style={[back ? styles.titleSmall : styles.title, band && { color: colors.bandInk }]} numberOfLines={1} accessibilityRole="header">
                    {title}
                  </Text>
                )}
                {subtitle ? typeof subtitle === 'string' ? <Text style={[styles.subtitle, band && { color: colors.bandMuted }]}>{subtitle}</Text> : subtitle : null}
              </View>
              {right}
            </View>
          </View>
        </OnBand.Provider>
      )}
      {!(title || back) && <View style={{ height: insets.top }} />}
      {/* Klavye açılınca içerik kısalır (Android kenardan kenara çizimde pencere küçülmez) ve odaktaki kutu görünür kalır */}
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }} enabled={Platform.OS !== 'web'}>
      {scroll && list ? (
        <FlatList
          {...scrollProps}
          ref={flat}
          data={list.data}
          extraData={list.extra}
          keyExtractor={list.keyOf}
          ListHeaderComponent={body}
          renderItem={({ item, index }) => (
            <View style={{ paddingHorizontal: 16, paddingTop: index === 0 ? (list.top ?? 12) : (list.gap ?? 0) }}>{list.render(item, index)}</View>
          )}
          ListFooterComponent={list.after ? <View style={{ paddingHorizontal: 16, paddingTop: list.top ?? 12 }}>{list.after}</View> : undefined}
          initialNumToRender={20}
          // Android varsayılanı (true) ekran dışına kayan parçayı pencereden söker: başlıktaki alttan açılan sayfa (Modal)
          // kapanıp yeniden kurulur, yazı kutularında seçme / kopyalama / yapıştırma çalışmaz. Satırlar yine sanaldır.
          removeClippedSubviews={false}
        />
      ) : scroll ? (
        <ScrollView {...scrollProps} ref={scroller}>
          {body}
        </ScrollView>
      ) : (
        <View style={{ flex: 1, paddingBottom: footer ? 0 : tabInset, backgroundColor: topColor ? bg : undefined }}>{body}</View>
      )}
      {fab}
      {footer && (
        <SafeAreaView edges={tabInset ? [] : ['bottom']} style={[styles.footer, tabInset ? { paddingBottom: 12 + tabInset } : null]}>
          {footer}
        </SafeAreaView>
      )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
