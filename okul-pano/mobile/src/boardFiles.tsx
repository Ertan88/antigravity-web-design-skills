import { errorText } from '@okulpano/shared';
import * as DocumentPicker from 'expo-document-picker';
import { useState } from 'react';
import { View } from 'react-native';
import { uploadFile } from './api.ts';
import { useAuth } from './auth.tsx';
import { Text } from './text.tsx';
import { colors, font } from './theme.ts';
import { Button, Card, Chip, DeleteIconButton, T } from './ui.tsx';

/*
 * Telefondan tahtaya dosya gönderme (docs/tahta-kilidi.md): öğretmen açtığı tahtaya, idare bir kata ya da bütün okula.
 * Tahtada sağ altta "Aç / Sonra" kutusu çıkar; dosya masaüstündeki "Gelen dosyalar"a iner, gün sonunda silinir.
 */

const MAX_MB = 50;
const EXTS = ['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'ppt', 'pptx', 'pps', 'ppsx', 'odp', 'doc', 'docx', 'odt', 'xls', 'xlsx', 'ods', 'txt', 'mp4', 'webm', 'mov', 'mp3', 'm4a', 'ogg', 'wav'];
const COLORS: Record<string, string> = { pdf: '#dc2626', ppt: '#ea580c', pptx: '#ea580c', odp: '#ea580c', doc: '#2563eb', docx: '#2563eb', odt: '#2563eb', xls: '#16a34a', xlsx: '#16a34a', ods: '#16a34a' };

type Picked = DocumentPicker.DocumentPickerAsset & { state: 'wait' | 'sending' | 'done' | 'error'; percent: number; error?: string };

const extOf = (name: string) => /\.([a-z0-9]{2,5})$/i.exec(name)?.[1]?.toLowerCase() ?? '';
const mb = (n?: number | null) => (!n ? '' : n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1).replace('.', ',')} MB`);

export function FilePanel({ boardId, boardName, floors, onClose }: { boardId?: string; boardName?: string; floors?: string[]; onClose: () => void }) {
  const { school } = useAuth();
  const [items, setItems] = useState<Picked[]>([]);
  const [floor, setFloor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const pick = async () => {
    setError(null);
    setDone(null);
    const r = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
    if (r.canceled) return;
    const ok: Picked[] = [];
    const bad: string[] = [];
    for (const a of r.assets) {
      if (!EXTS.includes(extOf(a.name))) bad.push(`${a.name}: bu tür gönderilemez`);
      else if ((a.size ?? 0) > MAX_MB * 1e6) bad.push(`${a.name}: en çok ${MAX_MB} MB`);
      else ok.push({ ...a, state: 'wait', percent: 0 });
    }
    setItems((cur) => [...cur.filter((c) => c.state !== 'done'), ...ok]);
    if (bad.length) setError(bad.join('\n'));
  };

  const send = async () => {
    if (!school) return;
    setBusy(true);
    setError(null);
    const path = boardId ? `/api/schools/${school.id}/boards/${boardId}/files` : `/api/schools/${school.id}/boards/files${floor ? `?floor=${encodeURIComponent(floor)}` : ''}`;
    let sent = 0;
    let boards = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i]!;
      if (it.state === 'done') continue;
      setItems((cur) => cur.map((c, k) => (k === i ? { ...c, state: 'sending', percent: 0 } : c)));
      try {
        const r = await uploadFile<{ count: number; online: number }>(path, { uri: it.uri, name: it.name, mimeType: it.mimeType, file: it.file }, (p) => {
          if (p.phase === 'upload') setItems((cur) => cur.map((c, k) => (k === i ? { ...c, percent: p.percent } : c)));
        });
        boards = r.count;
        sent++;
        setItems((cur) => cur.map((c, k) => (k === i ? { ...c, state: 'done', percent: 100 } : c)));
      } catch (e) {
        setItems((cur) => cur.map((c, k) => (k === i ? { ...c, state: 'error', error: errorText(e, 'Gönderilemedi') } : c)));
      }
    }
    setBusy(false);
    if (sent) setDone(boardId ? `${sent} dosya gönderildi. Tahtada sağ altta görünür.` : `${sent} dosya ${boards} tahtaya gönderildi. Kapalı tahtalar açılınca alır.`);
  };

  const waiting = items.filter((i) => i.state !== 'done').length;
  return (
    <Card style={{ gap: 12, paddingVertical: 18 }}>
      <View style={{ gap: 2 }}>
        <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>Dosya gönder</Text>
        <T size={font.sm} color={colors.muted}>
          {boardName ? `${boardName} · tahta açıkken sağ altta görünür` : 'Bütün okula ya da bir kata; kapalı tahtalar açılınca alır'}
        </T>
      </View>
      {!boardId && floors && floors.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Chip label="Bütün okul" selected={!floor} onPress={() => setFloor(null)} />
          {floors.map((f) => (
            <Chip key={f} label={f} selected={floor === f} onPress={() => setFloor(f)} />
          ))}
        </View>
      )}
      {items.map((it, i) => {
        const ext = extOf(it.name);
        return (
          <View key={`${it.uri}${i}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: 10 }}>
            <View style={{ width: 40, height: 48, borderRadius: 8, backgroundColor: COLORS[ext] ?? '#64748b', alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: font.xs }}>{ext.toUpperCase().slice(0, 4)}</Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <T size={font.md} weight="700" lines={1}>
                {it.name}
              </T>
              <T size={font.sm} color={it.state === 'error' ? colors.danger : it.state === 'done' ? colors.success : colors.muted} lines={2}>
                {it.state === 'error' ? it.error : it.state === 'done' ? 'Gönderildi' : it.state === 'sending' ? `Yükleniyor · %${it.percent}` : mb(it.size)}
              </T>
              {it.state === 'sending' && (
                <View style={{ height: 6, borderRadius: 6, backgroundColor: colors.border, overflow: 'hidden' }}>
                  <View style={{ width: `${it.percent}%`, height: '100%', backgroundColor: colors.brand }} />
                </View>
              )}
            </View>
            {!busy && it.state !== 'done' && <DeleteIconButton label={`${it.name} çıkar`} onPress={() => setItems((cur) => cur.filter((_, k) => k !== i))} />}
          </View>
        );
      })}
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
      <Button variant="secondary" icon="paperclip" disabled={busy} onPress={() => void pick()}>
        {items.length ? 'Dosya ekle' : 'Dosya seç'}
      </Button>
      {waiting > 0 && (
        <Button loading={busy} onPress={() => void send()}>
          {boardId ? 'Gönder' : `${floor ?? 'Bütün okula'} gönder`}
        </Button>
      )}
      <Button variant="secondary" onPress={onClose}>
        Kapat
      </Button>
    </Card>
  );
}
