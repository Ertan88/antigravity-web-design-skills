import { errorText, extendOpen, type BoardStop } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioPlayer, useAudioRecorder } from 'expo-audio';
import { api, uploadFile } from './api.ts';
import { useAuth, useSchoolPath } from './auth.tsx';
import { SendPanel } from './boardLink.tsx';
import { BoardHero } from './boardHero.tsx';
import { useSchoolQuery } from './data.ts';
import { rememberBoard } from './lastBoard.ts';
import { userStorage } from './storage.ts';
import { Text } from './text.tsx';
import { colors, font } from './theme.ts';
import { Button, Card, Chip, Field, Icon, Loading, T } from './ui.tsx';

/*
 * Akıllı tahta (mobil): tahta listesi, açma sonucu ve açık tahtanın denetimleri (docs/tahta-kilidi.md).
 */

/** Tahtanın gerçek durumu: off ders dışında kapalı, offline ders saatinde bağlantı yok (ikisi de çevrimdışı, sorun değil),
 * ui kilit ekranı çalışmıyor, unlocked süresi bittiği hâlde kilitlenmedi */
export type BoardCondition = 'ok' | 'off' | 'offline' | 'ui' | 'unlocked';

/** Sorunlu sayılan durumlar (liste, Merkez kartı) */
export const isTrouble = (b: { condition?: BoardCondition; needsSetup?: boolean; removeRequested?: boolean }) =>
  b.condition === 'ui' || b.condition === 'unlocked' || Boolean(b.needsSetup) || Boolean(b.removeRequested);

export interface BoardRow {
  id: string;
  name: string;
  condition?: BoardCondition;
  className: string | null;
  floor: string | null;
  /** Atölye ve laboratuvarın alanı (ör. "Atölye binası"); sınıfta null */
  zone?: string | null;
  /** Yer adı (krokideki kod) */
  placeName?: string | null;
  breakExempt: boolean;
  online: boolean;
  lastSeenAt: string | null;
  /** Çevrimdışı tahtanın kapanış nedeni (kapatıldı, yeniden başlıyor, hizmet durduruldu) */
  stop?: BoardStop | null;
  agentVersion: string | null;
  unlocked: { until: string; by: string | null } | null;
  exam: BoardExam | null;
  kind: 'class' | 'workshop';
  classGroupId: string | null;
  roomClassIds: string[];
  roomSubjects: string[];
  /** Atölye çakışmaları: seçilmemiş ve toplam satır sayısı */
  roomConflicts?: { open: number; total: number };
  needsSetup: boolean;
  removeRequested: boolean;
  paired: boolean;
  /** Bu kullanıcının açtığı ya da sınavını başlattığı tahta */
  mine: boolean;
  lessonEnd: string | null;
  /** Açık arıza türleri (bildirilmiş, henüz giderilmemiş) */
  openFaults?: string[];
  /** Kanalın son sürümü (bilinmiyorsa null) */
  latestVersion?: string | null;
  volumeMax?: number | null;
  noiseOff?: boolean;
  /** Yalnızca yönetene: tahtanın bildirdiği sağlık bilgisi (saat farkı vb.) */
  health?: Record<string, unknown> | null;
  /** İlk kurulum kontrol listesi: yönetene ayrıntı, öğretmene yalnızca kurulup kurulmadığı */
  setup?: BoardSetup | { done: boolean };
}

/** off: okul açılış menüsü şifresi kullanmıyor, skip: kurulumda atlandı (ikisi de eksik sayılmaz) */
export type BoardSetupItem = 'ok' | 'later' | 'todo' | 'bad' | 'unknown' | 'off' | 'skip';
export interface BoardSetup {
  items: Record<'place' | 'vt' | 'grub' | 'bios' | 'source' | 'admin' | 'net' | 'clock' | 'unlock' | 'sound', BoardSetupItem>;
  required: number;
  later: number;
  done: boolean;
  doneAt: string | null;
  legacy: boolean;
}

