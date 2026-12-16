import { errorText, zoneKey } from '@okulpano/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { View } from 'react-native';
import { api } from './api.ts';
import { useAuth, useSchoolPath } from './auth.tsx';
import { Sheet } from './sheet.tsx';
import { colors, font } from './theme.ts';
import { Button, Card, Field, T } from './ui.tsx';

/**
 * Alanın adını değiştirir (tasarım A: seçili alandaki kalem). O alandaki bütün tahtalar ve kat planındaki alan birlikte yeni
 * adı alır; yazılan ad başka bir alanda varsa iki alan birleşir.
 */
export function ZoneRenameSheet({ from, zones, onClose, onDone }: { from: string | null; zones: string[]; onClose: () => void; onDone: (name: string, note: string) => void }) {
  const base = useSchoolPath('boards');
  const { school } = useAuth();
  const qc = useQueryClient();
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
  const merge = from && zoneKey(to) !== zoneKey(from) ? zones.find((z) => zoneKey(z) === zoneKey(to)) : undefined;
  const same = !to || to === from;
  const save = async () => {
    if (!from || same) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ boards: number; name: string; merged: boolean }>(`${base}/zones/rename`, { method: 'POST', body: { from, to } });
      await qc.invalidateQueries({ queryKey: [school?.id, 'boards'] });
      onDone(r.name, r.merged ? `${r.boards} tahta “${r.name}” alanına taşındı.` : `${r.boards} tahtanın alanı “${r.name}” oldu.`);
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
          Alanın adını değiştir
        </T>
        <Field label="Alanın adı" value={name} onChangeText={setName} maxLength={40} autoFocus help="Bu alandaki bütün tahtaların ve kat planındaki alanın adı değişir." />
        {merge && (
          <View style={{ borderRadius: 12, borderWidth: 1, borderColor: colors.warningBorder, backgroundColor: colors.warningSoft, padding: 10 }}>
            <T size={font.sm} color={colors.warning}>{`“${merge}” adında bir alan zaten var. Kaydedince iki alan birleşir.`}</T>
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
