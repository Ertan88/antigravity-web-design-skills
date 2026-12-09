import { errorText } from '@okulpano/shared';
import { classLabel, gradeLabel } from '../../src/day.ts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { sharedRoomLabels } from '@okulpano/shared/schoolName';
import { useSchoolInfo } from '../../src/data.ts';
import { api } from '../../src/api.ts';
import { useAuth, useSchoolPath } from '../../src/auth.tsx';
import { useBoards } from '../../src/boards.tsx';
import { Text } from '../../src/text.tsx';
import { colors, dark, font } from '../../src/theme.ts';
import { Button, Card, Chip, ErrorNote, Field, Loading, Screen, Segmented, T } from '../../src/ui.tsx';

/*
 * Tahtayı okula bağlama ve düzenleme (tasarım A): tahtadaki bağlama karekodu okutulunca (?kod=), kurulum anahtarıyla
 * bağlanmış tahtanın karekodu okutulunca ya da listeden (?id=). Sınıflar düzey sekmeleriyle (9 · 10 · 11 · 12) seçilir.
 * Sınıf tahtasında sınıf ve kat (nöbet yerlerinden); atölye ve laboratuvarda adı, kullanan sınıflar ve yalnızca o
 * sınıfların dersleri (kat sorulmaz). Meslek öğretmeni yalnızca atölyenin sınıflarını ve derslerini değiştirir (?oda=1).
 */

interface Options {
  floors: string[];
  classes: { id: string; name: string }[];
  classSubjects: Record<string, string[]>;
  canManage: boolean;
  canEditRoom: boolean;
}

/** Düzey sekmesi: "9. Sınıf"; ana program dışındakiler önekiyle ("ATP 10. Sınıf") */
const levelOf = (name: string) => gradeLabel(name);

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card style={{ gap: 10, borderRadius: 22 }}>
      <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.muted }}>{title}</Text>
      {children}
    </Card>
  );
}

