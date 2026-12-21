import { errorText } from '@okulpano/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { View } from 'react-native';
import { api } from './api.ts';
import { useAuth, useSchoolPath } from './auth.tsx';
import { useSchoolQuery } from './data.ts';
import { Sheet } from './sheet.tsx';
import { colors, font } from './theme.ts';
import { Button, Card, Field, T } from './ui.tsx';

/** Nöbet yeri ve kat adı karşılaştırması (sunucudakiyle aynı): büyük/küçük harf ve boşluklar önemsiz */
const key = (s: string) => s.toLocaleUpperCase('tr').replace(/\s+/g, '');

/**
 * Nöbet yerinin adını değiştirir (idare). Geçerli ay ve sonraki aylardaki bütün nöbetler, aynı adlı kattaki sınıf
 * tahtaları ve kat planı yeni adı alır; yazılan ad başka bir yerin adıysa iki yer birleşir.
 */
export function DutyAreaRenameSheet({ from, onClose, onDone }: { from: string | null; onClose: () => void; onDone: (note: string) => void }) {
  const base = useSchoolPath('duties');
  const { school } = useAuth();
  const qc = useQueryClient();
  const list = useSchoolQuery<{ from: string; areas: { name: string; count: number }[] }>('duties/areas', { enabled: Boolean(from) });
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  if (from !== shown) {
    setShown(from);
    setName(from ?? '');
    setError(null);
  }
  const to = name.trim().replace(/\s+/g, ' ');
  const merge = from && key(to) !== key(from) ? list.data?.areas.find((a) => key(a.name) === key(to))?.name : undefined;
  const same = !to || to === from;
  const save = async () => {
    if (!from || same) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ duties: number; boards: number; name: string; merged: boolean }>(`${base}/areas/rename`, { method: 'POST', body: { from, to } });
      await qc.invalidateQueries({ queryKey: [school?.id] });
      const boards = r.boards ? ` ${r.boards} sınıf tahtasının katı da değişti.` : '';
      onDone(r.merged ? `“${from}” nöbetleri “${r.name}” yerine taşındı (${r.duties} nöbet).${boards}` : `“${from}” adı “${r.name}” oldu (${r.duties} nöbet).${boards}`);
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={Boolean(from)} onClose={onClose}>
      <View style={{ gap: 12 }}>
        <T size={font.lg} weight="800">
          Nöbet yerinin adını değiştir
        </T>
        <Field
          label="Nöbet yerinin adı"
          value={name}
          onChangeText={setName}
          maxLength={60}
          autoFocus
          help="Bu ay ve sonraki aylardaki nöbetlerde değişir. Aynı adlı kattaki sınıf tahtaları ve kat planı da yeni adı alır."
        />
        {merge && (
          <View style={{ borderRadius: 12, borderWidth: 1, borderColor: colors.warningBorder, backgroundColor: colors.warningSoft, padding: 10 }}>
            <T size={font.sm} color={colors.warning}>{`“${merge}” adında bir nöbet yeri zaten var. Kaydedince iki yer birleşir.`}</T>
          </View>
        )}
        {error && (
          <Card tone="danger">
            <T size={font.sm}>{error}</T>
          </Card>
        )}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button variant="secondary" onPress={onClose} style={{ flex: 1 }}>
            Vazgeç
          </Button>
          <Button onPress={save} loading={busy} disabled={same} style={{ flex: 1 }}>
            Kaydet
          </Button>
        </View>
      </View>
    </Sheet>
  );
}
