import { View } from 'react-native';
import { WebView } from 'react-native-webview';
import { FullButton } from './previewFull.tsx';

/**
 * Panonun canlı önizlemesi (telefonda): panonun kendisi küçültülmüş olarak, yalnızca görüntü. onFull verilirse sağ üst
 * köşede tam ekran düğmesi durur; fill ile kutu verilen yeri kaplar (tam ekran görünümü).
 */
export function BoardPreview({ url, portrait, onFull, fill }: { url: string; portrait?: boolean; onFull?: () => void; fill?: boolean }) {
  return (
    <View style={fill ? { flex: 1, backgroundColor: '#0b1220' } : { aspectRatio: portrait ? 9 / 16 : 16 / 9, borderRadius: 14, overflow: 'hidden', backgroundColor: '#0b1220' }}>
      <View style={{ flex: 1 }} pointerEvents="none">
        <WebView source={{ uri: url }} style={{ flex: 1, backgroundColor: '#0b1220' }} scrollEnabled={false} javaScriptEnabled domStorageEnabled mediaPlaybackRequiresUserAction />
      </View>
      {onFull && <FullButton onPress={onFull} />}
    </View>
  );
}