/** Düzey sekmeleri ve o düzeyin şubeleri */
function ClassPicker({ classes, selected, onToggle, single }: { classes: { id: string; name: string }[]; selected: string[]; onToggle: (id: string) => void; single?: boolean }) {
  const levels = useMemo(() => {
    const m = new Map<string, { id: string; name: string }[]>();
    for (const c of classes) m.set(levelOf(c.name), [...(m.get(levelOf(c.name)) ?? []), c]);
    return [...m.entries()];
  }, [classes]);
  const firstSel = classes.find((c) => selected.includes(c.id));
  const [level, setLevel] = useState<string | null>(null);
  const active = level ?? (firstSel ? levelOf(firstSel.name) : (levels[0]?.[0] ?? null));
  const list = levels.find(([l]) => l === active)?.[1] ?? [];
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {levels.map(([l, cs]) => {
          const on = l === active;
          const n = cs.filter((c) => selected.includes(c.id)).length;
          return (
            <Pressable
              key={l}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              onPress={() => setLevel(l)}
              style={{ minWidth: 54, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, alignItems: 'center', backgroundColor: on ? colors.brand : dark ? 'rgba(255,255,255,0.08)' : '#f1f0ee' }}
            >
              <Text style={{ fontWeight: '800', fontSize: font.md, color: on ? (dark ? '#0b1220' : '#fff') : colors.muted }}>
                {l}
                {n && !single ? ` · ${n}` : ''}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {list.map((c) => (
          <Chip key={c.id} label={classLabel(c.name)} selected={selected.includes(c.id)} onPress={() => onToggle(c.id)} />
        ))}
      </View>
    </View>
  );
}

export default function TahtaBagla() {
  const { kod, id, oda, geri } = useLocalSearchParams<{ kod?: string; id?: string; oda?: string; geri?: string }>();
  const { school } = useAuth();
  const qc = useQueryClient();
  const base = useSchoolPath('boards');
  const opts = useQuery({ queryKey: [school?.id, 'boards', 'options'], queryFn: () => api<Options>(`${base}/options`) });
  const boards = useBoards();
  const board = id ? boards.data?.find((b) => b.id === id) : undefined;
  const roomOnly = oda === '1';
  const info = useSchoolInfo();
  // Okul türüne göre: mesleki okulda "Atölye / laboratuvar", diğerlerinde "Laboratuvar / ortak derslik"
  const room = sharedRoomLabels(info.data?.name ?? '', info.data?.settings?.schoolType);

  const [kind, setKind] = useState<'class' | 'workshop'>('class');
  const [classId, setClassId] = useState<string | null>(null);
  const [floor, setFloor] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [named, setNamed] = useState(false);
  const [roomClasses, setRoomClasses] = useState<string[]>([]);
  const [roomSubjects, setRoomSubjects] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (loaded || !board) return;
    setKind(board.kind);
    setClassId(board.classGroupId);
    setFloor(board.floor);
    setName(board.needsSetup ? '' : board.name);
    setNamed(!board.needsSetup);
    setRoomClasses(board.roomClassIds);
    setRoomSubjects(board.roomSubjects);
    setLoaded(true);
  }, [board, loaded]);

  const classes = useMemo(() => opts.data?.classes ?? [], [opts.data]);
  const className = useMemo(() => classes.find((c) => c.id === classId)?.name, [classes, classId]);
  // Sınıf seçilince ad kendiliğinden dolar (elle değiştirilmediyse)
  useEffect(() => {
    if (kind === 'class' && className && !named) setName(`${classLabel(className)} tahtası`);
  }, [kind, className, named]);
  // Atölye dersleri: yalnızca seçilen sınıfların dersleri
  const offered = useMemo(() => [...new Set(roomClasses.flatMap((c) => opts.data?.classSubjects?.[c] ?? []))].sort((a, b) => a.localeCompare(b, 'tr')), [roomClasses, opts.data]);
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const ready = roomOnly ? true : Boolean(name.trim() && (kind === 'workshop' || classId));

  const save = async () => {
    setBusy(true);
    setError(null);
    let paired: string | null = null;
    try {
      const subjects = roomSubjects.filter((x) => offered.includes(x));
      if (roomOnly && id) {
        await api(`${base}/${id}/room`, { method: 'PUT', body: { roomClassIds: roomClasses, roomSubjects: subjects } });
      } else {
        const body = { name: name.trim(), kind, classGroupId: kind === 'class' ? classId : null, floor: kind === 'class' ? floor : null, roomClassIds: roomClasses, roomSubjects: subjects };
        if (kod) paired = (await api<{ id: string }>(`${base}/pair`, { method: 'POST', body: { ...body, code: kod } })).id;
        else if (id) await api(`${base}/${id}`, { method: 'PUT', body });
      }
      await qc.invalidateQueries({ queryKey: [school?.id, 'boards'] });
      // Yeni bağlanan ya da kurulumu bitmemiş tahta: kurulum listesine (tasarım B) devam edilir
      const unfinished = board && !roomOnly && !(board.setup?.done ?? true);
      if (geri === '1') router.back();
      else if (paired) router.replace(`/tahta/kurulum?id=${paired}`);
      else if (id && unfinished) router.replace(`/tahta/kurulum?id=${id}`);
      else if (id) router.replace(`/tahta/${id}`);
      else router.replace('/tahta');
    } catch (e) {
      setError(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(false);
    }
  };

  const title = kod ? 'Tahtayı okula bağla' : roomOnly ? `${room.one} ayarı` : 'Tahtayı düzenle';
  if (opts.isLoading || (id && boards.isLoading)) return <Screen back title={title}>{<Loading />}</Screen>;
  if (!kod && id && !board) return <Screen back title={title}>{<ErrorNote error={new Error('Tahta bulunamadı.')} />}</Screen>;

  return (
    <Screen back title={title} subtitle={kod ? `Kod ${kod}` : board?.name}>
      <ErrorNote error={opts.error} />
      {!roomOnly && (
        <Section title="Tahta nerede?">
          <Segmented
            value={kind}
            onChange={(v) => setKind(v)}
            options={[
              { value: 'class', label: 'Sınıf' },
              { value: 'workshop', label: room.one },
            ]}
          />
        </Section>
      )}
      {!roomOnly && kind === 'class' && (
        <>
          <Section title="Sınıf">
            <ClassPicker classes={classes} selected={classId ? [classId] : []} onToggle={(c) => setClassId(c)} single />
          </Section>
          {(opts.data?.floors ?? []).length > 0 && (
            <Section title="Kat">
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {(opts.data?.floors ?? []).map((f) => (
                  <Chip key={f} label={f} selected={floor === f} onPress={() => setFloor(floor === f ? null : f)} />
                ))}
              </View>
              <T size={font.sm} color={colors.muted}>
                O katın nöbetçisi tahtayı açıp kilitleyebilir.
              </T>
            </Section>
          )}
        </>
      )}
      {kind === 'workshop' && (
        <>
          <Section title={room.usedBy}>
            <ClassPicker classes={classes} selected={roomClasses} onToggle={(c) => setRoomClasses(toggle(roomClasses, c))} />
          </Section>
          <Section title={`${room.lessons}${roomClasses.length ? ` · ${classes.filter((c) => roomClasses.includes(c.id)).map((c) => classLabel(c.name)).join(', ')}` : ''}`}>
            {offered.length ? (
              <>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {offered.map((x) => (
                    <Chip key={x} label={x} icon={roomSubjects.includes(x) ? 'checkmark' : undefined} selected={roomSubjects.includes(x)} onPress={() => setRoomSubjects(toggle(roomSubjects, x))} />
                  ))}
                </View>
                <T size={font.sm} color={colors.muted}>
                  O saatte bu derslerden biri varsa tahtada dersi ve öğretmeni yazar.
                </T>
              </>
            ) : (
              <T size={font.sm} color={colors.muted}>
                Önce kullanan sınıfları seçin; o sınıfların dersleri burada listelenir.
              </T>
            )}
          </Section>
        </>
      )}
      {!roomOnly && (
        <Section title="Adı">
          <Field
            label=""
            value={name}
            onChangeText={(v) => {
              setName(v);
              setNamed(true);
            }}
            maxLength={60}
            placeholder={kind === 'workshop' ? room.example : 'ör. 10-A tahtası'}
          />
        </Section>
      )}
      {error && (
        <T size={font.md} color={colors.danger}>
          {error}
        </T>
      )}
      <Button loading={busy} disabled={!ready || busy} onPress={() => void save()}>
        {kod ? 'Bağla' : 'Kaydet'}
      </Button>
    </Screen>
  );
}
