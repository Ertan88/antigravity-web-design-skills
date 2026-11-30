import { errorText } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { api } from './api.ts';
import { useAuth, useSchoolPath } from './auth.tsx';
import { useSchoolQuery } from './data.ts';
import { rememberBoard } from './lastBoard.ts';
import { Text } from './text.tsx';
import { colors } from './theme.ts';
import { Button, Card, Chip, Field, Loading, T } from './ui.tsx';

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
  exam: BoardExam | null;
}

export interface BoardExam {
  title: string | null;
  note: string | null;
  startedAt: string;
  until: string;
  by: string | null;
}

export type UnlockResult =
  | { ok: true; boardId: string; board: string; as: 'lesson' | 'cover' | 'duty' | 'admin' | 'shared' | 'teacher'; until: string; lessonEnd: string | null; online: boolean; offlineCode: string | null }
  | { ok: false; boardId: string; board: string; phase: string; reason: string; nextOpen: string | null; online: boolean };

export const useBoards = (opts: { refetchInterval?: number } = {}) => useSchoolQuery<BoardRow[]>('boards', opts);

const hhmm = (iso: string) => new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

const WHY: Record<string, string> = {
  lesson: 'Bu saatte bu sınıfta dersiniz var.',
  cover: 'Bu derse görevlendirildiniz.',
  duty: 'Bugün nöbetçisiniz.',
  admin: 'İdare olarak açtınız.',
  shared: 'Ortak derslik: ders saatinde öğretmenler açabilir.',
  teacher: 'Ders saatinde öğretmenler karekodu okutarak açabilir.',
};

