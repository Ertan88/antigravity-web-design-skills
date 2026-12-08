import { errorText } from '@okulpano/shared';
import { useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { api } from '../../src/api.ts';
import { useSchoolPath } from '../../src/auth.tsx';
import { useOutbox, type OutboxFile } from '../../src/boards.tsx';
import { shareFile } from '../../src/download.ts';
import { Text } from '../../src/text.tsx';
import { colors, font } from '../../src/theme.ts';
import { Button, Card, confirm, DeleteIconButton, Icon, Loading, Screen, T } from '../../src/ui.tsx';

const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const time = (iso: string) => new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(':', '.');

/** Tahtadan gelen dosyalar: öğretmenin tahtada "Telefona gönder" ile gönderdikleri; 24 saat sonra sunucudan silinir */
export default function TahtadanGelen() {
  const q = useOutbox();
  const path = useSchoolPath('boards/outbox');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Tek dosya: onay penceresiyle; hepsi: basılı tutarak (KURALLAR 3.5)
  const remove = async (f: OutboxFile | null) => {
    const ok = await confirm(
      f
        ? { title: 'Dosya silinsin mi?', message: `"${f.name}" sunucudan silinir. Telefonunuza kaydettiğiniz kopya kalır.`, tone: 'danger', confirmLabel: 'Sil' }
        : {
            title: 'Bütün dosyalar silinsin mi?',
            message: `${q.data?.length ?? 0} dosya sunucudan silinir. Telefonunuza kaydettiğiniz kopyalar kalır.`,
            tone: 'danger',
            confirmLabel: 'Hepsini sil',
            hold: true,
            holdLabel: 'Silmek için basılı tutun',
          },
    );
    if (!ok) return;
    setError(null);
    try {
      await api(`${path}/${f ? f.id : 'all'}`, { method: 'DELETE' });
      await q.refetch();
    } catch (e) {
      setError(errorText(e, 'Silinemedi'));
    }
  };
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
    <Screen
      back
      title="Tahtadan gelen dosyalar"
      right={
        q.data?.length ? (
          <Button variant="delete" size="sm" onPress={() => void remove(null)}>
            Tümünü sil
          </Button>
        ) : undefined
      }
    >
      {q.isLoading ? (
        <Loading />
      ) : !q.data?.length ? (
        <Card style={{ alignItems: 'center', gap: 8, paddingVertical: 28 }}>
          <Icon name="download-outline" size={28} color={colors.muted} />
          <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>Gelen dosya yok</Text>
          <T size={font.md} color={colors.muted} style={{ textAlign: 'center' }}>
            Tahtada sağ alttaki "Telefona gönder" ile bu derste kaydettiğiniz dosyaları buraya gönderebilirsiniz.
          </T>
        </Card>
      ) : (
        <ScrollView refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />} contentContainerStyle={{ gap: 10 }}>
          {q.data.map((f) => (
            <Card key={f.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={2} style={{ fontSize: font.base, fontWeight: '800', color: colors.ink }}>
                  {f.name}
                </Text>
                <T size={font.sm} color={colors.muted}>
                  {`${f.boardName} · ${time(f.createdAt)} · ${size(f.size)}`}
                </T>
              </View>
              <Button variant="secondary" icon="download-outline" loading={busy === f.id} disabled={Boolean(busy)} onPress={() => void save(f)}>
                Kaydet
              </Button>
              <DeleteIconButton label={`${f.name} dosyasını sil`} disabled={Boolean(busy)} onPress={() => void remove(f)} />
            </Card>
          ))}
          <T size={font.sm} color={colors.muted}>
            Dosyalar 24 saat sonra kendiliğinden silinir. "Kaydet" ile telefonunuza, Drive'a ya da e-postaya kaydedin.
          </T>
        </ScrollView>
      )}
      {error && (
        <T size={font.md} color={colors.danger}>
          {error}
        </T>
      )}
    </Screen>
  );
}
