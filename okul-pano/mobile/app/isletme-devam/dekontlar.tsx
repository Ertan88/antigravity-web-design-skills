import { errorText } from '@okulpano/shared';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Image, Platform, View } from 'react-native';
import { api, uploadFile, uploadImage, type UploadProgress } from '../../src/api.ts';
import { useAuth, useSchoolPath } from '../../src/auth.tsx';
import { classLabel } from '../../src/day.ts';
import { localFileUri, shareFile } from '../../src/download.ts';
import { galleryPermission } from '../../src/gallery.ts';
import { MONTH_NAMES, monthName, shiftMonth } from '../../src/intern.tsx';
import { useSchoolQuery } from '../../src/data.ts';
import { Sheet } from '../../src/sheet.tsx';
import { Text } from '../../src/text.tsx';
import { colors, font, radius } from '../../src/theme.ts';
import { Button, confirm, DeleteIconButton, Empty, ErrorNote, Loading, Screen, T, UploadBar } from '../../src/ui.tsx';

/*
 * İşletmede devam › Dekontlar: ayda bir, öğrenci başına bir dekont. Koordinatör öğretmen işletmeden aldığı dekontun
 * fotoğrafını ya da PDF'ini yükler; koordinatör müdür yardımcısına bildirim gider. Yalnızca işletmenin koordinatörü ve
 * koordinatör müdür yardımcısı görür. Dosyalar 30 gün sonra kendiliğinden silinir.
 */

interface Receipt {
  id: string;
  userName: string;
  mine: boolean;
  pdf: boolean;
  createdAt: string;
  expiresAt: string;
}
interface Row {
  id: string;
  fullName: string;
  className: string | null;
  businessId: string | null;
  businessName: string | null;
  receipt: Receipt | null;
}
interface Data {
  month: string;
  keepDays: number;
  vp: boolean;
  students: Row[];
}

