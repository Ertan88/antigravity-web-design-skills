import { Redirect, router } from 'expo-router';
import { View } from 'react-native';
import { useBoards } from '../../src/boards.tsx';
import { Text } from '../../src/text.tsx';
import { colors } from '../../src/theme.ts';
import { Button, Card, Icon, Loading, Screen, T } from '../../src/ui.tsx';

/**
 * Hızlı işlemlerdeki "ET Tahta": öğretmenin açtığı tahta varsa onun kontrolü (sınav sayacı, dosya, uzat, kilitle);
 * yoksa önce kısa bir açıklama ve "Karekodu okut" düğmesi.
 */
export default function TahtaBenim() {
  const q = useBoards();
  if (q.isLoading) return <Screen back title="ET Tahta">{<Loading />}</Screen>;
  const mine = q.data?.find((b) => b.mine);
  if (mine) return <Redirect href={`/tahta/${mine.id}`} />;
  return (
    <Screen back title="ET Tahta">
      <Card style={{ alignItems: 'center', gap: 10, paddingVertical: 28 }}>
        <View style={{ width: 64, height: 64, borderRadius: 20, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="qr-code-outline" size={30} />
        </View>
        <Text style={{ fontSize: 18, fontWeight: '800', color: colors.ink, textAlign: 'center' }}>Henüz açtığınız tahta yok</Text>
        <T size={13.5} color={colors.muted} style={{ textAlign: 'center' }}>
          Sınıftaki tahtanın kilit ekranındaki karekodu okutun. Tahta açılınca sınav sayacı, dosya gönderme, süre uzatma ve kilitleme buradan yapılır.
        </T>
      </Card>
      <Button icon="qr-code-outline" onPress={() => router.push('/tahta/okut')}>
        Karekodu okut
      </Button>
    </Screen>
  );
}
