import { errorText } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { api } from '../../src/api.ts';
import { useAuth, useSchoolPath } from '../../src/auth.tsx';
import { useBoards } from '../../src/boards.tsx';
import { useSchoolQuery } from '../../src/data.ts';
import { classLabel } from '../../src/day.ts';
import { Text } from '../../src/text.tsx';
import { colors, font } from '../../src/theme.ts';
import { Badge, Button, Card, Chip, Field, Loading, Screen, Segmented, T } from '../../src/ui.tsx';

/*
 * Sınıfa çağrı (idare, tasarım 3A): sınıf seçilir, öğrenci okul numarasıyla çağrılır ya da öğretmene not yazılır.
 * Tahtada öğrenci adı yazmaz; ad yalnızca derse giren öğretmenin bildirim kutusuna gider (KVKK). Tahta kilitliyse ya
 * da 2 dakika içinde "Gördüm"e dokunulmazsa "Görülmedi" olur.
 */

interface CallRow {
  id: string;
  className: string | null;
  kind: 'student' | 'note';
  text: string;
  createdAt: string;
  seenAt: string | null;
  status: 'sent' | 'seen' | 'missed';
}

const hhmm = (iso: string) => new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(':', '.');

const PLACES = ['Müdür yardımcısı odasına', 'Müdür odasına', 'Rehberlik servisine', 'Okul girişine'];

export default function SinifaCagri() {
  const boards = useBoards();
  const path = useSchoolPath('boards');
  const { school } = useAuth();
  const qc = useQueryClient();
  const key = [school?.id, 'boards', 'calls'];
  const calls = useQuery({ queryKey: key, queryFn: () => api<CallRow[]>(`${path}/calls`), refetchInterval: (q) => ((q.state.data ?? []).some((c) => c.status === 'sent') ? 5_000 : 60_000) });
  // Kendi dersliğinde tahtası olan sınıflar ve tahtalı atölyeyi kullanan sınıflar (çağrı, sınıf o an atölyedeyse oraya gider)
  const allClasses = useSchoolQuery<{ id: string; name: string }[]>('classes');
  const classes = useMemo(() => {
    const ids = new Set((boards.data ?? []).flatMap((b) => (b.kind === 'class' ? (b.classGroupId ? [b.classGroupId] : []) : b.roomClassIds)));
    return (allClasses.data ?? [])
      .filter((c) => ids.has(c.id))
      .map((c) => ({ id: c.id, name: classLabel(c.name) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'tr', { numeric: true }));
  }, [boards.data, allClasses.data]);
  const [cls, setCls] = useState<string | null>(null);
  const [kind, setKind] = useState<'student' | 'note'>('student');
  const [no, setNo] = useState('');
  const [place, setPlace] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ready = cls && (kind === 'student' ? no.trim() && place.trim().length >= 2 : note.trim().length >= 2);
  const send = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await api(`${path}/calls`, { method: 'POST', body: kind === 'student' ? { kind, classGroupId: cls, schoolNo: no.trim(), place: place.trim() } : { kind, classGroupId: cls, note: note.trim() } });
      setNo('');
      setNote('');
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      setError(errorText(e, 'Gönderilemedi'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen back title="Sınıfa çağrı" refreshing={calls.isRefetching} onRefresh={() => void calls.refetch()}>
      {boards.isLoading || allClasses.isLoading ? (
        <Loading />
      ) : !classes.length ? (
        <T size={font.md} color={colors.muted}>
          Akıllı tahtası olan sınıf yok.
        </T>
      ) : (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8 }}>
            {classes.map((c) => (
              <Chip key={c.id} label={c.name} selected={cls === c.id} onPress={() => setCls(c.id)} />
            ))}
          </ScrollView>
          <Segmented
            options={[
              { value: 'student', label: 'Öğrenci çağır' },
              { value: 'note', label: 'Öğretmene not' },
            ]}
            value={kind}
            onChange={setKind}
          />
          {kind === 'student' ? (
            <>
              <Field label="Okul numarası" value={no} onChangeText={(v) => setNo(v.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={12} placeholder="Ör. 1234" />
              <Field label="Nereye" value={place} onChangeText={setPlace} maxLength={60} placeholder="Ör. müdür yardımcısı odasına" />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {PLACES.map((p) => (
                  <Chip key={p} label={p} selected={place === p.toLocaleLowerCase('tr')} onPress={() => setPlace(p.toLocaleLowerCase('tr'))} />
                ))}
              </View>
              <T size={font.sm} color={colors.muted}>
                Tahtada öğrencinin adı yazmaz. Kartı bütün sınıf görür; ad yalnızca derse giren öğretmene gider.
              </T>
            </>
          ) : (
            <Field label="Not" value={note} onChangeText={setNote} multiline maxLength={140} placeholder="Ör. Ders bitince idareye uğrar mısınız?" style={{ minHeight: 72, textAlignVertical: 'top' }} help="Not tahtada görünür; bütün sınıf okur." />
          )}
          {error && (
            <T size={font.md} color={colors.danger}>
              {error}
            </T>
          )}
          <Button icon="send-outline" loading={busy} disabled={!ready || busy} onPress={() => void send()}>
            Gönder
          </Button>
        </>
      )}
      {(calls.data ?? []).length > 0 && (
        <Card style={{ padding: 0 }}>
          {calls.data!.map((c, i) => (
            <View key={c.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderTopColor: colors.divider }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.ink }} numberOfLines={1}>
                  {c.className ?? 'Sınıf'} · {c.kind === 'student' ? c.text.split(' ')[0] : 'Not'}
                </Text>
                <T size={font.sm} color={colors.muted}>
                  Gönderildi {hhmm(c.createdAt)}
                  {c.seenAt ? ` · görüldü ${hhmm(c.seenAt)}` : ''}
                </T>
              </View>
              <Badge tone={c.status === 'seen' ? 'success' : c.status === 'missed' ? 'danger' : 'muted'}>{c.status === 'seen' ? 'Görüldü' : c.status === 'missed' ? 'Görülmedi' : 'Bekleniyor'}</Badge>
            </View>
          ))}
        </Card>
      )}
    </Screen>
  );
}
