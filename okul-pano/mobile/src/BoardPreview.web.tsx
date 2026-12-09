import { View } from 'react-native';
import { FullButton } from './previewFull.tsx';

/** Panonun canlı önizlemesi (web sürümü): iframe; onFull verilirse köşede tam ekran düğmesi */
export function BoardPreview({ url, portrait, onFull, fill }: { url: string; portrait?: boolean; onFull?: () => void; fill?: boolean }) {
  return (
    <View style={fill ? { flex: 1, backgroundColor: '#0b1220' } : { aspectRatio: portrait ? 9 / 16 : 16 / 9, borderRadius: 14, overflow: 'hidden', backgroundColor: '#0b1220' }}>
      <iframe src={url} title="Pano önizlemesi" style={{ width: '100%', height: '100%', border: 0, pointerEvents: 'none' }} />
      {onFull && <FullButton onPress={onFull} />}
    </View>
  );
}
