import { errorText } from '@okulpano/shared';
import { useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useSchoolPath } from '../../src/auth.tsx';
import { useOutbox, type OutboxFile } from '../../src/boards.tsx';
import { shareFile } from '../../src/download.ts';
import { Text } from '../../src/text.tsx';
import { colors } from '../../src/theme.ts';
import { Button, Card, Icon, Loading, Screen, T } from '../../src/ui.tsx';

const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const time = (iso: string) => new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(':', '.');

/** Tahtadan gelen dosyalar: öğretmenin tahtada "Telefona al" ile gönderdikleri; 24 saat sonra sunucudan silinir */
export default function TahtadanGelen() {
  const q = useOutbox();
  const path = useSchoolPath('boards/outbox');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async (f: OutboxFile) => {
    setBusy(f.id);
    setError(null);
    try {
      await shareFile(`${path}/${f.id}`, f.name, f.contentType);
    } catch (e) {
      setError(errorText(e, 'Dosya indirilemedi'));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Screen back title="Tahtadan gelen dosyalar">
      {q.isLoading ? (
        <Loading />
      ) : !q.data?.length ? (
        <Card style={{ alignItems: 'center', gap: 8, paddingVertical: 28 }}>
          <Icon name="download-outline" size={28} color={colors.muted} />
          <Text style={{ fontSize: 16, fontWeight: '800', color: colors.ink }}>Gelen dosya yok</Text>
          <T size={13} color={colors.muted} style={{ textAlign: 'center' }}>
            Tahtada sağ alttaki "Telefona al" ile bu derste kaydettiğiniz dosyaları buraya gönderebilirsiniz.
          </T>
        </Card>
      ) : (
        <ScrollView refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />} contentContainerStyle={{ gap: 10 }}>
          {q.data.map((f) => (
            <Card key={f.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={2} style={{ fontSize: 15, fontWeight: '800', color: colors.ink }}>
                  {f.name}
                </Text>
                <T size={12} color={colors.muted}>
                  {`${f.boardName} · ${time(f.createdAt)} · ${size(f.size)}`}
                </T>
              </View>
              <Button variant="secondary" icon="download-outline" loading={busy === f.id} disabled={Boolean(busy)} onPress={() => void save(f)}>
                Kaydet
              </Button>
            </Card>
          ))}
          <T size={12} color={colors.muted}>
            Dosyalar 24 saat sonra silinir. "Kaydet" ile telefonunuza, Drive'a ya da e-postaya kaydedin.
          </T>
        </ScrollView>
      )}
      {error && (
        <T size={13} color={colors.danger}>
          {error}
        </T>
      )}
    </Screen>
  );
}
