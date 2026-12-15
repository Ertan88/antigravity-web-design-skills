import { Redirect, router } from 'expo-router';
import { View } from 'react-native';
import { useBoards } from '../../src/boards.tsx';
import { useBioUnlock } from '../../src/boardLesson.tsx';
import { BoardTile, TILE_BG } from '../../src/boardTiles.tsx';
import { Text } from '../../src/text.tsx';
import { colors, font } from '../../src/theme.ts';
import { Button, Card, Icon, Loading, Screen, T } from '../../src/ui.tsx';

/**
 * Hızlı işlemlerdeki "Akıllı tahta": öğretmenin açtığı tahta varsa onun kontrolü (sınav sayacı, dosya, uzat, kilitle);
 * yoksa önce kısa bir açıklama ve "Karekodu okut" düğmesi. Şu an kendi dersi olan sınıfın tahtası kilitliyse
 * (tasarım 4B) üstte "Parmak iziyle aç": karekod okutmadan, telefonun parmak izi ya da yüz tanımasıyla.
 */
export default function TahtaBenim() {
  const q = useBoards();
  const { lesson, title, label, busy, error, unlock: bio } = useBioUnlock();
  if (q.isLoading) return <Screen back title="Akıllı tahta">{<Loading />}</Screen>;
  const mine = q.data?.find((b) => b.mine);
  if (mine) return <Redirect href={`/tahta/${mine.id}`} />;

  return (
    <Screen back title="Akıllı tahta">
      {lesson ? (
        <Card style={{ alignItems: 'center', gap: 10, paddingVertical: 24 }}>
          <View style={{ width: 64, height: 64, borderRadius: 20, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="finger-print" size={30} />
          </View>
          <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink, textAlign: 'center' }}>{`${title} tahtası kilitli`}</Text>
          <T size={font.md} color={colors.muted} style={{ textAlign: 'center' }}>
            {`${lesson.periodNo ? `${lesson.periodNo}. dersiniz. ` : ''}Tahtayı parmak izinizle açabilirsiniz.`}
          </T>
        </Card>
      ) : (
        <Card style={{ alignItems: 'center', gap: 10, paddingVertical: 28 }}>
          <View style={{ width: 64, height: 64, borderRadius: 20, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="qr-code-outline" size={30} />
          </View>
          <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink, textAlign: 'center' }}>Henüz açtığınız tahta yok</Text>
          <T size={font.md} color={colors.muted} style={{ textAlign: 'center' }}>
            Sınıftaki tahtanın kilit ekranındaki karekodu okutun. Tahta açılınca sınav sayacı, dosya gönderme, süre uzatma ve kilitleme buradan yapılır.
          </T>
        </Card>
      )}
      {/* Tahta açıkken görünen menü burada da durur; tahta açılmadan dokununca "Önce tahtayı açın" bilgisi çıkar */}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <BoardTile locked icon="hourglass-outline" bg={TILE_BG.exam} title="Sınav sayacı" text="Tahta dokunmaya kapanır" onPress={() => undefined} />
        <BoardTile locked icon="paperclip" bg={TILE_BG.send} title="Gönder" text="Dosya ya da site" onPress={() => undefined} />
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <BoardTile locked icon="add" bg={TILE_BG.extend} title="+2 dk uzat" text="Tahta açık değil" onPress={() => undefined} />
        <BoardTile locked icon="lock-closed-outline" bg={TILE_BG.scan} title="Kilitle" text="Tahtayı hemen kilitler" onPress={() => undefined} />
      </View>
      {error && (
        <T size={font.md} color={colors.danger}>
          {error}
        </T>
      )}
      {lesson && (
        <Button icon={label.startsWith('Face') ? 'face-id' : 'finger-print'} loading={busy} onPress={() => void bio()}>
          {label}
        </Button>
      )}
      <Button variant={lesson ? 'secondary' : 'primary'} icon="qr-code-outline" onPress={() => router.push('/tahta/okut')}>
        Karekodu okut
      </Button>
      <Button variant="secondary" icon="paperclip" onPress={() => router.push('/tahta/hazirla')}>
        Derslerimi hazırla
      </Button>
      {lesson && (
        <T size={font.sm} color={colors.faint} style={{ textAlign: 'center' }}>
          {`${label}ma yalnızca kendi dersinizin tahtasında çalışır.`}
        </T>
      )}
    </Screen>
  );
}
