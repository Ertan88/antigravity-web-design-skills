import { FEATURE_TEXT, FEATURES, type Feature } from '@okulpano/shared/features';
import { router } from 'expo-router';
import type { ComponentType } from 'react';
import { View } from 'react-native';
import { useAuth } from './auth.tsx';
import { useFeature } from './data.ts';
import { colors, font } from './theme.ts';
import { Button, Card, Icon, Screen, T } from './ui.tsx';
import { Text } from './text.tsx';

/**
 * Okulun paketinde olmayan özellik (tasarım B, web paneliyle aynı): ekran yerine kısa tanıtım kartı.
 * "Paket hakkında bilgi al" yalnızca okul müdüründe görünür (Platforma Yaz). Kayıtlar silinmez.
 */
export function LockedFeature({ feature }: { feature: Feature }) {
  const { role } = useAuth();
  return (
    <Card style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.goldSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="lock-closed-outline" size={20} color={colors.gold} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: font.sm, fontWeight: '700', color: colors.gold }}>Profesyonel pakette</Text>
          <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>{FEATURES[feature]}</Text>
        </View>
      </View>
      <T size={font.md} color={colors.muted}>
        {FEATURE_TEXT[feature]}
      </T>
      <T size={font.sm} color={colors.faint}>
        Okulunuzun paketinde bu özellik yok. Daha önce girilen kayıtlar silinmedi; paket değişince yerinde olur.
      </T>
      {role === 'owner' && <Button onPress={() => router.push('/platforma-yaz')}>Paket hakkında bilgi al</Button>}
    </Card>
  );
}

/** Paketteki özelliğe bağlı ekran: özellik kapalıysa ekran yerine kilit kartı açılır */
export function withFeature<P extends object>(feature: Feature, title: string, Inner: ComponentType<P>) {
  return function FeatureScreen(props: P) {
    const on = useFeature(feature);
    if (on) return <Inner {...props} />;
    return (
      <Screen title={title} back>
        <LockedFeature feature={feature} />
      </Screen>
    );
  };
}
