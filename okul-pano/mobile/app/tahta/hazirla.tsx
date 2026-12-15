import { errorText } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { api, uploadFile } from '../../src/api.ts';
import { useAuth, useSchoolPath } from '../../src/auth.tsx';
import { localIso } from '../../src/day.ts';
import { Sheet } from '../../src/sheet.tsx';
import { Text } from '../../src/text.tsx';
import { colors, font } from '../../src/theme.ts';
import { Button, Card, Chip, confirm, DeleteIconButton, Empty, ErrorNote, Field, Icon, Loading, Screen, Segmented, T } from '../../src/ui.tsx';

/*
 * Dersi önceden hazırlama (tasarım 4A): öğretmen derslerinin listesinden bir derse dosya ya da bağlantı ekler. Aynı gün
 * aynı sınıfta aynı dersin bütün saatleri tek satırdır (içerik bir kez eklenir). O derste tahtayı kendisi açınca tahtada
 * "Bu ders için hazırladıklarınız" kartı çıkar; tahta o derste zaten açıksa içerik hemen gider. Dosyalar tahtada
 * "Gelen dosyalar" içinde dersin adıyla açılan klasöre kaydedilir. Görevlendirilen öğretmene ve internetsiz kodla açılışa
 * çıkmaz. İçerik ders gününün sonunda silinir. Eklenenlerin hepsi altta tek listede görünür ve oradan kaldırılır.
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
  periodNos: number[];
  classGroupId: string;
  className: string;
  subject: string;
  start: string;
  end: string;
  items: PrepItem[];
}
interface AllItem extends PrepItem {
  date: string;
  className: string | null;
  subject: string | null;
  start: string | null;
}

/** "2. ders", ardışık saatler "3–4. ders", dağınık saatler "2, 5. ders" */
const periodsLabel = (nos: number[]) => {
  const s = [...nos].sort((a, b) => a - b);
  const run = s.every((n, i) => !i || n === s[i - 1]! + 1);
  return `${s.length > 1 && run ? `${s[0]}–${s.at(-1)}` : s.join(', ')}. ders`;
};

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
  // Varsayılan bugün; bugün dersi kalmadıysa (ya da bugün okul günü değilse) ertesi okul günü
  const [date, setDate] = useState(gun ?? list[0]!.iso);
  const [picked, setPicked] = useState(Boolean(gun));
  const path = useSchoolPath('boards');
  const { school } = useAuth();
  const qc = useQueryClient();
  const key = [school?.id, 'boards', 'preps', date];
  const q = useQuery({ queryKey: key, queryFn: () => api<Lesson[]>(`${path}/preps?date=${date}`) });
  const allKey = [school?.id, 'boards', 'preps', 'all'];
  const all = useQuery({ queryKey: allKey, queryFn: () => api<AllItem[]>(`${path}/preps/all`) });
  useEffect(() => {
    if (picked || !q.data || date !== localIso(new Date()) || !list[1]) return;
    const now = new Date();
    const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    if (!q.data.some((l) => l.end > hm)) setDate(list[1].iso);
    setPicked(true);
  }, [q.data, picked, date, list]);
  const [sentNote, setSentNote] = useState(false);
  const [adding, setAdding] = useState<Lesson | null>(null);
  const [kind, setKind] = useState<'file' | 'link'>('file');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<Lesson | null>(null);

  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: key }), qc.invalidateQueries({ queryKey: allKey })]);
  const target = (l: Lesson) => ({ date, periodNo: l.periodNo, classGroupId: l.classGroupId });

  const addFile = async (l: Lesson) => {
    const r = await DocumentPicker.getDocumentAsync({ multiple: false, copyToCacheDirectory: true });
    if (r.canceled || !r.assets[0]) return;
    const a = r.assets[0];
    setBusy(true);
    setError(null);
    try {
      const r = await uploadFile<{ sent?: boolean }>(`${path}/preps/file?date=${date}&periodNo=${l.periodNo}&classGroupId=${l.classGroupId}`, { uri: a.uri, name: a.name, mimeType: a.mimeType, file: a.file });
      setSentNote(Boolean(r?.sent));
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
      const r = await api<{ sent?: boolean }>(`${path}/preps/link`, { method: 'POST', body: { ...target(l), url: url.trim() } });
      setSentNote(Boolean(r?.sent));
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
      const r = await api<{ sent?: boolean }>(`${path}/preps/copy`, { method: 'POST', body: { from: target(from), to: target(to) } });
      if (r?.sent) setSentNote(true);
      await refresh();
      setAdded(null);
    } catch (e) {
      setError(errorText(e, 'Eklenemedi'));
    }
  };
  const remove = async (it: PrepItem) => {
    const message = it.sent ? `“${it.name}” listeden kaldırılır. Tahtaya gitmiş dosya gün sonunda tahtadan da silinir.` : `“${it.name}” bu dersten kaldırılır.`;
    if (!(await confirm({ title: 'İçerik kaldırılsın mı?', message, confirmLabel: 'Kaldır', tone: 'danger' }))) return;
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
              setPicked(true);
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
            {`${periodsLabel(fresh.periodNos)} · ${fresh.className} için eklendi`}
          </T>
          <T size={font.md} color={colors.muted}>
            {fresh.items.map((i) => (i.kind === 'link' ? 'bağlantı' : i.name)).join(' · ')}
          </T>
          {sentNote && (
            <T size={font.md} weight="700" color={colors.success}>
              Tahta bu derste açık olduğu için içerik tahtaya gönderildi.
            </T>
          )}
          {twins.map((l) => (
            <Button key={keyOf(l)} size="sm" variant="secondary" icon="add" onPress={() => void copyTo(fresh, l)}>
              {`Aynısını ${l.className} ${periodsLabel(l.periodNos)} için de ekle`}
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
                    {`${periodsLabel(l.periodNos)} · ${l.className}`}
                  </Text>
                  <T size={font.sm} color={colors.muted} lines={1}>
                    {`${l.subject} · ${l.start.replace(':', '.')}`}
                  </T>
                </View>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setAdding(l);
                    setSentNote(false);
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
                  {it.sent && (
                    <T size={font.sm} color={colors.faint}>
                      tahtaya gitti
                    </T>
                  )}
                  <DeleteIconButton label={`${it.name} kaldır`} size={30} onPress={() => void remove(it)} />
                </View>
              ))}
            </View>
          ))}
        </Card>
      )}
      {/* Eklediklerim: bütün günlerdeki içerik tek listede; aynı derse eklenen öteki içerikler silinmez, hepsi burada görünür */}
      {Boolean(all.data?.length) && (
        <>
          <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.muted, marginTop: 4 }}>{`Eklediklerim · ${all.data!.length}`}</Text>
          <Card style={{ padding: 0 }}>
            {all.data!.map((it, i) => (
              <View key={it.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: colors.divider }}>
                <Icon name={it.kind === 'link' ? 'link' : 'paperclip'} size={16} color={colors.muted} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <T size={font.md} weight="700" lines={1}>
                    {it.name}
                  </T>
                  <T size={font.sm} color={colors.faint} lines={1}>
                    {[list.find((d) => d.iso === it.date)?.label ?? it.date.split('-').reverse().join('.'), it.className, it.subject, it.sent ? 'tahtaya gitti' : null].filter(Boolean).join(' · ')}
                  </T>
                </View>
                <DeleteIconButton label={`${it.name} kaldır`} size={30} onPress={() => void remove(it)} />
              </View>
            ))}
          </Card>
        </>
      )}
      <Sheet open={Boolean(adding)} onClose={() => setAdding(null)}>
        {adding && (
          <View style={{ gap: 12 }}>
            <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>{`${periodsLabel(adding.periodNos)} · ${adding.className}`}</Text>
            <T size={font.sm} color={colors.muted} style={{ marginTop: -8 }}>
              {adding.periodNos.length > 1 ? `${adding.subject} · içerik bütün saatler için bir kez eklenir` : adding.subject}
            </T>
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
              Kart yalnızca bu dersi siz açınca çıkar; tahta bu derste zaten açıksa içerik hemen gider. Dosyalar tahtada “Gelen
              dosyalar” içinde dersin adıyla açılan klasöre kaydedilir. İçerik ders gününün sonunda silinir.
            </T>
          </View>
        )}
      </Sheet>
    </Screen>
  );
}
