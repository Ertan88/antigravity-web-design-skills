import { errorText, zoneKey } from '@okulpano/shared';
import { classLabel, gradeLabel } from '../../src/day.ts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Pressable, View } from 'react-native';
import { sharedRoomLabels } from '@okulpano/shared/schoolName';
import { useSchoolInfo } from '../../src/data.ts';
import { api } from '../../src/api.ts';
import { useAuth, useSchoolPath } from '../../src/auth.tsx';
import { useBoards } from '../../src/boards.tsx';
import { RoomConflictsSheet } from '../../src/roomConflicts.tsx';
import { ZoneRenameSheet } from '../../src/zoneRename.tsx';
import { Text } from '../../src/text.tsx';
import { colors, dark, font } from '../../src/theme.ts';
import { Button, Card, Chip, ErrorNote, Field, Icon, Loading, Screen, Segmented, T, ToggleRow } from '../../src/ui.tsx';

/*
 * Tahtayı okula bağlama ve düzenleme: tahtadaki bağlama karekodu okutulunca (?kod=), kurulum anahtarıyla bağlanmış
 * tahtanın karekodu okutulunca ya da listeden (?id=). Adım adım sihirbaz (tasarım A), her ekranda bir soru:
 *   Sınıf: Tahta nerede → Sınıf → Kat → Ad ve yer → Kullanım → Son kontrol
 *   Atölye ve laboratuvar: Tahta nerede → Ad ve yer → Kullanan sınıflar → Dersler → Hangi alanda → Kullanım → Son kontrol
 * Atölyede kat sorulmaz; alan (ör. "Atölye binası") kat planında aynı adlı bölümü kurar ve listede başlık olur.
 * Kurulmuş tahtanın düzenlemesi "Son kontrol"den açılır; satıra dokunulunca o adıma gidilir, "Devam" geri getirir.
 * Meslek öğretmeni yalnızca atölyenin sınıflarını ve derslerini değiştirir (?oda=1, tek ekran).
 */