/** Kurulum listesinin ayrıntısı (yönetene gelir) */
export const setupOf = (b: Pick<BoardRow, 'setup'>): BoardSetup | null => (b.setup && 'items' in b.setup ? b.setup : null);

/** Kurulum bitmedi (eski tahtalar sayılmaz) ya da sonraya bırakılan adım var: panelde ve listede "Kurulum eksik" */
export const setupMissing = (b: Pick<BoardRow, 'setup' | 'needsSetup'>) => {
  const s = setupOf(b);
  if (!s || b.needsSetup) return false;
  return s.legacy ? false : !s.done || s.later > 0;
};

/** "0.12.8" < "0.12.10": sürümler sayı sayı karşılaştırılır */
export function versionLess(a: string, b: string): boolean {
  const pa = a.split('-')[0]!.split('.').map((x) => Number(x) || 0);
  const pb = b.split('-')[0]!.split('.').map((x) => Number(x) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0);
  return false;
}

/** Tahta programı kanalın son sürümünden geride mi */
export const versionBehind = (b: Pick<BoardRow, 'agentVersion' | 'latestVersion'>) => Boolean(b.agentVersion && b.latestVersion && versionLess(b.agentVersion, b.latestVersion));

/**
 * Güncelleme sürüyor mu (tasarım 2A): tahta indirirken yüzdeyi, kurulum başlarken "installing" bildirir. 10 dakikadan
 * eski bildirim ya da yeni sürümle açılmış tahta sürmüyor sayılır.
 */
export function updateProgress(b: Pick<BoardRow, 'agentVersion' | 'health'>): { state: 'downloading' | 'installing'; pct: number | null } | null {
  const u = (b.health?.update ?? null) as { state?: string; latest?: string; at?: string; pct?: unknown } | null;
  if (!u || (u.state !== 'downloading' && u.state !== 'installing')) return null;
  const at = u.at ? Date.parse(u.at) : NaN;
  if (!Number.isFinite(at) || Date.now() - at > 10 * 60_000) return null;
  if (u.latest && b.agentVersion && !versionLess(b.agentVersion, u.latest)) return null;
  const pct = typeof u.pct === 'number' ? Math.max(0, Math.min(100, Math.round(u.pct))) : null;
  return { state: u.state, pct: u.state === 'downloading' ? pct : null };
}

export interface BoardExam {
  title: string | null;
  note: string | null;
  endNote: string | null;
  startedAt: string;
  until: string;
  by: string | null;
}

/** Kurulum anahtarıyla bağlanmış tahta okutulunca: kurulum formu açılır (idare) */
export type ScanResult = UnlockResult | { setup: true; boardId: string; board: string };

export type UnlockResult =
  | { ok: true; boardId: string; board: string; as: 'lesson' | 'cover' | 'duty' | 'admin' | 'shared' | 'teacher'; until: string; lessonEnd: string | null; online: boolean; confirmed?: boolean; ui?: boolean; offlineCode: string | null }
  | { ok: false; boardId: string; board: string; phase: string; reason: string; nextOpen: string | null; online: boolean; offline?: boolean; canCode?: boolean };

/**
 * Açma sonucunun başlığı: yalnızca gerçekte olanı söyler (KURALLAR 3.8). "Açıldı" yalnızca tahta açıldığını
 * bildirdiyse; internetsiz kodda kod yazılınca açılır; komut gidip tahta yanıt vermediyse bu yazılır.
 */
export function unlockState(r: Extract<UnlockResult, { ok: true }>): { title: string; note: string | null; done: boolean } {
  if (r.offlineCode) return { title: `${r.board}: kodu tahtaya yazın`, note: null, done: false };
  if (r.confirmed === false) return { title: `${r.board} yanıt vermedi`, note: r.ui ? 'Açma komutu gitti ama tahtanın kilit ekranı yanıt vermiyor. Tahtaya bakın; açılmadıysa idareye bildirin.' : 'Açma komutu gitti ama tahta açıldığını bildirmedi. Tahtaya bakın; açılmadıysa karekodu yeniden okutun.', done: false };
  return { title: `${r.board} açıldı`, note: null, done: true };
}

