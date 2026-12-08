import { boardEventText } from '@okulpano/shared';
import { useQuery } from '@tanstack/react-query';
import { View } from 'react-native';
import { api } from './api.ts';
import { useAuth, useSchoolPath } from './auth.tsx';
import { colors, font } from './theme.ts';
import { Card, Label, T } from './ui.tsx';

/*
 * Tahtanın son 24 saati (tasarım C): kapanış, açılış, kilit hizmeti, bekçi, açma ve kilitleme; en yenisi üstte.
 * Bağlantısı olmayan tahtanın olayları tahta yeniden bağlanınca gelir. Yalnızca idare ve tahta sorumluları görür.
 */

interface BoardEvent {
  id: string;
  action: string;
  note: string | null;
  at: string;
  userName: string | null;
}

const hhmm = (iso: string) => new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const sameDay = (iso: string) => new Date(iso).toDateString() === new Date().toDateString();

export function BoardRecent({ boardId }: { boardId: string }) {
  const { school } = useAuth();
  const base = useSchoolPath('boards');
  const q = useQuery({ queryKey: [school?.id, 'boards', 'events', boardId], queryFn: () => api<BoardEvent[]>(`${base}/events?boardId=${boardId}`), refetchInterval: 60_000 });
  const since = Date.now() - 24 * 3600_000;
  const rows = (q.data ?? []).filter((e) => Date.parse(e.at) >= since).slice(0, 30);
  if (q.isLoading || q.isError) return null;
  return (
    <Card style={{ gap: 8 }}>
      <Label>Son 24 saat</Label>
      {rows.length ? (
        rows.map((e) => (
          <View key={e.id} style={{ flexDirection: 'row', gap: 10 }}>
            <T size={font.sm} weight="800" style={{ minWidth: 70, fontVariant: ['tabular-nums'] }}>
              {sameDay(e.at) ? hhmm(e.at) : `Dün ${hhmm(e.at)}`}
            </T>
            <T size={font.sm} color={colors.muted} style={{ flex: 1 }}>
              {boardEventText(e.action, e.note)}
              {e.userName ? ` · ${e.userName}` : ''}
            </T>
          </View>
        ))
      ) : (
        <T size={font.sm} color={colors.muted}>
          Son 24 saatte kayıt yok.
        </T>
      )}
    </Card>
  );
}
