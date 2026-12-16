import { errorText } from '@okulpano/shared';
import * as DocumentPicker from 'expo-document-picker';
import { useEffect, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { api, uploadFile } from './api.ts';
import { useAuth } from './auth.tsx';
import { Text } from './text.tsx';
import { colors, font } from './theme.ts';
import { Button, Card, Chip, DeleteIconButton, Icon, T } from './ui.tsx';

/*
 * Telefondan tahtaya dosya gönderme (docs/tahta-kilidi.md).
 * - Tek tahtaya (öğretmen ya da dersi olan idareci, tasarım A): "Gönder" düğmesi yoktur; dosya seçilince sıraya girer ve
 *   tek tek gider. Her satırda ad, yüzde ve çubuk; hata olursa "Yeniden dene".
 * - Bütün okula ya da bir kata (idare, tasarım B): dosya seçilince sunucuya yüklenir ama tahtaya gitmez. Hepsi yüklenince
 *   "… tahtalarına gönder" ile tek basışta gider (son kontrol). Gönderilmeyen taslak 2 saatte silinir.
 * Tahtada sağ altta "Aç / Sonra" kutusu çıkar; dosya masaüstündeki "Gelen dosyalar"a iner, gün sonunda silinir.
 */

const MAX_MB = 50;
const MAX_FILES = 10;
const EXTS = ['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'ppt', 'pptx', 'pps', 'ppsx', 'odp', 'doc', 'docx', 'odt', 'xls', 'xlsx', 'ods', 'txt', 'mp4', 'webm', 'mov', 'mp3', 'm4a', 'ogg', 'wav'];
const COLORS: Record<string, string> = {
  pdf: '#dc2626',
  ppt: '#ea580c',
  pptx: '#ea580c',
  pps: '#ea580c',
  ppsx: '#ea580c',
  odp: '#ea580c',
  doc: '#2563eb',
  docx: '#2563eb',
  odt: '#2563eb',
  txt: '#2563eb',
  xls: '#16a34a',
  xlsx: '#16a34a',
  ods: '#16a34a',
  png: '#7c3aed',
  jpg: '#7c3aed',
  jpeg: '#7c3aed',
  gif: '#7c3aed',
  webp: '#7c3aed',
};

export const extOf = (name: string) => /\.([a-z0-9]{2,5})$/i.exec(name)?.[1]?.toLowerCase() ?? '';
const mb = (n?: number | null) => (!n ? '' : n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1).replace('.', ',')} MB`);

/** Dosya türü simgesi (PDF kırmızı, sunu turuncu, Word mavi, Excel yeşil, görsel mor); bağlantıda zincir simgesi */
export function FileBadge({ name, link = false, size = 'md' }: { name: string; link?: boolean; size?: 'sm' | 'md' }) {
  const w = size === 'sm' ? 30 : 40;
  const h = size === 'sm' ? 36 : 48;
  if (link)
    return (
      <View style={{ width: w, height: h, borderRadius: 8, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="link" size={size === 'sm' ? 16 : 20} color={colors.ink} />
      </View>
    );
  const ext = extOf(name);
  return (
    <View style={{ width: w, height: h, borderRadius: 8, backgroundColor: COLORS[ext] ?? '#64748b', alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontWeight: '800', fontSize: size === 'sm' ? 9 : font.xs }}>{(ext || 'DOSYA').toUpperCase().slice(0, 4)}</Text>
    </View>
  );
}

type Row = { key: string; asset: DocumentPicker.DocumentPickerAsset; state: 'queued' | 'up' | 'done' | 'error'; pct: number | null; error?: string; id?: string };

export function FilePanel({ boardId, boardName, floors, onClose }: { boardId?: string; boardName?: string; floors?: string[]; onClose: () => void }) {
  const { school } = useAuth();
  const bulk = !boardId;
  const [rows, setRows] = useState<Row[]>([]);
  const [floor, setFloor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const patch = (key: string, p: Partial<Row>) => setRows((cur) => cur.map((r) => (r.key === key ? { ...r, ...p } : r)));

  const pick = async () => {
    setError(null);
    setDone(null);
    const room = MAX_FILES - rows.filter((r) => r.state !== 'done' || bulk).length;
    if (room <= 0) return setError(`Bir seferde en çok ${MAX_FILES} dosya gönderilir.`);
    // Android'de önbelleğe kopyalama büyük dosyada uygulamayı kapatabilir (Derslerimi hazırla ile aynı)
    const r = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: Platform.OS !== 'android' });
    if (r.canceled) return;
    const ok: Row[] = [];
    const bad: string[] = [];
    for (const a of r.assets) {
      if (!EXTS.includes(extOf(a.name))) bad.push(`${a.name}: bu tür gönderilemez`);
      else if ((a.size ?? 0) > MAX_MB * 1e6) bad.push(`${a.name}: en çok ${MAX_MB} MB`);
      else if (ok.length >= room) bad.push(`${a.name}: bir seferde en çok ${MAX_FILES} dosya`);
      else ok.push({ key: `${Date.now()}-${ok.length}-${a.name}`, asset: a, state: 'queued', pct: null });
    }
    // Tek tahtada gönderilmiş satırlar yeni seçimde kalkar; toplu gönderimde yüklenmiş taslaklar kalır
    setRows((cur) => [...(bulk ? cur : cur.filter((c) => c.state !== 'done')), ...ok]);
    if (bad.length) setError(bad.join('\n'));
  };

  // Sıradaki dosya tek tek yüklenir (aynı anda biri)
  useEffect(() => {
    if (!school || rows.some((r) => r.state === 'up')) return;
    const next = rows.find((r) => r.state === 'queued');
    if (!next) return;
    patch(next.key, { state: 'up', pct: 0 });
    const path = bulk ? `/api/schools/${school.id}/boards/files?draft=1` : `/api/schools/${school.id}/boards/${boardId}/files`;
    void uploadFile<{ id?: string }>(path, { uri: next.asset.uri, name: next.asset.name, mimeType: next.asset.mimeType, file: next.asset.file }, (p) => {
      if (p.phase === 'upload') patch(next.key, { pct: p.percent });
    })
      .then((r) => patch(next.key, { state: 'done', pct: 100, id: r.id }))
      .catch((e) => patch(next.key, { state: 'error', error: errorText(e, 'Gönderilemedi') }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, school]);

  const ready = bulk && rows.length > 0 && rows.every((r) => r.state === 'done');
  const target = floor ?? 'Bütün okul';
  const sendAll = async () => {
    if (!school || !ready) return;
    setSending(true);
    setError(null);
    try {
      const r = await api<{ files: number; count: number; online: number }>(`/api/schools/${school.id}/boards/files/send`, { method: 'POST', body: { ids: rows.map((x) => x.id), floor } });
      setRows([]);
      setDone(`${r.files} dosya ${r.count} tahtaya gönderildi. Kapalı tahtalar açılınca alır.`);
    } catch (e) {
      setError(errorText(e, 'Gönderilemedi'));
    } finally {
      setSending(false);
    }
  };

  return (
    <Card style={{ gap: 12, paddingVertical: 18 }}>
      <View style={{ gap: 2 }}>
        <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>Dosya gönder</Text>
        <T size={font.sm} color={colors.muted}>
          {boardName ? `${boardName} · tahta açıkken sağ altta görünür` : 'Dosyalar önce yüklenir, sonra seçtiğiniz tahtalara gönderilir. Kapalı tahtalar açılınca alır.'}
        </T>
      </View>
      {bulk && floors && floors.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Chip label="Bütün okul" selected={!floor} onPress={() => setFloor(null)} />
          {floors.map((f) => (
            <Chip key={f} label={f} selected={floor === f} onPress={() => setFloor(f)} />
          ))}
        </View>
      )}
      {rows.map((it) => (
        <View key={it.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: 10 }}>
          <FileBadge name={it.asset.name} />
          <View style={{ flex: 1, gap: 2 }}>
            <T size={font.md} weight="700" lines={1}>
              {it.asset.name}
            </T>
            <T size={font.sm} color={it.state === 'error' ? colors.danger : it.state === 'done' ? colors.success : colors.muted} lines={2}>
              {it.state === 'error' ? it.error : it.state === 'done' ? (bulk ? `Hazır · ${mb(it.asset.size)}` : 'Gönderildi') : it.state === 'up' ? `Yükleniyor · %${it.pct ?? 0}` : 'Sırada'}
            </T>
            {it.state === 'up' && (
              <View style={{ height: 6, borderRadius: 6, backgroundColor: colors.divider, overflow: 'hidden' }}>
                <View style={{ width: `${it.pct ?? 0}%`, height: '100%', backgroundColor: colors.primary }} />
              </View>
            )}
          </View>
          {it.state === 'error' && !it.error?.includes('MB') && (
            <Pressable accessibilityRole="button" onPress={() => patch(it.key, { state: 'queued', error: undefined, pct: null })} hitSlop={8} style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 99, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.card, opacity: pressed ? 0.7 : 1 })}>
              <Text style={{ fontSize: font.sm, fontWeight: '800', color: colors.ink }}>Yeniden dene</Text>
            </Pressable>
          )}
          {(it.state === 'queued' || it.state === 'error' || (bulk && it.state === 'done' && !sending)) && <DeleteIconButton label={`${it.asset.name} çıkar`} onPress={() => setRows((cur) => cur.filter((r) => r.key !== it.key))} />}
        </View>
      ))}
      {error && (
        <T size={font.md} color={colors.danger}>
          {error}
        </T>
      )}
      {done && (
        <T size={font.md} color={colors.success} weight="700">
          {done}
        </T>
      )}
      <View style={{ gap: 4 }}>
        <Button variant="secondary" icon="paperclip" disabled={sending} onPress={() => void pick()}>
          {rows.length ? 'Dosya ekle' : 'Dosya seç'}
        </Button>
        <T size={font.sm} color={colors.faint} style={{ textAlign: 'center' }}>
          {`Bir seferde en çok ${MAX_FILES} dosya, her biri en çok ${MAX_MB} MB`}
        </T>
      </View>
      {bulk && rows.length > 0 && (
        <View style={{ gap: 4 }}>
          <Button disabled={!ready || sending} onPress={() => void sendAll()}>
            {sending ? 'Gönderiliyor…' : `${target} tahtalarına gönder (${rows.length} dosya)`}
          </Button>
          {!ready && (
            <T size={font.sm} color={colors.faint} style={{ textAlign: 'center' }}>
              Yükleme bitince düğme açılır.
            </T>
          )}
        </View>
      )}
      <Button variant="secondary" onPress={onClose}>
        Kapat
      </Button>
    </Card>
  );
}