const mmss = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${String(m).padStart(2, '0')}:${r}`;
};

function useNow() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

const DURATIONS = [20, 40, 80] as const;

/**
 * Sınav sayacı: tahtada büyük sayaç; sayaç açıkken tahtaya dokunulamaz (teneffüse taşsa da). Öğretmen başlatır;
 * başlatan, nöbetçi ve idare süreyi değiştirir ya da bitirir.
 */
export function ExamPanel({ boardId, boardName, onClose }: { boardId: string; boardName: string; onClose: () => void }) {
  const path = useSchoolPath(`boards/${boardId}/exam`);
  const { school } = useAuth();
  const qc = useQueryClient();
  const key = [school?.id, 'boards', boardId, 'exam'];
  const q = useQuery({ queryKey: key, queryFn: () => api<{ exam: BoardExam | null; options: string[]; lessonEnd: string | null; canManage: boolean }>(path) });
  const now = useNow();
  const [minutes, setMinutes] = useState<number | 'bell' | 'other'>(40);
  const [other, setOther] = useState('');
  const [title, setTitle] = useState<string | null | undefined>(undefined);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const data = q.data;
  const chosenTitle = title === undefined ? (data?.options[0] ?? null) : title;

  const call = async (op: string, url: string, body: object) => {
    setBusy(op);
    setError(null);
    try {
      await api(url, { method: 'POST', body });
      await qc.invalidateQueries({ queryKey: key });
      await qc.invalidateQueries({ queryKey: [school?.id, 'boards'] });
    } catch (e) {
      setError(errorText(e, 'Olmadı'));
    } finally {
      setBusy(null);
    }
  };

  if (q.isLoading || !data) return <Loading />;
  const exam = data.exam;
  if (exam) {
    const left = (Date.parse(exam.until) - now) / 1000;
    return (
      <Card style={{ gap: 10, paddingVertical: 20 }}>
        <Text style={{ fontSize: 16, fontWeight: '800', color: colors.ink }}>
          {boardName} · {left > 0 ? 'Sınav sürüyor' : 'Süre doldu'}
        </Text>
        {exam.title && (
          <T size={13} color={colors.muted}>
            {exam.title}
          </T>
        )}
        <Text style={{ fontSize: 44, fontWeight: '800', color: left > 0 ? colors.ink : colors.danger, fontVariant: ['tabular-nums'] }}>{mmss(left)}</Text>
        <T size={12.5} color={colors.muted}>
          Bitiş {hhmm(exam.until)} · tahtaya dokunulamaz{exam.by ? ` · başlatan: ${exam.by}` : ''}
        </T>
        {error && (
          <T size={13} color={colors.danger}>
            {error}
          </T>
        )}
        {data.canManage ? (
          <>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button variant="secondary" loading={busy === 'plus'} disabled={Boolean(busy)} onPress={() => void call('plus', `${path}/adjust`, { deltaMin: 5 })} style={{ flex: 1 }}>
                +5 dk
              </Button>
              <Button variant="secondary" loading={busy === 'minus'} disabled={Boolean(busy) || left <= 60} onPress={() => void call('minus', `${path}/adjust`, { deltaMin: -5 })} style={{ flex: 1 }}>
                −5 dk
              </Button>
            </View>
            <Button loading={busy === 'stop'} disabled={Boolean(busy)} onPress={() => void call('stop', `${path}/stop`, {})}>
              Sınavı bitir
            </Button>
          </>
        ) : (
          <T size={12.5} color={colors.faint}>
            Sınavı başlatan öğretmen, nöbetçi ya da idare bitirir.
          </T>
        )}
        <Button variant="secondary" onPress={onClose}>
          Kapat
        </Button>
      </Card>
    );
  }

  const otherMin = Number(other);
  const ready = minutes === 'other' ? Number.isInteger(otherMin) && otherMin >= 1 && otherMin <= 240 : true;
  const start = () =>
    void call('start', path, {
      ...(minutes === 'bell' ? { toBell: true } : { minutes: minutes === 'other' ? otherMin : minutes }),
      title: chosenTitle,
      note: note.trim() || null,
    });
  return (
    <Card style={{ gap: 12, paddingVertical: 18 }}>
      <View style={{ gap: 2 }}>
        <Text style={{ fontSize: 18, fontWeight: '800', color: colors.ink }}>Sınav sayacı</Text>
        <T size={12.5} color={colors.muted}>
          {boardName} · sayaç açıkken tahtaya dokunulamaz
        </T>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {DURATIONS.map((m) => (
          <Chip key={m} label={`${m} dk`} selected={minutes === m} onPress={() => setMinutes(m)} />
        ))}
        {data.lessonEnd && <Chip label={`Zile kadar (${data.lessonEnd})`} selected={minutes === 'bell'} onPress={() => setMinutes('bell')} />}
        <Chip label="Başka" selected={minutes === 'other'} onPress={() => setMinutes('other')} />
      </View>
      {minutes === 'other' && <Field label="Süre (dakika)" value={other} onChangeText={(v) => setOther(v.replace(/\D/g, '').slice(0, 3))} keyboardType="number-pad" placeholder="ör. 60" />}
      {data.options.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {data.options.map((o) => (
            <Chip key={o} label={o} selected={chosenTitle === o} onPress={() => setTitle(o)} />
          ))}
          <Chip label="Sınav adı yok" selected={chosenTitle === null} onPress={() => setTitle(null)} />
        </View>
      )}
      <Field label="Tahtanın altında görünecek uyarı (isteğe bağlı)" value={note} onChangeText={setNote} maxLength={140} placeholder="ör. Cevaplarınızı optik forma işaretleyin." />
      {error && (
        <T size={13} color={colors.danger}>
          {error}
        </T>
      )}
      <Button icon="hourglass-outline" loading={busy === 'start'} disabled={!ready || Boolean(busy)} onPress={start}>
        Sayacı başlat
      </Button>
      <Button variant="secondary" onPress={onClose}>
        Vazgeç
      </Button>
    </Card>
  );
}

/** Açma sonucu: açık kalma süresi, uzat, şimdi kilitle; internet yoksa tahtaya girilecek kod */
export function UnlockCard({ result, onDone }: { result: UnlockResult; onDone: () => void }) {
  const path = useSchoolPath(`boards/${result.boardId}`);
  const { school } = useAuth();
  const qc = useQueryClient();
  const [until, setUntil] = useState(result.ok ? result.until : null);
  const [busy, setBusy] = useState<'extend' | 'lock' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exam, setExam] = useState(false);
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
  if (exam) return <ExamPanel boardId={result.boardId} boardName={result.board} onClose={() => setExam(false)} />;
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
      <Button variant="secondary" icon="hourglass-outline" onPress={() => setExam(true)}>
        Sınav sayacı
      </Button>
      <Button variant="secondary" onPress={onDone}>
        Tamam
      </Button>
    </Card>
  );
}
