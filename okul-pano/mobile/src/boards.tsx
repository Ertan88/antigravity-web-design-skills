import { errorText } from '@okulpano/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { api } from './api.ts';
import { useAuth, useSchoolPath } from './auth.tsx';
import { useSchoolQuery } from './data.ts';
import { rememberBoard } from './lastBoard.ts';
import { Text } from './text.tsx';
import { colors } from './theme.ts';
import { Button, Card, T } from './ui.tsx';

/*
 * Akıllı tahta (mobil): tahta listesi, açma sonucu ve açık tahtanın denetimleri (docs/tahta-kilidi.md).
 */

export interface BoardRow {
  id: string;
  name: string;
  className: string | null;
  floor: string | null;
  breakExempt: boolean;
  online: boolean;
  lastSeenAt: string | null;
  agentVersion: string | null;
  unlocked: { until: string; by: string | null } | null;
}

export type UnlockResult =
  | { ok: true; boardId: string; board: string; as: 'lesson' | 'cover' | 'duty' | 'admin' | 'shared'; until: string; lessonEnd: string | null; online: boolean; offlineCode: string | null }
  | { ok: false; boardId: string; board: string; phase: string; reason: string; nextOpen: string | null; online: boolean };

export const useBoards = (opts: { refetchInterval?: number } = {}) => useSchoolQuery<BoardRow[]>('boards', opts);

const hhmm = (iso: string) => new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

const WHY: Record<string, string> = {
  lesson: 'Bu saatte bu sınıfta dersiniz var.',
  cover: 'Bu derse görevlendirildiniz.',
  duty: 'Bugün nöbetçisiniz.',
  admin: 'İdare olarak açtınız.',
  shared: 'Ortak derslik: ders saatinde öğretmenler açabilir.',
};

/** Açma sonucu: açık kalma süresi, uzat, şimdi kilitle; internet yoksa tahtaya girilecek kod */
export function UnlockCard({ result, onDone }: { result: UnlockResult; onDone: () => void }) {
  const path = useSchoolPath(`boards/${result.boardId}`);
  const { school } = useAuth();
  const qc = useQueryClient();
  const [until, setUntil] = useState(result.ok ? result.until : null);
  const [busy, setBusy] = useState<'extend' | 'lock' | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (result.ok) rememberBoard({ id: result.boardId, name: result.board });
  }, [result]);
  const run = async (op: 'extend' | 'lock') => {
    setBusy(op);
    setError(null);
    try {
      const r = await api<{ until?: string }>(`${path}/${op}`, { method: 'POST', body: {} });
      await qc.invalidateQueries({ queryKey: [school?.id, 'boards'] });
      if (op === 'lock') {
        rememberBoard(null);
        onDone();
      }
      else if (r.until) setUntil(r.until);
    } catch (e) {
      setError(errorText(e, 'Olmadı'));
    } finally {
      setBusy(null);
    }
  };
  if (!result.ok) {
    return (
      <Card style={{ gap: 10, alignItems: 'center', paddingVertical: 22 }}>
        <Text style={{ fontSize: 40 }}>🔒</Text>
        <Text style={{ fontSize: 19, fontWeight: '800', color: colors.ink, textAlign: 'center' }}>{result.board} açılmadı</Text>
        <T size={14} color={colors.muted} style={{ textAlign: 'center' }}>
          {result.reason}
        </T>
        <Button variant="secondary" onPress={onDone} style={{ alignSelf: 'stretch' }}>
          Tamam
        </Button>
      </Card>
    );
  }
  return (
    <Card style={{ gap: 12, paddingVertical: 20 }}>
      <View style={{ alignItems: 'center', gap: 6 }}>
        <Text style={{ fontSize: 40 }}>🔓</Text>
        <Text style={{ fontSize: 19, fontWeight: '800', color: colors.ink, textAlign: 'center' }}>{result.board} açıldı</Text>
        <T size={14} color={colors.muted} style={{ textAlign: 'center' }}>
          {until ? `${hhmm(until)}'e kadar açık; zil çalınca kendiliğinden kilitlenir.` : ''}
        </T>
        <T size={12.5} color={colors.faint} style={{ textAlign: 'center' }}>
          {WHY[result.as]}
        </T>
      </View>
      {result.offlineCode && (
        <View style={{ backgroundColor: colors.warningSoft, borderRadius: 16, padding: 14, gap: 6, alignItems: 'center' }}>
          <T size={13} weight="700" color={colors.warning}>
            Tahta internete bağlı değil. Tahtada “İnternet yoksa: kod gir”e dokunup bu kodu yazın:
          </T>
          <Text style={{ fontSize: 34, fontWeight: '800', letterSpacing: 6, color: colors.ink }}>{result.offlineCode}</Text>
          <T size={12} color={colors.muted}>
            Kod 30 saniye geçerlidir.
          </T>
        </View>
      )}
      {error && (
        <T size={13} color={colors.danger}>
          {error}
        </T>
      )}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {result.lessonEnd && (
          <Button variant="secondary" loading={busy === 'extend'} disabled={Boolean(busy)} onPress={() => void run('extend')} style={{ flex: 1 }}>
            +5 dk uzat
          </Button>
        )}
        <Button loading={busy === 'lock'} disabled={Boolean(busy)} onPress={() => void run('lock')} style={{ flex: 1 }}>
          Şimdi kilitle
        </Button>
      </View>
      <Button variant="secondary" onPress={onDone}>
        Tamam
      </Button>
    </Card>
  );
}
