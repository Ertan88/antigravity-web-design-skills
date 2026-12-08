import { errorText } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { api, uploadFile } from '../../src/api.ts';
import { useAuth, useSchoolPath } from '../../src/auth.tsx';
import { localIso } from '../../src/day.ts';
import { Sheet } from '../../src/sheet.tsx';
import { Text } from '../../src/text.tsx';
import { colors, font } from '../../src/theme.ts';
import { Button, Card, Chip, confirm, DeleteIconButton, Empty, ErrorNote, Field, Icon, Loading, Screen, Segmented, T } from '../../src/ui.tsx';

/*
 * Dersi önceden hazırlama (tasarım 4A): öğretmen derslerinin listesinden bir derse dosya ya da bağlantı ekler. O derste
 * tahtayı kendisi açınca tahtada "Bu ders için hazırladıklarınız" kartı çıkar. Görevlendirilen öğretmene ve internetsiz
 * kodla açılışa çıkmaz. İçerik ders gününün sonunda silinir.
 */

interface PrepItem {
  id: string;
  kind: 'file' | 'link';
  name: string;
  url: string | null;
  sent: boolean;
}
interface Lesson {
  periodNo: number;
  classGroupId: string;
  className: string;
  subject: string;
  start: string;
  items: PrepItem[];
}

const keyOf = (l: Pick<Lesson, 'periodNo' | 'classGroupId'>) => `${l.periodNo}:${l.classGroupId}`;

/** Bugünden sonraki 7 gün; hafta sonu atlanır */
function days(): { iso: string; label: string }[] {
  const out: { iso: string; label: string }[] = [];
  const base = new Date();
  for (let i = 0; out.length < 6 && i < 10; i++) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    const label = i === 0 ? 'Bugün' : i === 1 ? 'Yarın' : new Intl.DateTimeFormat('tr-TR', { weekday: 'short', day: 'numeric', month: 'short' }).format(d);
    out.push({ iso: localIso(d), label });
  }
  return out;
}