/** Kilitleme sonucu: tahta bağlı değilse bağlanınca, yanıt vermediyse bu yazılır */
export function lockNote(r: { delivered?: boolean; confirmed?: boolean }): string | null {
  if (r.delivered === false) return 'Tahta şu an bağlı değil; bağlanınca kilitlenir.';
  if (r.confirmed === false) return 'Kilitleme komutu gitti ama tahta kilitlendiğini bildirmedi. Tahtaya bakın.';
  return null;
}

/** Tahtadan öğretmenin telefonuna gelen dosyalar (24 saat) */
export interface OutboxFile {
  id: string;
  boardName: string;
  name: string;
  size: number;
  contentType: string;
  createdAt: string;
  expiresAt: string;
}
export const useOutbox = () => useSchoolQuery<OutboxFile[]>('boards/outbox', { refetchInterval: 30_000 });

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

/** Tahtanın alt bandındaki yazılar; öğretmen değiştirirse bu telefonda kendi yazısı olarak kalır */
export const EXAM_NOTE = 'Sınav kâğıdınıza ad, soyad ve sınıf bilginizi yazmayı unutmayın. Başarılar.';
export const EXAM_END_NOTE = 'Sınav bitti. Kâğıdınızı teslim ediniz.';
const NOTE_KEY = 'okulpano.examNote';
const END_NOTE_KEY = 'okulpano.examEndNote';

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
  const [note, setNote] = useState(EXAM_NOTE);
  const [endNote, setEndNote] = useState(EXAM_END_NOTE);
  useEffect(() => {
    void userStorage.get(NOTE_KEY).then((v) => v && setNote(v));
    void userStorage.get(END_NOTE_KEY).then((v) => v && setEndNote(v));
  }, []);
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
      <View style={{ gap: 10 }}>
        <BoardHero center tone="amber" pill={left > 0 ? 'SINAV SÜRÜYOR' : 'SÜRE DOLDU'} big={mmss(left)} sub={`${exam.title ? `${exam.title} · ` : ''}Bitiş ${hhmm(exam.until)}${exam.by ? ` · ${exam.by}` : ''}`} />
        {error && (
          <T size={font.md} color={colors.danger}>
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
          <T size={font.sm} color={colors.faint}>
            Sınavı başlatan öğretmen, nöbetçi ya da idare bitirir.
          </T>
        )}
        <Button variant="secondary" onPress={onClose}>
          Kapat
        </Button>
      </View>
    );
  }

  const otherMin = Number(other);
  const ready = minutes === 'other' ? Number.isInteger(otherMin) && otherMin >= 1 && otherMin <= 240 : true;
  const start = () => {
    const n = note.trim() || EXAM_NOTE;
    const e = endNote.trim() || EXAM_END_NOTE;
    // Öğretmenin kendi yazısı bir sonraki sınavda da gelsin; varsayılana dönerse kayıt silinir
    void userStorage.set(NOTE_KEY, n === EXAM_NOTE ? null : n);
    void userStorage.set(END_NOTE_KEY, e === EXAM_END_NOTE ? null : e);
    void call('start', path, {
      ...(minutes === 'bell' ? { toBell: true } : { minutes: minutes === 'other' ? otherMin : minutes }),
      title: chosenTitle,
      note: n,
      endNote: e,
    });
  };
  return (
    <Card style={{ gap: 12, paddingVertical: 18 }}>
      <View style={{ gap: 2 }}>
        <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>Sınav sayacı</Text>
        <T size={font.sm} color={colors.muted}>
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
      <Field label="Sınav sürerken tahtanın altında" value={note} onChangeText={setNote} maxLength={140} multiline />
      <Field label="Süre dolunca tahtanın altında" value={endNote} onChangeText={setEndNote} maxLength={140} multiline />
      {(note !== EXAM_NOTE || endNote !== EXAM_END_NOTE) && (
        <Button
          variant="secondary"
          size="sm"
          onPress={() => {
            setNote(EXAM_NOTE);
            setEndNote(EXAM_END_NOTE);
          }}
        >
          Varsayılan yazılara dön
        </Button>
      )}
      {error && (
        <T size={font.md} color={colors.danger}>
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

/** "+2 dk uzat" açık mı: yalnızca kilitlenmeye 1 dakika kala (sunucudaki kural); saniyede bir yeniden bakılır */
export function useExtendOpen(until: string | null | undefined): boolean {
  const [now, setNow] = useState(() => Date.now());
  const at = until ? Date.parse(until) : NaN;
  useEffect(() => {
    if (!Number.isFinite(at)) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [at]);
  return Number.isFinite(at) && extendOpen(at, now);
}

/** Açma sonucu: açık kalma süresi, uzat, şimdi kilitle; internet yoksa tahtaya girilecek kod */
export function UnlockCard({ result, onDone }: { result: UnlockResult; onDone: () => void }) {
  const path = useSchoolPath(`boards/${result.boardId}`);
  const { school } = useAuth();
  const qc = useQueryClient();
  const [until, setUntil] = useState(result.ok ? result.until : null);
  const canExtend = useExtendOpen(until);
  const [busy, setBusy] = useState<'extend' | 'lock' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exam, setExam] = useState(false);
  const [files, setFiles] = useState(false);
  useEffect(() => {
    if (result.ok) rememberBoard({ id: result.boardId, name: result.board });
  }, [result]);
  const run = async (op: 'extend' | 'lock') => {
    setBusy(op);
    setError(null);
    try {
      const r = await api<{ until?: string; delivered?: boolean; confirmed?: boolean }>(`${path}/${op}`, { method: 'POST', body: {} });
      await qc.invalidateQueries({ queryKey: [school?.id, 'boards'] });
      if (op === 'lock') {
        rememberBoard(null);
        const note = lockNote(r);
        if (note) return setError(note);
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
        <Text style={{ fontSize: font.xl, fontWeight: '800', color: colors.ink, textAlign: 'center' }}>{result.board} açılmadı</Text>
        <T size={font.md} color={colors.muted} style={{ textAlign: 'center' }}>
          {result.reason}
        </T>
        <Button variant="secondary" onPress={onDone} style={{ alignSelf: 'stretch' }}>
          Tamam
        </Button>
      </Card>
    );
  }
  if (exam) return <ExamPanel boardId={result.boardId} boardName={result.board} onClose={() => setExam(false)} />;
  if (files) return <SendPanel boardId={result.boardId} boardName={result.board} onClose={() => setFiles(false)} />;
  return (
    <Card style={{ gap: 12, paddingVertical: 20 }}>
      <View style={{ alignItems: 'center', gap: 6 }}>
        <Text style={{ fontSize: 40 }}>{unlockState(result).done ? '🔓' : '⏳'}</Text>
        <Text style={{ fontSize: font.xl, fontWeight: '800', color: colors.ink, textAlign: 'center' }}>{unlockState(result).title}</Text>
        {unlockState(result).note ? (
          <T size={font.md} color={colors.warning} style={{ textAlign: 'center' }}>
            {unlockState(result).note}
          </T>
        ) : (
          <T size={font.md} color={colors.muted} style={{ textAlign: 'center' }}>
            {until ? `${hhmm(until)}'e kadar ${unlockState(result).done ? 'açık' : 'açık kalır'}; zil çalınca kendiliğinden kilitlenir.` : ''}
          </T>
        )}
        <T size={font.sm} color={colors.faint} style={{ textAlign: 'center' }}>
          {WHY[result.as]}
        </T>
      </View>
      {result.offlineCode && (
        <View style={{ backgroundColor: colors.warningSoft, borderRadius: 16, padding: 14, gap: 6, alignItems: 'center' }}>
          <T size={font.md} weight="700" color={colors.warning}>
            Tahta internete bağlı değil. Tahtada “İnternet yoksa: kod gir”e dokunup bu kodu yazın:
          </T>
          <Text style={{ fontSize: 34, fontWeight: '800', letterSpacing: 6, color: colors.ink }}>{result.offlineCode}</Text>
          <T size={font.sm} color={colors.muted}>
            Kod 30 saniye geçerlidir.
          </T>
        </View>
      )}
      {error && (
        <T size={font.md} color={colors.danger}>
          {error}
        </T>
      )}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {result.lessonEnd && (
          <Button variant="secondary" loading={busy === 'extend'} disabled={Boolean(busy) || !canExtend} onPress={() => void run('extend')} style={{ flex: 1 }}>
            {canExtend ? '+2 dk uzat' : 'Uzat: son 1 dk'}
          </Button>
        )}
        <Button loading={busy === 'lock'} disabled={Boolean(busy)} onPress={() => void run('lock')} style={{ flex: 1 }}>
          Şimdi kilitle
        </Button>
      </View>
      <Button variant="secondary" icon="paperclip" onPress={() => setFiles(true)}>
        Gönder
      </Button>
      <Button variant="secondary" icon="hourglass-outline" onPress={() => setExam(true)}>
        Sınav sayacı
      </Button>
      <Button variant="secondary" onPress={onDone}>
        Tamam
      </Button>
    </Card>
  );
}

/** İdareden tahtalara anons: bütün okul ya da bir kat; tam ekran yalnızca idare */
/** Sesli anons kaydı: basılı tut, konuş (en çok 30 sn); dinle ve gönder */
function VoiceRecorder({ floor, onSent }: { floor: string | null; onSent: (msg: string) => void }) {
  const { school } = useAuth();
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [uri, setUri] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(0);
  const [now, setNow] = useState(0);
  const player = useAudioPlayer(uri ? { uri } : null);
  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => {
      setNow(Date.now());
      if (Date.now() - started > 30_000) void stop();
    }, 200);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording, started]);
  const start = async () => {
    setError(null);
    const perm = await requestRecordingPermissionsAsync();
    if (!perm.granted)
      return setError(
        perm.canAskAgain === false
          ? 'Mikrofon izni kapalı. Telefonun Ayarlar › Uygulamalar › Okul Yayın › İzinler bölümünden mikrofonu açın.'
          : 'Mikrofon izni verilmedi.',
      );
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    recorder.record();
    setUri(null);
    setStarted(Date.now());
    setNow(Date.now());
    setRecording(true);
  };
  const stop = async () => {
    if (!recording) return;
    setRecording(false);
    await recorder.stop();
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    setUri(recorder.uri);
  };
  const send = async () => {
    if (!uri || !school) return;
    setBusy(true);
    setError(null);
    try {
      const ext = (uri.split('?')[0]!.split('.').pop() || 'm4a').toLowerCase();
      const name = `anons.${['m4a', 'mp4', 'aac', 'webm', 'ogg', '3gp', 'wav'].includes(ext) ? ext : 'm4a'}`;
      let file: File | undefined;
      if (Platform.OS === 'web') file = new File([await (await fetch(uri)).blob()], name);
      const r = await uploadFile<{ count: number; online: number }>(`/api/schools/${school.id}/boards/voice${floor ? `?floor=${encodeURIComponent(floor)}` : ''}`, { uri, name, mimeType: 'audio/mp4', file });
      onSent(r.count ? `${r.online} tahtada çaldı${r.count > r.online ? `; ${r.count - r.online} tahta çevrimdışı` : ''}.` : 'Gönderilecek tahta yok.');
      setUri(null);
    } catch (e) {
      setError(errorText(e, 'Gönderilemedi'));
    } finally {
      setBusy(false);
    }
  };
  const secs = recording ? Math.min(30, Math.floor((now - started) / 1000)) : 0;
  return (
    <View style={{ gap: 10, alignItems: 'center' }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Basılı tutun ve konuşun"
        onPressIn={() => void start()}
        onPressOut={() => void stop()}
        style={{ width: 96, height: 96, borderRadius: 48, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.5 : 1, transform: [{ scale: recording ? 1.08 : 1 }] }}
      >
        <Icon name="mic-outline" size={36} color="#fff" />
      </Pressable>
      <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.ink }}>{recording ? `Kaydediliyor · ${secs} sn` : uri ? 'Kayıt hazır' : 'Basılı tutun, konuşun'}</Text>
      <T size={font.sm} color={colors.faint}>
        En çok 30 saniye. Tahtalarda bir kez çalar.
      </T>
      {error && (
        <T size={font.md} color={colors.danger}>
          {error}
        </T>
      )}
      {uri && !recording && (
        <View style={{ flexDirection: 'row', gap: 8, alignSelf: 'stretch' }}>
          <Button variant="secondary" icon="play-circle-outline" onPress={() => { player.seekTo(0); player.play(); }} style={{ flex: 1 }}>
            Dinle
          </Button>
          <Button icon="megaphone-outline" loading={busy} disabled={busy} onPress={() => void send()} style={{ flex: 1 }}>
            Gönder
          </Button>
        </View>
      )}
    </View>
  );
}