const thisMonth = () => {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`;
};
const dayText = (iso: string) => new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long' }).format(new Date(iso));

export default function Dekontlar() {
  const p = useLocalSearchParams<{ ay?: string }>();
  const now = thisMonth();
  const [month, setMonth] = useState(() => (p.ay && /^\d{4}-\d{2}$/.test(p.ay) && p.ay <= now ? p.ay : now));
  const q = useSchoolQuery<Data>(`internship/receipts?month=${month}`);
  const d = q.data?.month === month ? q.data : undefined;
  const { school } = useAuth();
  const base = useSchoolPath('internship/receipts');
  const [pickFor, setPickFor] = useState<Row | null>(null);
  const [view, setView] = useState<{ row: Row; uri: string | null } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const groups = useMemo(() => {
    const m = new Map<string, { name: string; list: Row[] }>();
    for (const s of d?.students ?? []) {
      const key = s.businessId ?? '';
      const g = m.get(key) ?? { name: s.businessName ?? 'İşletme', list: [] };
      g.list.push(s);
      m.set(key, g);
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }, [d]);
  const done = d?.students.filter((s) => s.receipt).length ?? 0;
  const total = d?.students.length ?? 0;

  const upload = async (row: Row, source: 'camera' | 'gallery' | 'pdf') => {
    setPickFor(null);
    setError(null);
    if (!school) return;
    const path = `internship/receipts?studentId=${row.id}&month=${month}`;
    try {
      if (source === 'pdf') {
        const r = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', multiple: false, copyToCacheDirectory: true });
        const asset = r.assets?.[0];
        if (r.canceled || !asset) return;
        setBusyId(row.id);
        setProgress(null);
        await uploadFile(`/api/schools/${school.id}/${path}`, { uri: asset.uri, name: asset.name, mimeType: asset.mimeType ?? 'application/pdf', file: (asset as { file?: File }).file }, setProgress);
      } else {
        const camera = source === 'camera';
        const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await galleryPermission();
        if (!perm.granted && Platform.OS !== 'web') return setError(camera ? 'Kamera izni verilmedi.' : 'Galeri izni verilmedi.');
        const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.9 };
        const res = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
        const asset = res.assets?.[0];
        if (res.canceled || !asset) return;
        setBusyId(row.id);
        setProgress(null);
        await uploadImage(school.id, asset as never, path, setProgress);
      }
      await q.refetch();
    } catch (err) {
      setError(errorText(err, 'Dekont yüklenemedi'));
    } finally {
      setBusyId(null);
      setProgress(null);
    }
  };

  const open = async (row: Row) => {
    const r = row.receipt!;
    setError(null);
    const name = `dekont-${month}-${row.fullName}.${r.pdf ? 'pdf' : 'jpg'}`;
    // PDF telefonun PDF uygulamasıyla açılır (paylaşım menüsünden); fotoğraf uygulamanın içinde gösterilir
    if (r.pdf) {
      setBusyId(row.id);
      try {
        await shareFile(`${base}/${r.id}/file`, name, 'application/pdf', 'com.adobe.pdf');
      } catch (err) {
        setError(errorText(err, 'Dekont açılamadı'));
      } finally {
        setBusyId(null);
      }
      return;
    }
    setView({ row, uri: null });
    try {
      const uri = await localFileUri(`${base}/${r.id}/file`, name, 'image/jpeg');
      setView((v) => (v && v.row.id === row.id ? { row, uri } : v));
    } catch (err) {
      setView(null);
      setError(errorText(err, 'Dekont açılamadı'));
    }
  };

  const remove = async (row: Row) => {
    const ok = await confirm('Dekont silinsin mi?', `${row.fullName} · ${monthName(month)} dekontu silinir.`);
    if (!ok) return;
    setError(null);
    try {
      await api(`${base}/${row.receipt!.id}`, { method: 'DELETE' });
      setView(null);
      await q.refetch();
    } catch (err) {
      setError(errorText(err, 'Silinemedi'));
    }
  };

  const canDelete = (r: Receipt) => r.mine || Boolean(d?.vp);
  const prev = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);

  return (
    <Screen title="Dekontlar" subtitle={monthName(month)} back refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Button variant="secondary" size="sm" icon="chevron-back" onPress={() => setMonth(prev)}>
          {MONTH_NAMES[Number(prev.slice(5, 7)) - 1]}
        </Button>
        <Text style={{ flex: 1, textAlign: 'center', fontSize: font.base, fontWeight: '800', color: colors.ink }}>{monthName(month)}</Text>
        <Button variant="secondary" size="sm" disabled={next > now} onPress={() => setMonth(next)}>
          {`${MONTH_NAMES[Number(next.slice(5, 7)) - 1]} ›`}
        </Button>
      </View>
      <ErrorNote error={q.error} />
      {error && (
        <T size={font.md} color={colors.danger}>
          {error}
        </T>
      )}
      {busyId && progress && <UploadBar progress={progress} />}
      {!d ? (
        <Loading />
      ) : !total ? (
        <Empty icon="document-text-outline" title="Öğrenci yok" text="Koordinatörü olduğunuz işletmelerde öğrenci yok." />
      ) : (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: 12 }}>
            <Text style={{ fontSize: font.xl, fontWeight: '800', color: done === total ? colors.success : colors.ink }}>
              {done} / {total}
            </Text>
            <Text style={{ flex: 1, fontSize: font.sm, color: colors.muted }}>
              {done === total ? 'Bu ayın bütün dekontları yüklendi.' : `dekont yüklendi. ${total - done} öğrencinin dekontu bekleniyor.`}
            </Text>
          </View>
          {groups.map((g) => (
            <View key={g.name} style={{ backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: 12, gap: 10 }}>
              <View>
                <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.ink }} numberOfLines={1}>
                  {g.name}
                </Text>
                <Text style={{ fontSize: font.xs, color: colors.faint }}>
                  {g.list.filter((s) => s.receipt).length} / {g.list.length} yüklendi
                </Text>
              </View>
              {g.list.map((s) => (
                <View key={s.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.divider }}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.ink }} numberOfLines={1}>
                      {s.fullName}
                      {s.className ? <Text style={{ fontSize: font.sm, fontWeight: '600', color: colors.faint }}> · {classLabel(s.className)}</Text> : null}
                    </Text>
                    {s.receipt ? (
                      <Text style={{ fontSize: font.sm, fontWeight: '700', color: colors.success }} numberOfLines={1}>
                        ✓ {s.receipt.mine ? 'Siz yüklediniz' : `${s.receipt.userName} yükledi`} · {dayText(s.receipt.createdAt)}
                      </Text>
                    ) : (
                      <Text style={{ fontSize: font.sm, fontWeight: '700', color: colors.warning }}>Bekleniyor</Text>
                    )}
                  </View>
                  {s.receipt ? (
                    <>
                      <Button size="sm" variant="secondary" icon={s.receipt.pdf ? 'document-text-outline' : 'image-outline'} loading={busyId === s.id} onPress={() => void open(s)}>
                        Gör
                      </Button>
                      {canDelete(s.receipt) && <DeleteIconButton label={`${s.fullName} dekontunu sil`} onPress={() => void remove(s)} />}
                    </>
                  ) : (
                    <Button size="sm" icon="add-circle-outline" loading={busyId === s.id} disabled={Boolean(busyId)} onPress={() => setPickFor(s)}>
                      Yükle
                    </Button>
                  )}
                </View>
              ))}
            </View>
          ))}
          <T size={font.sm} color={colors.faint}>
            Dekontu yalnızca işletmenin koordinatör öğretmeni ve koordinatör müdür yardımcısı görür. Yüklenen dosyalar {d.keepDays} gün sonra kendiliğinden silinir.
          </T>
        </>
      )}
      {pickFor && (
        <Sheet open onClose={() => setPickFor(null)}>
          <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>{pickFor.fullName}</Text>
          <T size={font.sm} color={colors.faint} style={{ marginTop: 4 }}>
            {monthName(month)} dekontu{pickFor.receipt ? ' · yüklenen dekontun yerine geçer' : ''}
          </T>
          <View style={{ gap: 8, marginTop: 12 }}>
            {Platform.OS !== 'web' && (
              <Button variant="secondary" icon="camera-outline" onPress={() => void upload(pickFor, 'camera')}>
                Fotoğraf çek
              </Button>
            )}
            <Button variant="secondary" icon="image-outline" onPress={() => void upload(pickFor, 'gallery')}>
              Galeriden seç
            </Button>
            <Button variant="secondary" icon="document-text-outline" onPress={() => void upload(pickFor, 'pdf')}>
              PDF seç
            </Button>
          </View>
        </Sheet>
      )}
      {view && (
        <Sheet open onClose={() => setView(null)}>
          <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }} numberOfLines={1}>
            {view.row.fullName}
          </Text>
          <T size={font.sm} color={colors.faint} style={{ marginTop: 2 }}>
            {monthName(month)} · {view.row.receipt!.mine ? 'Siz yüklediniz' : `${view.row.receipt!.userName} yükledi`}
          </T>
          <View style={{ marginTop: 12, height: 420, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' }}>
            {view.uri ? <Image source={{ uri: view.uri }} resizeMode="contain" style={{ width: '100%', height: '100%' }} accessibilityLabel="Dekont fotoğrafı" /> : <Loading />}
          </View>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
            <Button
              variant="secondary"
              icon="share-outline"
              style={{ flex: 1 }}
              onPress={() => void shareFile(`${base}/${view.row.receipt!.id}/file`, `dekont-${month}-${view.row.fullName}.jpg`, 'image/jpeg').catch((err) => setError(errorText(err, 'Paylaşılamadı')))}
            >
              Paylaş
            </Button>
            <Button
              variant="secondary"
              icon="add-circle-outline"
              style={{ flex: 1 }}
              onPress={() => {
                const row = view.row;
                setView(null);
                setPickFor(row);
              }}
            >
              Yeniden yükle
            </Button>
          </View>
        </Sheet>
      )}
    </Screen>
  );
}