interface Options {
  floors: string[];
  zones?: string[];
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

type StepKey = 'kind' | 'class' | 'floor' | 'name' | 'usedBy' | 'lessons' | 'zone' | 'rules' | 'review';
const VOLUMES = [null, 50, 60, 70, 80, 90, 100] as const;

/** Son kontrolde bir satır: dokununca o adıma gidilir */
function ReviewRow({ label, value, onPress, missing }: { label: string; value: string; onPress: () => void; missing?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${value}. Değiştir`} onPress={onPress} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, borderTopWidth: 1, borderTopColor: colors.border, opacity: pressed ? 0.6 : 1 })}>
      <Text style={{ width: 118, fontSize: font.md, color: colors.muted }}>{label}</Text>
      <Text style={{ flex: 1, fontSize: font.md, fontWeight: '700', color: missing ? colors.danger : colors.ink }}>{value}</Text>
      <Icon name="chevron-forward" size={16} color={colors.faint} />
    </Pressable>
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
  const settings = info.data?.settings;
  // Okul türüne göre: mesleki okulda "Atölye / laboratuvar", diğerlerinde "Laboratuvar / ortak derslik"
  const room = sharedRoomLabels(info.data?.name ?? '', settings?.schoolType);

  const [kind, setKind] = useState<'class' | 'workshop'>('class');
  const [classId, setClassId] = useState<string | null>(null);
  const [floor, setFloor] = useState<string | null>(null);
  const [renameZone, setRenameZone] = useState<string | null>(null);
  const [zoneNote, setZoneNote] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [placeName, setPlaceName] = useState('');
  const [roomClasses, setRoomClasses] = useState<string[]>([]);
  const [roomSubjects, setRoomSubjects] = useState<string[]>([]);
  const [zone, setZone] = useState('');
  const [conflicts, setConflicts] = useState(false);
  const [newZone, setNewZone] = useState(false);
  const [breakExempt, setBreakExempt] = useState(false);
  const [volumeMax, setVolumeMax] = useState<number | null>(null);
  const [noiseOff, setNoiseOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [step, setStep] = useState(0);
  // Son kontrolden bir adıma gidildiyse "Devam" son kontrole geri döner
  const [fromReview, setFromReview] = useState(false);

  const floors = useMemo(() => opts.data?.floors ?? [], [opts.data]);
  const steps = useMemo<StepKey[]>(
    // Sıra: Tahta nerede?, Tahta adı, Sınıf ya da atölye/laboratuvar adı, Kat ya da Alan
    () => (kind === 'class' ? ['kind', 'name', 'class', ...(floors.length ? (['floor'] as const) : []), 'rules', 'review'] : ['kind', 'name', 'usedBy', 'lessons', 'zone', 'rules', 'review']),
    [kind, floors.length],
  );
  const current = steps[Math.min(step, steps.length - 1)]!;

  useEffect(() => {
    // Seçenekler (kat listesi) gelmeden adım sayısı bilinmez
    if (loaded || !board || !opts.data) return;
    setKind(board.kind);
    setClassId(board.classGroupId);
    setFloor(board.floor);
    setName(board.needsSetup ? '' : board.name);
    setPlaceName(board.placeName ?? '');
    setRoomClasses(board.roomClassIds);
    setRoomSubjects(board.roomSubjects);
    setZone(board.zone ?? '');
    setBreakExempt(board.breakExempt);
    setVolumeMax(board.volumeMax ?? null);
    setNoiseOff(Boolean(board.noiseOff));
    // Kurulmuş tahta: özet açılır, değiştirilecek adıma oradan gidilir
    if (!board.needsSetup) setStep(board.kind === 'class' ? (floors.length ? 5 : 4) : 6);
    setLoaded(true);
  }, [board, loaded, floors.length, opts.data]);

  const classes = useMemo(() => opts.data?.classes ?? [], [opts.data]);
  const className = useMemo(() => classes.find((c) => c.id === classId)?.name, [classes, classId]);
  // Atölye dersleri: yalnızca seçilen sınıfların dersleri
  const offered = useMemo(() => [...new Set(roomClasses.flatMap((c) => opts.data?.classSubjects?.[c] ?? []))].sort((a, b) => a.localeCompare(b, 'tr')), [roomClasses, opts.data]);
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const zones = opts.data?.zones ?? [];
  const knownZone = zones.find((z) => zoneKey(z) === zoneKey(zone));

  // Adımın eksiği (varsa "Devam" bu yazıyla durur)
  const problem = (k: StepKey): string | null => (k === 'class' && !classId ? 'Bir sınıf seçin.' : k === 'name' && kind === 'workshop' && !name.trim() ? `${room.one} adını yazın.` : null);

  const go = (to: number) => {
    setError(null);
    setStep(Math.max(0, Math.min(steps.length - 1, to)));
  };
  const next = () => {
    const p = problem(current);
    if (p) return setError(p);
    const review = steps.length - 1;
    if (fromReview) {
      setFromReview(false);
      return go(review);
    }
    go(step + 1);
  };
  const back = () => {
    if (fromReview && current !== 'review') {
      setFromReview(false);
      return go(steps.length - 1);
    }
    if (step > 0 && !(current === 'review' && board && !board.needsSetup)) return go(step - 1);
    router.back();
  };
  const jump = (k: StepKey) => {
    setFromReview(true);
    go(steps.indexOf(k));
  };

  // Telefonun geri tuşu da bir önceki adıma döner
  const backRef = useRef(back);
  backRef.current = back;
  useEffect(() => {
    if (roomOnly) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      backRef.current();
      return true;
    });
    return () => sub.remove();
  }, [roomOnly]);

  const save = async () => {
    const missing = steps.map(problem).find(Boolean);
    if (!roomOnly && missing) return setError(missing);
    setBusy(true);
    setError(null);
    let paired: string | null = null;
    try {
      const subjects = roomSubjects.filter((x) => offered.includes(x));
      if (roomOnly && id) {
        await api(`${base}/${id}/room`, { method: 'PUT', body: { roomClassIds: roomClasses, roomSubjects: subjects } });
      } else {
        const workshop = kind === 'workshop';
        const body = {
          // Sınıf tahtasında görünen adı sunucu sınıftan yazar
          ...(workshop ? { name: name.trim() } : {}),
          kind,
          classGroupId: workshop ? null : classId,
          floor: workshop ? null : floor,
          zone: workshop ? zone.trim() || null : null,
          placeName: placeName.trim() || null,
          roomClassIds: roomClasses,
          roomSubjects: subjects,
          breakExempt,
          volumeMax,
          noiseOff,
        };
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

  const usedByPicker = <ClassPicker classes={classes} selected={roomClasses} onToggle={(c) => setRoomClasses(toggle(roomClasses, c))} />;
  const lessonsPicker = offered.length ? (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {offered.map((x) => (
          <Chip key={x} label={x} icon={roomSubjects.includes(x) ? 'checkmark' : undefined} selected={roomSubjects.includes(x)} onPress={() => setRoomSubjects(toggle(roomSubjects, x))} />
        ))}
      </View>
      <T size={font.sm} color={colors.muted}>
        O saatte bu derslerden biri varsa tahtada dersi ve öğretmeni yazar.
      </T>
      {board?.kind === 'workshop' && Boolean(board.roomConflicts?.total) && (
        <>
          <Pressable
            accessibilityRole="button"
            onPress={() => setConflicts(true)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              borderRadius: 12,
              paddingHorizontal: 12,
              paddingVertical: 10,
              borderWidth: 1,
              borderColor: board.roomConflicts!.open ? colors.warningBorder : colors.borderStrong,
              backgroundColor: board.roomConflicts!.open ? colors.warningSoft : colors.card,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Icon name={board.roomConflicts!.open ? 'alert-triangle' : 'checkmark'} size={18} color={board.roomConflicts!.open ? colors.warning : colors.success} />
            <Text style={{ flex: 1, fontSize: font.md, fontWeight: '800', color: colors.ink }}>Çakışan saatler</Text>
            <Text style={{ fontSize: font.sm, fontWeight: '800', color: board.roomConflicts!.open ? colors.warning : colors.muted }}>
              {board.roomConflicts!.open ? `${board.roomConflicts!.open} seçilmedi` : `${board.roomConflicts!.total} saat seçildi`}
            </Text>
          </Pressable>
          <T size={font.sm} color={colors.muted}>
            Kaydedilmiş sınıf ve derslere göre hesaplanır.
          </T>
          <RoomConflictsSheet boardId={board.id} name={board.name} open={conflicts} onClose={() => setConflicts(false)} />
        </>
      )}
    </>
  ) : (
    <T size={font.sm} color={colors.muted}>
      Önce kullanan sınıfları seçin; o sınıfların dersleri burada listelenir.
    </T>
  );
  const roomClassNames = classes.filter((c) => roomClasses.includes(c.id)).map((c) => classLabel(c.name));

  // Meslek öğretmeni: yalnızca atölyenin sınıfları ve dersleri (tek ekran)
  if (roomOnly) {
    return (
      <Screen back title={title} subtitle={board?.name}>
        <ErrorNote error={opts.error} />
        <Section title={room.usedBy}>{usedByPicker}</Section>
        <Section title={`${room.lessons}${roomClassNames.length ? ` · ${roomClassNames.join(', ')}` : ''}`}>{lessonsPicker}</Section>
        {error && (
          <T size={font.md} color={colors.danger}>
            {error}
          </T>
        )}
        <Button loading={busy} disabled={busy} onPress={() => void save()}>
          Kaydet
        </Button>
      </Screen>
    );
  }

  const schoolVolume = settings?.boardVolumeMax ?? 100;
  const volumeText = (v: number | null) => (v === null ? `Okulun sınırı (${schoolVolume >= 100 ? 'sınır yok' : `%${schoolVolume}`})` : v >= 100 ? 'Sınır yok' : `%${v}`);
  const titles: Record<StepKey, string> = {
    kind: 'Tahta nerede?',
    class: 'Hangi sınıfın tahtası?',
    floor: 'Hangi katta?',
    name: kind === 'class' ? 'Tahta adı' : 'Adlar',
    usedBy: room.usedBy,
    lessons: room.lessons,
    zone: 'Hangi alanda?',
    rules: 'Kullanım',
    review: 'Son kontrol',
  };
  const rulesText = [breakExempt ? 'Teneffüste açık' : 'Teneffüste kilitli', `ses ${volumeText(volumeMax).toLocaleLowerCase('tr')}`, settings?.boardNoise ? (noiseOff ? 'gürültü uyarısı kapalı' : 'gürültü uyarısı açık') : null].filter(Boolean).join(' · ');

  return (
    <Screen
      back
      onBack={back}
      title={title}
      subtitle={kod ? `Kod ${kod}` : board?.name}
      footer={
        <>
          {error && <T color={colors.danger}>{error}</T>}
          {current === 'review' ? (
            <Button size="lg" loading={busy} disabled={busy} onPress={() => void save()}>
              {kod ? 'Tahtayı bağla' : 'Kaydet'}
            </Button>
          ) : (
            <Button size="lg" onPress={next}>
              {fromReview ? 'Tamam' : 'Devam'}
            </Button>
          )}
        </>
      }
    >
      <ErrorNote error={opts.error} />
      <View style={{ gap: 6 }}>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.border, overflow: 'hidden' }}>
          <View style={{ width: `${((step + 1) / steps.length) * 100}%`, height: '100%', backgroundColor: colors.brand }} />
        </View>
        <T size={font.sm} weight="700" color={colors.muted}>
          Adım {step + 1}/{steps.length} · {titles[current]}
        </T>
      </View>

      {current === 'kind' && (
        <Section title="Tahta nerede?">
          <Segmented
            value={kind}
            onChange={(v) => {
              // Sınıftan atölyeye geçince sınıfın adı atölye adı olarak kalmasın
              if (v === 'workshop' && kind !== 'workshop') setName('');
              setKind(v);
            }}
            options={[
              { value: 'class', label: 'Sınıf' },
              { value: 'workshop', label: room.one },
            ]}
          />
          <T size={font.sm} color={colors.muted}>
            {kind === 'class' ? 'Sınıfın tahtası: o sınıfın ders programına göre açılır ve kilitlenir.' : `${room.one}: kullanan sınıfların o saatteki dersine göre açılır.`}
          </T>
        </Section>
      )}

      {current === 'class' && (
        <Section title="Hangi sınıfın tahtası?">
          <ClassPicker classes={classes} selected={classId ? [classId] : []} onToggle={(c) => setClassId(c)} single />
        </Section>
      )}

      {current === 'floor' && (
        <Section title="Hangi katta?">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {floors.map((f) => (
              <Chip key={f} label={f} selected={floor === f} onPress={() => setFloor(floor === f ? null : f)} />
            ))}
          </View>
          <T size={font.sm} color={colors.muted}>
            O katın nöbetçisi tahtayı açıp kilitleyebilir. Kat planında tahta bu katın altına kendiliğinden yerleşir.
          </T>
        </Section>
      )}

      {current === 'name' && (
        <Section title={titles.name}>
          <Field label="Tahta adı" value={placeName} onChangeText={setPlaceName} maxLength={30} placeholder="ör. A-Kat1-03" help="Okulun krokisi varsa krokideki kodu yazın (ör. A-Kat1-03)." />
          {kind === 'workshop' && <Field label={`${room.one} adı`} value={name} onChangeText={setName} maxLength={60} placeholder={room.example} />}
        </Section>
      )}

      {current === 'usedBy' && <Section title={room.usedBy}>{usedByPicker}</Section>}

      {current === 'lessons' && <Section title={`${room.lessons}${roomClassNames.length ? ` · ${roomClassNames.join(', ')}` : ''}`}>{lessonsPicker}</Section>}

      {current === 'zone' && (
        <Section title="Hangi alanda?">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {zones.map((z) => {
              const on = !newZone && zoneKey(z) === zoneKey(zone);
              return (
                <Chip
                  key={z}
                  label={z}
                  icon={on ? 'checkmark' : undefined}
                  selected={on}
                  onPress={() => {
                    setNewZone(false);
                    setZone(on ? '' : z);
                  }}
                  // Seçili alanda kalem (tasarım A): alanın adı bütün tahtalarda ve kat planında birlikte değişir
                  onEdit={on && opts.data?.canManage ? () => setRenameZone(z) : undefined}
                  editLabel="Alanın adını değiştir"
                />
              );
            })}
            <Chip
              label="Yeni alan"
              icon="add"
              selected={newZone || Boolean(zone.trim() && !knownZone)}
              onPress={() => {
                setNewZone(true);
                if (knownZone) setZone('');
              }}
            />
          </View>
          {zoneNote && (
            <T size={font.sm} color={colors.success}>
              {zoneNote}
            </T>
          )}
          <ZoneRenameSheet
            from={renameZone}
            zones={zones}
            onClose={() => setRenameZone(null)}
            onDone={(n, note) => {
              setZone(n);
              setZoneNote(note);
            }}
          />
          {(newZone || Boolean(zone.trim() && !knownZone)) && <Field label="Alanın adı" value={zone} onChangeText={setZone} maxLength={40} placeholder="ör. Atölye binası" autoFocus={newZone && !zone} />}
          <T size={font.sm} color={colors.muted}>
            {`Kat planında bu adla bir bölüm kendiliğinden açılır; tahtalar listesinde de bu başlığın altında görünür. Seçilmezse “${room.one}” başlığında kalır.`}
          </T>
        </Section>
      )}

      {current === 'rules' && (
        <Section title="Kullanım">
          <ToggleRow label="Teneffüste açık kalabilir" description="Ör. kütüphane: ders günü boyunca açık kalır." value={breakExempt} onChange={setBreakExempt} />
          <View style={{ gap: 8 }}>
            <T size={font.md} weight="700">
              Ses üst sınırı
            </T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {VOLUMES.map((v) => (
                <Chip key={String(v)} label={v === null ? 'Okulun sınırı' : v >= 100 ? 'Sınır yok' : `%${v}`} selected={volumeMax === v} onPress={() => setVolumeMax(v)} />
              ))}
            </View>
          </View>
          {settings?.boardNoise && <ToggleRow label="Gürültü uyarısı" description="Atölye, kütüphane gibi yerlerde kapatılabilir." value={!noiseOff} onChange={(v) => setNoiseOff(!v)} />}
        </Section>
      )}

      {current === 'review' && (
        <Card style={{ gap: 0, borderRadius: 22 }}>
          <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.muted, marginBottom: 6 }}>Son kontrol</Text>
          <ReviewRow label="Tür" value={kind === 'class' ? 'Sınıf' : room.one} onPress={() => jump('kind')} />
          <ReviewRow label="Tahta adı" value={placeName.trim() || 'Yok'} onPress={() => jump('name')} />
          {kind === 'workshop' && <ReviewRow label={`${room.one} adı`} value={name.trim() || 'Yazılmadı'} missing={!name.trim()} onPress={() => jump('name')} />}
          {kind === 'class' && <ReviewRow label="Sınıf" value={className ? classLabel(className) : 'Seçilmedi'} missing={!className} onPress={() => jump('class')} />}
          {kind === 'class' && floors.length > 0 && <ReviewRow label="Kat" value={floor ?? 'Seçilmedi'} onPress={() => jump('floor')} />}
          {kind === 'workshop' && <ReviewRow label="Sınıflar" value={roomClassNames.join(', ') || 'Seçilmedi'} onPress={() => jump('usedBy')} />}
          {kind === 'workshop' && <ReviewRow label="Dersler" value={roomSubjects.filter((x) => offered.includes(x)).join(', ') || 'Seçilmedi'} onPress={() => jump('lessons')} />}
          {kind === 'workshop' && <ReviewRow label="Alan" value={zone.trim() || 'Yok'} onPress={() => jump('zone')} />}
          <ReviewRow label="Kullanım" value={rulesText} onPress={() => jump('rules')} />
          <T size={font.sm} color={colors.muted} style={{ marginTop: 10 }}>
            {kind === 'class' ? 'Kat planında tahta katının altına kendiliğinden yerleşir.' : zone.trim() ? `Kat planında “${zone.trim()}” bölümüne kendiliğinden yerleşir.` : `Kat planında “${room.one}” bölümünde görünür.`}
          </T>
        </Card>
      )}
    </Screen>
  );
}
