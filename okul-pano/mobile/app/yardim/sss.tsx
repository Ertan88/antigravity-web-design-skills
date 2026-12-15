import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { faqFor } from '@okulpano/shared/faq';
import { useAuth } from '../../src/auth.tsx';
import { Text } from '../../src/text.tsx';
import { colors, font } from '../../src/theme.ts';
import { Card, Icon, Screen } from '../../src/ui.tsx';

/** Yardım ve destek › Sık sorulan sorular: soruya dokununca cevabı açılır */
export default function Sss() {
  const [open, setOpen] = useState<number | null>(null);
  const { role } = useAuth();
  // Tek kaynak (ortak paket); okul adına sözleşme sorusu yalnızca idarede
  const FAQ = faqFor('app', { manager: role === 'owner' || role === 'admin' });
  return (
    <Screen back title="Sık sorulan sorular">
      <Card style={{ paddingVertical: 4, gap: 0 }}>
        {FAQ.map((f, i) => {
          const on = open === i;
          return (
            <View key={f.q} style={{ borderTopWidth: i ? 1 : 0, borderTopColor: colors.divider }}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: on }}
                onPress={() => setOpen(on ? null : i)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 14 }}
              >
                <Text style={{ flex: 1, fontSize: font.base, fontWeight: '700', color: colors.ink }}>{f.q}</Text>
                <Icon name={on ? 'chevron-up' : 'chevron-down'} size={18} color={colors.faint} />
              </Pressable>
              {on && <Text style={{ fontSize: font.md, lineHeight: 20, color: colors.muted, paddingBottom: 14 }}>{f.a}</Text>}
            </View>
          );
        })}
      </Card>
    </Screen>
  );
}
