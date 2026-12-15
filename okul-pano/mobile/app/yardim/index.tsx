import { useQuery } from '@tanstack/react-query';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Image, Linking, View } from 'react-native';
import { api } from '../../src/api.ts';
import { useAuth } from '../../src/auth.tsx';
import { colors, font } from '../../src/theme.ts';
import { Card, ListRow, Screen, SectionTitle, T } from '../../src/ui.tsx';
import { Text } from '../../src/text.tsx';

export interface SupportInfo {
  email: string | null;
  phone: string | null;
  website: string;
  privacyUrl: string;
  termsUrl: string;
  kvkkUrl: string;
}

const open = (url?: string | null) => {
  if (url) void Linking.openURL(url);
};

/**
 * Menü › Yardım ve destek (herkes): sık sorulan sorular, Bize yazın (platform yöneticisinde yok), web sitesi, yasal
 * sayfalar ve uygulama hakkında. İletişim bilgisi ve adresler sunucunun ayarından gelir, koda yazılmaz.
 */
export default function Yardim() {
  const { role } = useAuth();
  const info = useQuery({ queryKey: ['support-info'], queryFn: () => api<SupportInfo>('/api/support-info'), staleTime: 60 * 60_000 });
  const i = info.data;
  const host = i?.website.replace(/^https?:\/\//, '');
  // Telefondaki uygulamanın gerçek sürümü (web sürümünde yapılandırmadaki sürüm)
  const version = Constants.nativeApplicationVersion ?? Constants.expoConfig?.version ?? '';
  return (
    <Screen back title="Yardım ve destek">
      <View style={{ gap: 6 }}>
        <SectionTitle>Yardım</SectionTitle>
        <Card style={{ paddingVertical: 4, gap: 0 }}>
          <ListRow tile={{ icon: 'help-circle-outline', tone: 'sky' }} title="Sık sorulan sorular" subtitle="Bildirimler, izin, alarm, tahta, paketler" onPress={() => router.push('/yardim/sss')} last={role === 'platform' && !host} />
          {role !== 'platform' && (
            <ListRow
              tile={{ icon: 'mail-outline', tone: 'lilac' }}
              title="Bize yazın"
              subtitle={i?.email ?? 'Hata, öneri, şikâyet ya da soru'}
              onPress={() => router.push('/platforma-yaz')}
              last={!host}
            />
          )}
          {host ? <ListRow tile={{ icon: 'globe-outline', tone: 'mint' }} title="Web sitesi" subtitle={host} onPress={() => open(i?.website)} last /> : null}
        </Card>
      </View>

      <View style={{ gap: 6 }}>
        <SectionTitle>Yasal</SectionTitle>
        <Card style={{ paddingVertical: 4, gap: 0 }}>
          <ListRow tile={{ icon: 'shield-checkmark-outline', tone: 'sky' }} title="Gizlilik politikası" subtitle="Hangi veriler, nerede, ne kadar süre" onPress={() => open(i?.privacyUrl)} />
          <ListRow tile={{ icon: 'document-text-outline', tone: 'peach' }} title="Kullanım koşulları" subtitle="Uygulamayı kullanma kuralları" onPress={() => open(i?.termsUrl)} />
          <ListRow tile={{ icon: 'code', tone: 'lilac' }} title="Açık kaynak lisansları" subtitle="Uygulamada kullanılan kütüphaneler" onPress={() => router.push('/yardim/lisanslar')} last />
        </Card>
      </View>

      <View style={{ gap: 6 }}>
        <SectionTitle>Hakkında</SectionTitle>
        <Card style={{ gap: 6, alignItems: 'center', paddingVertical: 20 }}>
          <Image source={require('../../assets/icon.png')} accessibilityIgnoresInvertColors accessible={false} style={{ width: 76, height: 76, borderRadius: 20, marginBottom: 6 }} />
          <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>Okul Yayın</Text>
          {version ? (
            <T size={font.md} weight="700" color={colors.muted}>
              Sürüm {version}
            </T>
          ) : null}
          <T size={font.md} color={colors.muted} style={{ textAlign: 'center', marginTop: 4 }}>
            Okulun dijital panoları, duyuruları, nöbet ve ders programı, izinler, gözlem ve akıllı tahtaları tek yerden yöneten okul uygulaması.
          </T>
        </Card>
      </View>
    </Screen>
  );
}