export default function DersHazirla() {
  const { gun } = useLocalSearchParams<{ gun?: string }>();
  const list = useMemo(days, []);
  // Öğleden sonra açılınca varsayılan ertesi okul günü
  const [date, setDate] = useState(gun ?? (new Date().getHours() >= 13 && list[1] ? list[1].iso : list[0]!.iso));
  const path = useSchoolPath('boards');
  const { school } = useAuth();
  const qc = useQueryClient();
  const key = [school?.id, 'boards', 'preps', date];
  const q = useQuery({ queryKey: key, queryFn: () => api<Lesson[]>(`${path}/preps?date=${date}`) });
  const [adding, setAdding] = useState<Lesson | null>(null);
  const [kind, setKind] = useState<'file' | 'link'>('file');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<Lesson | null>(null);

  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const target = (l: Lesson) => ({ date, periodNo: l.periodNo, classGroupId: l.classGroupId });

  const addFile = async (l: Lesson) => {
    const r = await DocumentPicker.getDocumentAsync({ multiple: false, copyToCacheDirectory: true });
    if (r.canceled || !r.assets[0]) return;
    const a = r.assets[0];
    setBusy(true);
    setError(null);
    try {
      await uploadFile(`${path}/preps/file?date=${date}&periodNo=${l.periodNo}&classGroupId=${l.classGroupId}`, { uri: a.uri, name: a.name, mimeType: a.mimeType, file: a.file });
      await refresh();
      setAdding(null);
      setAdded(l);
    } catch (e) {
      setError(errorText(e, 'Eklenemedi'));
    } finally {
      setBusy(false);
    }
  };
  const addLink = async (l: Lesson) => {
    setBusy(true);
    setError(null);
    try {
      await api(`${path}/preps/link`, { method: 'POST', body: { ...target(l), url: url.trim() } });
      setUrl('');
      await refresh();
      setAdding(null);
      setAdded(l);
    } catch (e) {
      setError(errorText(e, 'Eklenemedi'));
    } finally {
      setBusy(false);
    }
  };
  const copyTo = async (from: Lesson, to: Lesson) => {
    setError(null);
    try {
      await api(`${path}/preps/copy`, { method: 'POST', body: { from: target(from), to: target(to) } });
      await refresh();
      setAdded(null);
    } catch (e) {
      setError(errorText(e, 'Eklenemedi'));
    }
  };
  const remove = async (it: PrepItem) => {
    if (!(await confirm({ title: 'İçerik kaldırılsın mı?', message: `“${it.name}” bu dersten kaldırılır.`, confirmLabel: 'Kaldır', tone: 'danger' }))) return;
    try {
      await api(`${path}/preps/${it.id}`, { method: 'DELETE' });
      await refresh();
    } catch (e) {
      setError(errorText(e, 'Kaldırılamadı'));
    }
  };

  const lessons = q.data ?? [];
  const fresh = added ? lessons.find((l) => keyOf(l) === keyOf(added)) : undefined;
  // Aynı derse giren öteki sınıflar: içerik tek dokunuşla eklenir
  const twins = fresh ? lessons.filter((l) => keyOf(l) !== keyOf(fresh) && l.subject === fresh.subject && !fresh.items.every((i) => l.items.some((x) => x.name === i.name))) : [];

  return (
    <Screen back title="Derslerimi hazırla" subtitle="Tahtayı derste açınca içerik hazır olur" refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8 }}>
        {list.map((d) => (
          <Chip
            key={d.iso}
            label={d.label}
            selected={date === d.iso}
            onPress={() => {
              setDate(d.iso);
              setAdded(null);
            }}
          />
        ))}
      </ScrollView>
      <ErrorNote error={q.error} />
      {error && (
        <T size={font.md} color={colors.danger}>
          {error}
        </T>
      )}
      {fresh && fresh.items.length > 0 && (
        <Card tone="primary" style={{ gap: 8 }}>
          <T size={font.md} weight="800">
            {`${fresh.periodNo}. ders · ${fresh.className} için eklendi`}
          </T>
          <T size={font.md} color={colors.muted}>
            {fresh.items.map((i) => (i.kind === 'link' ? 'bağlantı' : i.name)).join(' · ')}
          </T>
          {twins.map((l) => (
            <Button key={keyOf(l)} size="sm" variant="secondary" icon="add" onPress={() => void copyTo(fresh, l)}>
              {`Aynısını ${l.className} ${l.periodNo}. derse de ekle`}
            </Button>
          ))}
        </Card>
      )}
      {q.isLoading ? (
        <Loading />
      ) : !lessons.length ? (
        <Empty icon="time-outline" title="Bu gün dersiniz yok" text="Ders programınızdaki dersler burada görünür." />
      ) : (
        <Card style={{ padding: 0 }}>
          {lessons.map((l, i) => (
            <View key={keyOf(l)} style={{ paddingHorizontal: 14, paddingVertical: 12, gap: 8, borderTopWidth: i ? 1 : 0, borderTopColor: colors.divider }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.ink }} numberOfLines={1}>
                    {`${l.periodNo}. ders · ${l.className}`}
                  </Text>
                  <T size={font.sm} color={colors.muted} lines={1}>
                    {`${l.subject} · ${l.start.replace(':', '.')}`}
                  </T>
                </View>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setAdding(l);
                    setKind('file');
                    setError(null);
                  }}
                  style={({ pressed }) => ({ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 99, backgroundColor: l.items.length ? colors.primarySoft : colors.card, borderWidth: 1, borderColor: l.items.length ? colors.primarySoft : colors.borderStrong, opacity: pressed ? 0.7 : 1 })}
                >
                  <Text style={{ fontSize: font.md, fontWeight: '800', color: l.items.length ? colors.primary : colors.ink }}>{l.items.length ? `${l.items.length} içerik` : 'İçerik ekle'}</Text>
                </Pressable>
              </View>
              {l.items.map((it) => (
                <View key={it.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Icon name={it.kind === 'link' ? 'link' : 'paperclip'} size={16} color={colors.muted} />
                  <T size={font.md} lines={1} style={{ flex: 1 }}>
                    {it.name}
                  </T>
                  {it.sent ? (
                    <T size={font.sm} color={colors.faint}>
                      tahtaya gitti
                    </T>
                  ) : (
                    <DeleteIconButton label={`${it.name} kaldır`} size={30} onPress={() => void remove(it)} />
                  )}
                </View>
              ))}
            </View>
          ))}
        </Card>
      )}
      <Sheet open={Boolean(adding)} onClose={() => setAdding(null)}>
        {adding && (
          <View style={{ gap: 12 }}>
            <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>{`${adding.periodNo}. ders · ${adding.className}`}</Text>
            <Segmented
              options={[
                { value: 'file', label: 'Dosya' },
                { value: 'link', label: 'Bağlantı' },
              ]}
              value={kind}
              onChange={setKind}
            />
            {kind === 'file' ? (
              <Button icon="paperclip" loading={busy} disabled={busy} onPress={() => void addFile(adding)}>
                Dosya seç
              </Button>
            ) : (
              <>
                <Field label="Adres" value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="Ör. geogebra.org/m/abc123" />
                <Button icon="add" loading={busy} disabled={busy || url.trim().length < 4} onPress={() => void addLink(adding)}>
                  Ekle
                </Button>
              </>
            )}
            {error && (
              <T size={font.md} color={colors.danger}>
                {error}
              </T>
            )}
            <T size={font.sm} color={colors.faint}>
              Kart yalnızca bu dersi siz açınca çıkar. İçerik ders gününün sonunda silinir.
            </T>
          </View>
        )}
      </Sheet>
    </Screen>
  );
}
