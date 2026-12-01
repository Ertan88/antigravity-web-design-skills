import { errorText } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { api } from '../../src/api.ts';
import { useAuth, useSchoolPath } from '../../src/auth.tsx';
import { useBoards } from '../../src/boards.tsx';
import { colors } from '../../src/theme.ts';
import { Button, Card, Chip, ErrorNote, Field, Label, Loading, Screen, Segmented, T } from '../../src/ui.tsx';

/*
 * Tahtayı okula bağlama ve düzenleme (telefonla): tahtadaki bağlama karekodu okutulunca (?kod=) ya da kurulum
 * anahtarıyla bağlanmış tahtanın karekodu okutulunca / listeden (?id=). Sınıf tahtasında sınıf; atölye ve
 * laboratuvarda adı, kullanan sınıflar ve atölye dersleri. Kat nöbet yerlerinden (bina dışındakiler hariç).
 * Meslek öğretmeni yalnızca atölyenin sınıflarını ve derslerini değiştirir (?oda=1).
 */

interface Options {
  classes: { id: string; name: string }[];
  subjects: string[];
  classSubjects: Record<string, string[]>;
  canManage: boolean;
  canEditRoom: boolean;
}

export default function TahtaBagla() {
  const { kod, id, oda } = useLocalSearchParams<{ kod?: string; id?: string; oda?: string }>();
  const { school } = useAuth();
  const qc = useQueryClient();
  const base = useSchoolPath('boards');
  const opts = useQuery({ queryKey: [school?.id, 'boards', 'options'], queryFn: () => api<Options>(`${base}/options`) });
  const boards = useBoards();
  const board = id ? boards.data?.find((b) => b.id === id) : undefined;
  const roomOnly = oda === '1';

  const [kind, setKind] = useState<'class' | 'workshop'>('class');
  const [classId, setClassId] = useState<string | null>(null);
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
    setName(board.needsSetup ? '' : board.name);
    setNamed(!board.needsSetup);
    setRoomClasses(board.roomClassIds);
    setRoomSubjects(board.roomSubjects);
    setLoaded(true);
  }, [board, loaded]);

  const classes = opts.data?.classes ?? [];
  const className = useMemo(() => classes.find((c) => c.id === classId)?.name, [classes, classId]);
  // Sınıf seçilince ad kendiliğinden dolar (elle değiştirilmediyse)
  useEffect(() => {
    if (kind === 'class' && className && !named) setName(`${className} tahtası`);
  }, [kind, className, named]);

  // Atölye dersleri: yalnızca seçilen sınıfların dersleri (sınıf seçilmeden ders listesi açılmaz)
  const offered = useMemo(() => [...new Set(roomClasses.flatMap((c) => opts.data?.classSubjects?.[c] ?? []))].sort((a, b) => a.localeCompare(b, 'tr')), [roomClasses, opts.data]);
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const ready = roomOnly ? true : name.trim() && (kind === 'workshop' || classId);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (roomOnly && id) {
        await api(`${base}/${id}/room`, { method: 'PUT', body: { roomClassIds: roomClasses, roomSubjects } });
      } else {
        // Kat telefonda sorulmaz (panelden seçilir); düzenlemede olduğu gibi kalır
        const body = { name: name.trim(), kind, classGroupId: kind === 'class' ? classId : null, roomClassIds: roomClasses, roomSubjects: roomSubjects.filter((x) => offered.includes(x)) };
        if (kod) await api(`${base}/pair`, { method: 'POST', body: { ...body, code: kod } });
        else if (id) await api(`${base}/${id}`, { method: 'PUT', body });
      }
      await qc.invalidateQueries({ queryKey: [school?.id, 'boards'] });
      router.replace('/tahta');
    } catch (e) {
      setError(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(false);
    }
  };

  const title = kod ? 'Tahtayı okula bağla' : roomOnly ? 'Atölye ayarı' : 'Tahtayı düzenle';
  if (opts.isLoading || (id && boards.isLoading)) return <Screen back title={title}>{<Loading />}</Screen>;
  if (!kod && id && !board) return <Screen back title={title}>{<ErrorNote error={new Error('Tahta bulunamadı.')} />}</Screen>;

  return (
    <Screen back title={title} subtitle={kod ? `Kod ${kod}` : board?.name}>
      <ErrorNote error={opts.error} />
      <Card style={{ gap: 12 }}>
        {!roomOnly && (
          <>
            <Label>Tahta nerede?</Label>
            <Segmented
              value={kind}
              onChange={(v) => setKind(v)}
              options={[
                { value: 'class', label: 'Sınıf' },
                { value: 'workshop', label: 'Atölye / laboratuvar' },
              ]}
            />
          </>
        )}
        {!roomOnly && kind === 'class' && (
          <>
            <Label>Sınıf</Label>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {classes.map((c) => (
                <Chip key={c.id} label={c.name} selected={classId === c.id} onPress={() => setClassId(c.id)} />
              ))}
            </View>
          </>
        )}
        {kind === 'workshop' && (
          <>
            <Label>Bu atölyeyi kullanan sınıflar</Label>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {classes.map((c) => (
                <Chip key={c.id} label={c.name} selected={roomClasses.includes(c.id)} onPress={() => setRoomClasses(toggle(roomClasses, c.id))} />
              ))}
            </View>
            <Label>Atölyede yapılan dersler</Label>
            {offered.length ? (
              <>
                <T size={12.5} color={colors.muted}>
                  Seçilen sınıfların dersleri. O saatte bu derslerden biri varsa tahtada dersi ve öğretmeni yazar.
                </T>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {offered.map((x) => (
                    <Chip key={x} label={x} selected={roomSubjects.includes(x)} onPress={() => setRoomSubjects(toggle(roomSubjects, x))} />
                  ))}
                </View>
              </>
            ) : (
              <T size={12.5} color={colors.muted}>
                Önce atölyeyi kullanan sınıfları seçin; o sınıfların dersleri burada listelenir.
              </T>
            )}
          </>
        )}
        {!roomOnly && (
          <>
            <Field
              label="Tahtanın adı"
              value={name}
              onChangeText={(v) => {
                setName(v);
                setNamed(true);
              }}
              maxLength={60}
              placeholder={kind === 'workshop' ? 'ör. Elektrik Atölyesi' : 'ör. 10-A tahtası'}
            />
          </>
        )}
        {error && (
          <T size={13} color={colors.danger}>
            {error}
          </T>
        )}
        <Button loading={busy} disabled={!ready || busy} onPress={() => void save()}>
          {kod ? 'Bağla' : 'Kaydet'}
        </Button>
      </Card>
    </Screen>
  );
}
