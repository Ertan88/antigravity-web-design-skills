import { View } from 'react-native';
import licenses from '../../src/licenses.json';
import { Text } from '../../src/text.tsx';
import { colors, font } from '../../src/theme.ts';
import { Card, Screen, T } from '../../src/ui.tsx';

/** Yardım ve destek › Açık kaynak lisansları: uygulamanın kullandığı kütüphaneler (scripts/licenses.js üretir) */
export default function Lisanslar() {
  return (
    <Screen back title="Açık kaynak lisansları">
      <T size={font.md} color={colors.muted}>
        Okul Yayın aşağıdaki açık kaynak kütüphaneleri kullanır. Her kütüphane kendi lisansıyla dağıtılır.
      </T>
      <Card style={{ paddingVertical: 4, gap: 0 }}>
        {licenses.map((l, i) => (
          <View key={l.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, borderTopWidth: i ? 1 : 0, borderTopColor: colors.divider }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontSize: font.md, fontWeight: '700', color: colors.ink }} numberOfLines={1}>
                {l.name}
              </Text>
              <Text style={{ fontSize: font.sm, color: colors.muted }}>{l.version}</Text>
            </View>
            <Text style={{ fontSize: font.sm, fontWeight: '700', color: colors.muted }}>{l.license}</Text>
          </View>
        ))}
      </Card>
    </Screen>
  );
}
