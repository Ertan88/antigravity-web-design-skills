import { Platform } from 'react-native';

/*
 * Telefonun web sürümünde karekod okuma: tarayıcıda yerleşik okuyucu yoksa (iPhone'da Safari ve Chrome) kamera
 * görüntüsü ZXing ile çözülür. ZXing'in dosyası (zxing_reader.wasm) dış siteden değil kendi sunucumuzdan (/app)
 * yüklenir: dış siteye bağımlı kalınmaz, içerik güvenlik politikasıyla uyumlu olur. Dosya derlemede
 * node_modules'tan public/ altına kopyalanır (Dockerfile, npm run export:web).
 */
let prepared = false;

export function prepareWebScanner() {
  if (Platform.OS !== 'web' || prepared) return;
  prepared = true;
  if (typeof (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector !== 'undefined') return;
  void import('barcode-detector/ponyfill').then(({ setZXingModuleOverrides }) =>
    setZXingModuleOverrides({
      locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? `/app/${path}` : prefix + path),
    }),
  );
}
