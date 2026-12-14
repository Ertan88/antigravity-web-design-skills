import { type ReactNode, useEffect, useState } from 'react';
import { BackHandler, StatusBar, StyleSheet, View } from 'react-native';

/*
 * Tam ekran katmanı: içerik ayrı bir pencerede (Modal) değil, uygulamanın kendi penceresinde, bütün ekranların
 * üstünde çizilir. Böylece telefonun bildirim alanı (durum çubuğu) gerçekten gizlenir; Modal penceresinde Android
 * durum çubuğunu gizlemiyordu. Kök düzende bir kez <FullscreenHost /> bulunur; ekranlar <Fullscreen> kullanır.
 */

let show: ((n: ReactNode) => void) | null = null;

export function FullscreenHost() {
  const [node, setNode] = useState<ReactNode>(null);
  useEffect(() => {
    show = setNode;
    return () => {
      show = null;
    };
  }, []);
  if (!node) return null;
  return (
    <View style={StyleSheet.absoluteFill}>
      <StatusBar hidden />
      {node}
    </View>
  );
}

/** İçindekini tam ekranda gösterir; geri tuşu onClose'u çağırır */
export function Fullscreen({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    show?.(children);
  });
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose]);
  useEffect(() => () => show?.(null), []);
  return null;
}
