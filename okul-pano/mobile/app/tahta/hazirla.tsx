import { errorText } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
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

/** Bir derse en çok içerik ve dosya başına sınır (sunucudaki sınırlarla aynı) */
const PREP_MAX = 10;
const FILE_MAX_MB = 50;

/** Yükleme sırası (tasarım 1B): dosyalar tek tek gider; her biri ders satırında adı ve yüzdesiyle görünür */
interface Upload {
  id: string;
  date: string;
  lesson: Lesson;
  name: string;
  pct: number | null;
  state: 'queued' | 'up' | 'error';
  error?: string;
  asset: { uri: string; name: string; mimeType?: string | null; file?: File };
}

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

  const [uploads, setUploads] = useState<Upload[]>([]);
  const patch = (id: string, v: Partial<Upload>) => setUploads((x) => x.map((u) => (u.id === id ? { ...u, ...v } : u)));
  const seq = useRef(0);
  const pending = (l: Lesson) => uploads.filter((u) => u.date === date && keyOf(u.lesson) === keyOf(l) && u.state !== 'error').length;

  // Birden çok dosya seçilir; alt sayfa hemen kapanır, yükleme ders satırında sürer. Android'de dosya önbelleğe
  // kopyalanmaz (büyük ya da buluttaki dosyada kopyalama uygulamayı bekletiyordu); dosya doğrudan gönderilir
  const pickFiles = async (l: Lesson) => {
    const r = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: Platform.OS !== 'android' });
    if (r.canceled || !r.assets.length) return;
    setAdding(null);
    setError(null);
    setSentNote(false);
    const room = Math.max(0, PREP_MAX - l.items.length - pending(l));
    const take = r.assets.slice(0, room);
    if (r.assets.length > take.length) setError(`Bir derse en çok ${PREP_MAX} içerik eklenebilir. ${take.length ? `İlk ${take.length} dosya ekleniyor.` : 'Dosya eklenmedi.'}`);
    setUploads((x) => [
      ...x,
      ...take.map((a): Upload => {
        const big = (a.size ?? 0) > FILE_MAX_MB * 1024 * 1024;
        return {
          id: `u${++seq.current}`,
          date,
          lesson: l,
          name: a.name,
          pct: null,
          state: big ? 'error' : 'queued',
          error: big ? `Dosya en çok ${FILE_MAX_MB} MB olabilir.` : undefined,
          asset: { uri: a.uri, name: a.name, mimeType: a.mimeType, file: a.file },
        };
      }),
    ]);
  };
  // Sıradaki dosya, önceki bitince başlar
  useEffect(() => {
    if (uploads.some((u) => u.state === 'up')) return;
    const u = uploads.find((x) => x.state === 'queued');
    if (!u) return;
    patch(u.id, { state: 'up', pct: 0 });
    void (async () => {
      try {
        const r = await uploadFile<{ sent?: boolean }>(`${path}/preps/file?date=${u.date}&periodNo=${u.lesson.periodNo}&classGroupId=${u.lesson.classGroupId}`, u.asset, (p) => {
          if (p.phase === 'upload') patch(u.id, { pct: p.percent });
        });
        if (r?.sent) setSentNote(true);
        await Promise.all([qc.invalidateQueries({ queryKey: [school?.id, 'boards', 'preps', u.date] }), qc.invalidateQueries({ queryKey: allKey })]);
        setUploads((x) => x.filter((y) => y.id !== u.id));
        setAdded(u.lesson);
      } catch (e) {
        patch(u.id, { state: 'error', error: errorText(e, 'Yüklenemedi') });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploads]);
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
      {/* Eklenince: tahtaya gittiyse bilgi ve aynı derse giren öteki sınıflar için tek dokunuşla ekleme */}
      {fresh && (sentNote || twins.length > 0) && (
        <Card style={{ gap: 8, backgroundColor: colors.primarySoft, borderColor: colors.primarySoft }}>
          {sentNote && (
            <T size={font.md} weight="700" color={colors.ink}>
              Tahta bu derste açık olduğu için içerik tahtaya gönderildi.
            </T>
          )}
          {twins.length > 0 && (
            <T size={font.md} weight="800" color={colors.ink}>
              {`${fresh.subject} dersi başka sınıfta da var`}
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
                  accessibilityLabel={`${periodsLabel(l.periodNos)} ${l.className} için içerik ekle`}
                  onPress={() => {
                    setAdding(l);
                    setSentNote(false);
                    setKind('file');
                    setError(null);
                  }}
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 99, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.borderStrong, opacity: pressed ? 0.7 : 1 })}
                >
                  <Icon name="add" size={15} color={colors.ink} />
                  <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.ink }}>Ekle</Text>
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
              {uploads
                .filter((u) => u.date === date && keyOf(u.lesson) === keyOf(l))
                .map((u) => (
                  <View key={u.id} style={{ gap: 5 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Icon name="paperclip" size={16} color={u.state === 'error' ? colors.danger : colors.muted} />
                      <T size={font.md} lines={1} style={{ flex: 1 }} color={u.state === 'queued' ? colors.faint : colors.ink}>
                        {u.name}
                      </T>
                      {u.state === 'up' ? (
                        <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.primary, fontVariant: ['tabular-nums'] }}>{u.pct === null ? '…' : `%${u.pct}`}</Text>
                      ) : u.state === 'queued' ? (
                        <T size={font.sm} color={colors.faint}>
                          sırada
                        </T>
                      ) : (
                        <>
                          {!u.error?.includes('MB') && (
                            <Pressable accessibilityRole="button" onPress={() => patch(u.id, { state: 'queued', error: undefined, pct: null })} hitSlop={8}>
                              <Text style={{ fontSize: font.sm, fontWeight: '800', color: colors.primary }}>Yeniden dene</Text>
                            </Pressable>
                          )}
                          <DeleteIconButton label={`${u.name} listeden çıkar`} size={30} onPress={() => setUploads((x) => x.filter((y) => y.id !== u.id))} />
                        </>
                      )}
                    </View>
                    {u.state === 'up' && (
                      <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.divider, overflow: 'hidden' }}>
                        <View style={{ width: `${u.pct ?? 0}%`, height: '100%', borderRadius: 3, backgroundColor: colors.primary }} />
                      </View>
                    )}
                    {u.state === 'error' && (
                      <T size={font.sm} color={colors.danger}>
                        {u.error}
                      </T>
                    )}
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
              {`${adding.subject} · ${adding.items.length + pending(adding)} / ${PREP_MAX} içerik${adding.periodNos.length > 1 ? ' · bütün saatler için bir kez eklenir' : ''}`}
            </T>
            <Segmented
              options={[
                { value: 'file', label: 'Dosya' },
                { value: 'link', label: 'Bağlantı' },
              ]}
              value={kind}
              onChange={setKind}
            />
            {adding.items.length + pending(adding) >= PREP_MAX ? (
              <T size={font.md} color={colors.warning} weight="700">
                {`Bu derse en çok ${PREP_MAX} içerik eklenebilir. Yenisini eklemek için önce birini kaldırın.`}
              </T>
            ) : kind === 'file' ? (
              <>
                <Button icon="paperclip" onPress={() => void pickFiles(adding)}>
                  Dosya seç
                </Button>
                <T size={font.sm} color={colors.muted}>
                  {`Birden çok dosya seçebilirsiniz. PDF, resim, sunu, Word, Excel, ses ya da video; dosya başına en çok ${FILE_MAX_MB} MB.`}
                </T>
              </>
            ) : (
              <>
                <Field label="Adres" value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="Ör. geogebra.org/m/abc123" />
                <T size={font.sm} color={colors.muted}>
                  Dersi açtığınızda tahtadaki kartta düğme olarak çıkar; dokununca sayfa tahtanın tarayıcısında açılır.
                </T>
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
