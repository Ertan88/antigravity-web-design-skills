import { errorText } from '@okulpano/shared';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { api } from './api.ts';
import { useSchoolPath } from './auth.tsx';
import { FilePanel } from './boardFiles.tsx';
import { userStorage } from './storage.ts';
import { Text } from './text.tsx';
import { colors, font } from './theme.ts';
import { Button, Card, Chip, Field, Segmented, T } from './ui.tsx';

/*
 * Tahtaya gönder (tasarım 1B): Dosya ya da Bağlantı. Bağlantı açık tahtada tarayıcıda açılır; yalnızca site adresleri
 * (http, https). Son gönderilen adresler hesaba özel saklanır, bir dokunuşla yeniden gönderilir.
 */

export const LINKS_KEY = 'okulpano.boardLinks';
const MAX_RECENT = 6;

/** Kısa gösterim: "https://www." ve sondaki "/" atılır */
const shortUrl = (u: string) => u.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');

export function SendPanel({ boardId, boardName, onClose }: { boardId: string; boardName?: string; onClose: () => void }) {
  const [tab, setTab] = useState<'file' | 'link'>('file');
  return (
    <View style={{ gap: 12 }}>
      <Segmented
        options={[
          { value: 'file', label: 'Dosya' },
          { value: 'link', label: 'Bağlantı' },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'file' ? <FilePanel boardId={boardId} boardName={boardName} onClose={onClose} /> : <LinkPanel boardId={boardId} boardName={boardName} onClose={onClose} />}
    </View>
  );
}

export function LinkPanel({ boardId, boardName, onClose }: { boardId: string; boardName?: string; onClose: () => void }) {
  const schoolPath = useSchoolPath();
  const [url, setUrl] = useState('');
  const [recent, setRecent] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    void userStorage.get(LINKS_KEY).then((v) => {
      try {
        const list = v ? (JSON.parse(v) as unknown) : [];
        if (Array.isArray(list)) setRecent(list.filter((x): x is string => typeof x === 'string').slice(0, MAX_RECENT));
      } catch {
        /* bozuk kayıt */
      }
    });
  }, []);

  const send = async (raw: string) => {
    if (!raw.trim()) return setError('Site adresini yazın.');
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const r = await api<{ ok: boolean; url: string }>(`${schoolPath}/boards/${boardId}/link`, { method: 'POST', body: { url: raw.trim() } });
      setDone(`${shortUrl(r.url)} tahtada açılıyor.`);
      setUrl('');
      const next = [r.url, ...recent.filter((x) => x !== r.url)].slice(0, MAX_RECENT);
      setRecent(next);
      await userStorage.set(LINKS_KEY, JSON.stringify(next));
    } catch (e) {
      setError(errorText(e, 'Gönderilemedi'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ gap: 12, paddingVertical: 18 }}>
      <View style={{ gap: 2 }}>
        <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>Bağlantı gönder</Text>
        <T size={font.sm} color={colors.muted}>
          {boardName ? `${boardName} · tahtanın tarayıcısında açılır` : 'Tahtanın tarayıcısında açılır'}
        </T>
      </View>
      <Field
        label="Site adresi"
        value={url}
        onChangeText={(v) => {
          setUrl(v);
          setError(null);
        }}
        placeholder="https://"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        returnKeyType="send"
        onSubmitEditing={() => void send(url)}
      />
      {recent.length > 0 && (
        <View style={{ gap: 6 }}>
          <T size={font.sm} color={colors.muted} weight="700">
            Son gönderilenler
          </T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {recent.map((r) => (
              <Chip key={r} label={shortUrl(r).slice(0, 32)} icon="link" onPress={() => (busy ? undefined : void send(r))} />
            ))}
          </View>
        </View>
      )}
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
      <Button icon="link" loading={busy} disabled={!url.trim()} onPress={() => void send(url)}>
        Tahtada aç
      </Button>
      <Button variant="secondary" onPress={onClose}>
        Kapat
      </Button>
    </Card>
  );
}
