import { usePathname, useRoute } from 'expo-router';
import { createContext, useState, type ComponentRef, type ReactElement, type ReactNode } from 'react';
import { Platform, ScrollView, TextInput as NativeTextInput, type ViewStyle } from 'react-native';
import { colors, dark, radius } from '../theme.ts';

/**
 * Kaydırma belleğinin anahtarı: ekranın kendi kimliği (rota adı ve parametreleri). Adres (yol) tema değişince
 * yeniden kurulan gezinmede bir an önceki ekranı gösterebildiği için kullanılmaz; aksi halde ekran başka bir
 * ekranın konumuna (ör. en üste) kaydırılıyordu.
 */
export function useScrollKey(): string {
  const pathname = usePathname();
  try {
    const route = useRoute();
    return `${route.name}|${JSON.stringify(route.params ?? {})}`;
  } catch {
    return pathname;
  }
}

/**
 * Odaktaki yazı kutusunu, içinde bulunduğu kaydırma alanında klavyenin üstünde görünür kılar. Klavye ilk
 * açıldığında da, klavyedeki "İleri" ile sonraki kutuya geçildiğinde de (klavye zaten açıkken) çağrılır.
 */
export function revealFocused(scroller: ComponentRef<typeof ScrollView> | null, viewHeight: number, offset: number, below = 96) {
  // Web'de tarayıcı odaktaki kutuyu kendisi gösterir (bu işlev orada yoktur)
  if (Platform.OS === 'web' || typeof NativeTextInput.State?.currentlyFocusedInput !== 'function') return;
  const input = NativeTextInput.State.currentlyFocusedInput();
  const inner = scroller?.getInnerViewRef?.();
  if (!input || !inner || !viewHeight) return;
  input.measureLayout(
    inner as never,
    (_x, y, _w, h) => {
      const top = y - 24;
      const bottom = y + h + below;
      if (top < offset) scroller?.scrollTo({ y: Math.max(0, top), animated: true });
      else if (bottom > offset + viewHeight) scroller?.scrollTo({ y: bottom - viewHeight, animated: true });
    },
    () => undefined,
  );
}

/** Yazı kutusu odaklanınca bulunduğu kaydırma alanına "beni göster" der (Screen ve SheetScroll sağlar) */
export const FocusRevealContext = createContext<(() => void) | null>(null);

export type InputRef = ComponentRef<typeof NativeTextInput>;
export type ChainEntry = { ref: { current: InputRef | null }; y: number; seq: number; skip: boolean };

/**
 * Bir ekrandaki (ya da alttan açılan sayfadaki) yazı kutularının sırası: kutular ekrandaki yerlerine göre
 * (yukarıdan aşağı) dizilir. Altında başka kutu olan kutunun klavye tuşu "İleri" olur ve sonrakine geçer;
 * son kutununki "Tamam" olur ve klavyeyi kapatır.
 */
export class FieldChain {
  private entries = new Map<number, ChainEntry>();
  private listeners = new Set<() => void>();
  private seq = 0;
  private version = 0;
  constructor(private getInner: () => unknown) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  snapshot = () => this.version;
  private changed() {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  register(ref: ChainEntry['ref'], skip: boolean): number {
    const id = ++this.seq;
    this.entries.set(id, { ref, y: Number.MAX_SAFE_INTEGER / 2 + id, seq: id, skip });
    this.changed();
    return id;
  }
  unregister(id: number) {
    if (this.entries.delete(id)) this.changed();
  }
  setSkip(id: number, skip: boolean) {
    const e = this.entries.get(id);
    if (e && e.skip !== skip) {
      e.skip = skip;
      this.changed();
    }
  }
  /** Kutunun ekrandaki yeri ölçülür (kaydırma alanının içine göre) */
  measure(id: number) {
    const e = this.entries.get(id);
    const inner = this.getInner();
    if (!e?.ref.current || !inner) return;
    e.ref.current.measureLayout(
      inner as never,
      (_x, y) => {
        if (Math.abs(e.y - y) > 0.5) {
          e.y = y;
          this.changed();
        }
      },
      () => undefined,
    );
  }
  private ordered() {
    return [...this.entries.entries()].filter(([, e]) => !e.skip).sort((a, b) => a[1].y - b[1].y || a[1].seq - b[1].seq);
  }
  next(id: number): ChainEntry | null {
    const list = this.ordered();
    const i = list.findIndex(([k]) => k === id);
    return i >= 0 ? (list[i + 1]?.[1] ?? null) : null;
  }
}

export const FieldChainContext = createContext<FieldChain | null>(null);

export const noopSubscribe = () => () => undefined;
export const zero = () => 0;

/** Ekran ya da sayfa kendi kutu sırasını tutar */
export function useFieldChain(getInner: () => unknown): FieldChain {
  const [chain] = useState(() => new FieldChain(getInner));
  return chain;
}

/**
 * Yüzer alt menünün kapladığı yükseklik (sekme ekranlarında; yığındaki ekranlarda 0). Sayfanın son satırları ve
 * alttaki sabit düğmeler menünün arkasında kalmasın diye Screen bu kadar boşluk bırakır.
 */
export const TabBarInset = createContext(0);

/** Ana sayfadaki renkli alanın (ve sekme sayfalarındaki başlık şeridinin) petrol yeşili */
export const heroTop = () => (dark ? '#123f44' : '#0E5E66');
/** Renkli başlık şeridinin içi: düğmeler ve başlık düğmeleri beyaz/saydam çizilir */
export const OnHero = createContext(false);
/** Açık petrol tonlu başlık şeridinin içi: ana düğme petrol yeşili */
export const OnBand = createContext(false);

/**
 * Uzun liste (yüzlerce satır): Screen kaydırma alanı FlatList olur; yalnızca ekranda görünen satırlar çizilir.
 * children listenin üstünde kalır (başlık, arama, süzgeçler); after listenin altına gelir.
 */
export type ScreenList<T> = {
  data: readonly T[];
  keyOf: (item: T) => string;
  render: (item: T, index: number) => ReactElement;
  /** Üstteki içerikle ilk satır arası (varsayılan 12, ekran gövdesindeki aralık) */
  top?: number;
  /** Satırlar arası boşluk (gruplanmış satırlarda 0) */
  gap?: number;
  after?: ReactNode;
  /** Satırların görünüşünü değiştiren başka bir durum (ör. açık kart) */
  extra?: unknown;
};

/**
 * Tek kartın içinde alt alta satırlar gibi görünen FlatList satırı: kartın kenarları satırlara bölünür (ilk satır
 * üst köşeleri, son satır alt köşeleri çizer). Görünüş Card içindeki satır listesiyle aynıdır.
 */
export function groupedRowStyle(index: number, count: number): ViewStyle {
  return {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    paddingHorizontal: 14,
    ...(index === 0 ? { borderTopWidth: 1, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg } : null),
    ...(index === count - 1 ? { borderBottomWidth: 1, borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg } : null),
  };
}
