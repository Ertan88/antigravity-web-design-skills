import { BOARD_FAULT_KINDS, BOARD_FAULT_LABELS, errorText, type BoardFaultKind } from '@okulpano/shared';
import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { api } from '../../src/api.ts';
import { useAuth, useSchoolPath } from '../../src/auth.tsx';
import { useBoards } from '../../src/boards.tsx';
import { Text } from '../../src/text.tsx';
import { colors, font } from '../../src/theme.ts';
import { Button, Card, Field, Icon, Loading, Screen, T, type IconName } from '../../src/ui.tsx';

const ICONS: Record<BoardFaultKind, IconName> = {
  pen: 'create-outline',
  display: 'tv-outline',
  sound: 'radio-outline',
  power: 'power-outline',
  network: 'wifi',
  other: 'dots',
};

/** Arıza bildir (tasarım B, simgeli liste): öğretmen sorunu seçer, isterse açıklama yazar; tahta sorumlusuna gider */
export default function TahtaAriza() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useBoards();
  const b = q.data?.find((x) => x.id === id);
  const path = useSchoolPath('boards');
  const qc = useQueryClient();
  const { school } = useAuth();
  const [kind, setKind] = useState<BoardFaultKind | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<null | 'new' | 'tested' | 'dup'>(null);

  const send = async () => {
    if (!b || !kind) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ ok: boolean; duplicate: boolean; tested?: boolean }>(`${path}/${b.id}/faults`, { method: 'POST', body: { category: kind, note: note.trim() || undefined } });
      setDone(r.duplicate ? 'dup' : r.tested ? 'tested' : 'new');
      void qc.invalidateQueries({ queryKey: [school?.id, 'boards'] });
    } catch (e) {
      setError(errorText(e, 'Arıza bildirilemedi'));
    } finally {
      setBusy(false);
    }
  };

  if (!b) {
    return (
      <Screen back title="Arıza bildir">
        <Loading />
      </Screen>
    );
  }
  if (done) {
    return (
      <Screen back title="Arıza bildir" subtitle={b.name}>
        <Card style={{ alignItems: 'center', gap: 10, paddingVertical: 28 }}>
          <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: colors.successSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="checkmark" size={28} color={colors.success} />
          </View>
          <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink, textAlign: 'center' }}>{done === 'dup' ? 'Bu arıza zaten bildirilmiş' : 'Arıza bildirildi'}</Text>
          <T size={font.md} color={colors.muted} style={{ textAlign: 'center' }}>
            {done === 'dup' ? 'Tahta sorumlusu arızadan haberdar. Giderilince listeden kalkar.' : done === 'tested' ? 'Tahta sorumlusuna iletildi. Tahta kendini test ediyor; sonuç sorumluya gider.' : 'Tahta sorumlusuna iletildi.'}
          </T>
        </Card>
        <Button onPress={() => router.back()}>Tamam</Button>
      </Screen>
    );
  }
  return (
    <Screen back title="Arıza bildir" subtitle={b.name}>
      <T size={font.md} weight="700" color={colors.ink}>
        Sorun ne?
      </T>
      <Card style={{ padding: 0 }}>
        {BOARD_FAULT_KINDS.map((k, i) => {
          const on = kind === k;
          return (
            <Pressable
              key={k}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={BOARD_FAULT_LABELS[k]}
              onPress={() => setKind(k)}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 13, borderTopWidth: i ? 1 : 0, borderTopColor: colors.divider, opacity: pressed ? 0.8 : 1 })}
            >
              <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={ICONS[k]} size={19} color={colors.ink} />
              </View>
              <Text style={{ flex: 1, fontSize: font.base, fontWeight: '700', color: colors.ink }}>{BOARD_FAULT_LABELS[k]}</Text>
              <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: on ? 7 : 2, borderColor: on ? colors.primary : colors.borderStrong }} />
            </Pressable>
          );
        })}
      </Card>
      <Field label="Açıklama (isteğe bağlı)" value={note} onChangeText={setNote} multiline maxLength={300} placeholder="Ör. Hoparlörden hiç ses gelmiyor." style={{ minHeight: 84, textAlignVertical: 'top' }} />
      {error && (
        <T size={font.md} color={colors.danger}>
          {error}
        </T>
      )}
      <Button icon="send-outline" loading={busy} disabled={!kind || busy} onPress={() => void send()}>
        Gönder
      </Button>
    </Screen>
  );
}
