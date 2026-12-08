import { View } from 'react-native';
import licenses from '../../src/licenses.json';
import { Text } from '../../src/text.tsx';
import { colors } from '../../src/theme.ts';
import { Card, Screen, T } from '../../src/ui.tsx';

/** Yardım ve destek › Açık kaynak lisansları: uygulamanın kullandığı kütüphaneler (scripts/licenses.js üretir) */
export default function Lisanslar() {
  return (
    <Screen back title="Açık kaynak lisansları">
      <T size={13} color={colors.muted}>
        Okul Yayın aşağıdaki açık kaynak kütüphaneleri kullanır. Her kütüphane kendi lisansıyla dağıtılır.
      </T>
      <Card style={{ paddingVertical: 4, gap: 0 }}>
        {licenses.map((l, i) => (
          <View key={l.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, borderTopWidth: i ? 1 : 0, borderTopColor: colors.divider }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontSize: 14, fontWeight: '700', color: colors.ink }} numberOfLines={1}>
                {l.name}
              </Text>
              <Text style={{ fontSize: 12.5, color: colors.muted }}>{l.version}</Text>
            </View>
            <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.muted }}>{l.license}</Text>
          </View>
        ))}
      </Card>
    </Screen>
  );
}