export function NoticePanel({ floors, admin, onClose }: { floors: string[]; admin: boolean; onClose: () => void }) {
  const path = useSchoolPath('boards/notice');
  const [mode, setMode] = useState<'text' | 'voice'>('text');
  const [text, setText] = useState('');
  const [floor, setFloor] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ count: number; online: number }>(path, { method: 'POST', body: { text: text.trim(), full, floor } });
      setSent(r.count ? `${r.online} tahtada göründü${r.count > r.online ? `; ${r.count - r.online} tahta çevrimdışı` : ''}.` : 'Gönderilecek tahta yok.');
      setText('');
    } catch (e) {
      setError(errorText(e, 'Gönderilemedi'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: 12 }}>
      <View style={{ gap: 2 }}>
        <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>Tahtalara anons</Text>
        <T size={font.sm} color={colors.muted}>
          {mode === 'voice' ? 'Sesli: kaydınız tahtalarda bir kez çalar.' : full ? 'Tam ekran: tahtayı 60 saniye kaplar.' : 'Üstte bant: dersi bölmez, 20 saniye sonra kalkar.'}
        </T>
      </View>
      {admin && (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Chip label="Yazılı" selected={mode === 'text'} onPress={() => setMode('text')} />
          <Chip label="Sesli" icon="mic-outline" selected={mode === 'voice'} onPress={() => setMode('voice')} />
        </View>
      )}
      {floors.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Chip label="Bütün okul" selected={!floor} onPress={() => setFloor(null)} />
          {floors.map((f) => (
            <Chip key={f} label={f} selected={floor === f} onPress={() => setFloor(f)} />
          ))}
        </View>
      )}
      {mode === 'voice' ? (
        <VoiceRecorder floor={floor} onSent={setSent} />
      ) : (
        <>
          <Field label="Anons" value={text} onChangeText={setText} maxLength={140} multiline placeholder="ör. 6. ders 10 dakika erken bitecek." />
          {admin && (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Chip label="Üstte bant" selected={!full} onPress={() => setFull(false)} />
              <Chip label="Tam ekran" selected={full} onPress={() => setFull(true)} />
            </View>
          )}
          <Button icon="megaphone-outline" loading={busy} disabled={!text.trim() || busy} onPress={() => void send()}>
            Gönder
          </Button>
        </>
      )}
      {error && (
        <T size={font.md} color={colors.danger}>
          {error}
        </T>
      )}
      {sent && (
        <T size={font.md} color={colors.success} weight="700">
          {sent}
        </T>
      )}
      <Button variant="secondary" onPress={onClose}>
        Kapat
      </Button>
    </View>
  );
}
