import { errorText } from '@okulpano/shared';
import { classLabel } from '../../src/day.ts';
import { useQueryClient } from '@tanstack/react-query';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { api } from '../../src/api.ts';
import { useAuth, useSchoolPath } from '../../src/auth.tsx';
import { FilePanel } from '../../src/boardFiles.tsx';
import { BoardAdmin } from '../../src/boardAdmin.tsx';
import { ExamPanel, NoticePanel, UnlockCard, useBoards, type BoardRow, type UnlockResult } from '../../src/boards.tsx';
import { Sheet } from '../../src/sheet.tsx';
import { Text } from '../../src/text.tsx';
import { colors } from '../../src/theme.ts';
import { Button, Card, Chip, confirm, Empty, ErrorNote, Loading, Screen, T } from '../../src/ui.tsx';

/*
 * Akıllı tahtalar (mobil): kat kat tahtaların durumu; nöbetçi ve idare açar ya da kilitler. Teneffüste bütün tahtalar
 * kendiliğinden kilitlenir; burada "kilitli mi" denetimi yapılır.
 */

const hhmm = (iso: string) => new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

type Tone = { bg: string; fg: string; label: string };

function toneOf(b: BoardRow): Tone {
  if (b.removeRequested) return { bg: colors.dangerSoft, fg: colors.danger, label: 'Kaldırılıyor' };
  if (b.needsSetup) return { bg: colors.warningSoft, fg: colors.warning, label: 'Kurulum bekliyor' };
  if (b.exam) return { bg: colors.warningSoft, fg: colors.warning, label: `Sınav · ${hhmm(b.exam.until)}` };
  if (b.unlocked) return { bg: colors.successSoft, fg: colors.success, label: `Açık · ${hhmm(b.unlocked.until)}` };
  if (!b.online) return { bg: colors.warningSoft, fg: colors.warning, label: 'Çevrimdışı' };
  return { bg: colors.primarySoft, fg: colors.muted, label: 'Kilitli' };
}

export default function Tahtalar() {
  const { role: who } = useAuth();
  // Tahta listesi yalnızca idarede; öğretmen kendi açtığı tahtaya Bugün'deki "ET Tahta" düğmesinden ulaşır
  if (who !== 'owner' && who !== 'admin') return <Redirect href="/tahta/benim" />;
  return <TahtaListesi />;
}

function TahtaListesi() {
  const q = useBoards({ refetchInterval: 20_000 });
  const { school, role, can } = useAuth();
  const admin = role === 'owner' || role === 'admin';
  const canNotice = admin || can('announcements.manage');
  const { anons } = useLocalSearchParams<{ anons?: string }>();
  const [notice, setNotice] = useState(anons === '1');
  const [sendAll, setSendAll] = useState(false);
  const [fileFor, setFileFor] = useState(false);
  const qc = useQueryClient();
  const base = useSchoolPath('boards');
  const [floor, setFloor] = useState<string | null>(null);
  const [open, setOpen] = useState<BoardRow | null>(null);
  const [result, setResult] = useState<UnlockResult | null>(null);
  const [exam, setExam] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const all = q.data ?? [];
  const floors = useMemo(() => [...new Set(all.map((b) => b.floor).filter((f): f is string => Boolean(f)))].sort((a, b) => a.localeCompare(b, 'tr')), [all]);
  const rows = all.filter((b) => !floor || b.floor === floor);
  const locked = rows.filter((b) => !b.unlocked).length;
  const offline = rows.filter((b) => !b.online).length;
  const refresh = () => qc.invalidateQueries({ queryKey: [school?.id, 'boards'] });

  const act = async (b: BoardRow, op: 'unlock' | 'lock') => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<UnlockResult | { ok: true }>(`${base}/${b.id}/${op}`, { method: 'POST', body: {} });
      if (op === 'unlock') setResult(r as UnlockResult);
      else setOpen(null);
      await refresh();
    } catch (e) {
      setError(errorText(e, 'Olmadı'));
    } finally {
      setBusy(false);
    }
  };

  const lockAll = async () => {
    const where = floor ? `${floor}'taki` : 'okuldaki';
    if (!(await confirm({ title: `${where} bütün tahtalar kilitlensin mi?`, message: `${rows.length} tahta hemen kilitlenir; açık derslerde öğretmen yeniden okutarak açar.`, tone: 'danger', hold: true, holdLabel: 'Kilitlemek için basılı tutun' }))) return;
    try {
      await api(`${base}/lock-all`, { method: 'POST', body: { floor } });
      await refresh();
    } catch (e) {
      setError(errorText(e, 'Kilitlenemedi'));
    }
  };

  return (
    <Screen
      back
      title="Akıllı tahtalar"
      subtitle="Teneffüste bütün tahtalar kendiliğinden kilitlenir"
      refreshing={q.isRefetching}
      onRefresh={() => void q.refetch()}
      footer={
        all.length ? (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button variant="secondary" icon="qr-code-outline" onPress={() => router.push('/tahta/okut')} style={{ flex: 1 }}>
              Okut ve aç
            </Button>
            <Button variant="delete" onPress={() => void lockAll()} style={{ flex: 1 }}>
              {floor ? 'Kattakileri kilitle' : 'Hepsini kilitle'}
            </Button>
            {canNotice && <Button variant="secondary" icon="megaphone-outline" onPress={() => setNotice(true)} accessibilityLabel="Tahtalara anons" />}
            {admin && <Button variant="secondary" icon="paperclip" onPress={() => setSendAll(true)} accessibilityLabel="Tahtalara dosya gönder" />}
          </View>
        ) : undefined
      }
    >
      <ErrorNote error={q.error} />
      {q.isLoading ? (
        <Loading />
      ) : !all.length ? (
        <Empty icon="tv-outline" title="Henüz tahta yok" text="Tahtalar web panelinde Akıllı tahtalar sayfasından eklenir." />
      ) : (
        <>
          {floors.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8 }}>
              <Chip label={`Bütün okul · ${all.length}`} selected={!floor} onPress={() => setFloor(null)} />
              {floors.map((f) => (
                <Chip key={f} label={f} selected={floor === f} onPress={() => setFloor(f)} />
              ))}
            </ScrollView>
          )}
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: locked === rows.length ? colors.successSoft : colors.warningSoft }}>
            <Text style={{ fontSize: 24 }}>{locked === rows.length ? '✓' : '!'}</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '800', color: colors.ink }}>
                {floor ?? 'Okul'}: {locked} / {rows.length} kilitli
              </Text>
              {offline > 0 && (
                <T size={12.5} color={colors.muted}>
                  {offline} tahta çevrimdışı; kendi saatine göre kilitlenir.
                </T>
              )}
            </View>
          </Card>
          {error && (
            <T size={13} color={colors.danger}>
              {error}
            </T>
          )}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {rows.map((b) => {
              const t = toneOf(b);
              return (
                <Pressable
                  key={b.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${b.name}, ${t.label}`}
                  onPress={() => router.push(`/tahta/${b.id}`)}
                  style={{ width: '31.5%', minHeight: 74, borderRadius: 14, padding: 10, backgroundColor: t.bg, justifyContent: 'center', gap: 3 }}
                >
                  <Text style={{ fontSize: 14, fontWeight: '800', color: colors.ink }} numberOfLines={1}>
                    {b.className ? classLabel(b.className) : b.name}
                  </Text>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: t.fg }} numberOfLines={1}>
                    {t.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </>
      )}
      {sendAll && (
        <Sheet open onClose={() => setSendAll(false)}>
          <FilePanel floors={floors} onClose={() => setSendAll(false)} />
        </Sheet>
      )}
      {notice && (
        <Sheet open onClose={() => setNotice(false)}>
          <NoticePanel floors={floors} admin={admin} onClose={() => setNotice(false)} />
        </Sheet>
      )}
      {open && (
        <Sheet open onClose={() => setOpen(null)}>
          {fileFor ? (
            <FilePanel boardId={open.id} boardName={open.name} onClose={() => setFileFor(false)} />
          ) : exam ? (
            <ExamPanel boardId={open.id} boardName={open.name} onClose={() => setExam(false)} />
          ) : result ? (
            <UnlockCard
              result={result}
              onDone={() => {
                setResult(null);
                setOpen(null);
              }}
            />
          ) : (
            <View style={{ gap: 12 }}>
              <Text style={{ fontSize: 18, fontWeight: '800', color: colors.ink }}>{open.name}</Text>
              <T size={13} color={colors.muted}>
                {[open.className, open.floor, toneOf(open).label, open.unlocked?.by ? `açan: ${open.unlocked.by}` : null].filter(Boolean).join(' · ')}
              </T>
              {error && (
                <T size={13} color={colors.danger}>
                  {error}
                </T>
              )}
              {open.unlocked ? (
                <>
                  <Button loading={busy} onPress={() => void act(open, 'lock')}>
                    Kilitle
                  </Button>
                  <Button variant="secondary" icon="paperclip" onPress={() => setFileFor(true)}>
                    Dosya gönder
                  </Button>
                  <Button variant="secondary" icon="hourglass-outline" onPress={() => setExam(true)}>
                    Sınav sayacı
                  </Button>
                </>
              ) : (
                <Button loading={busy} onPress={() => void act(open, 'unlock')}>
                  Uzaktan aç
                </Button>
              )}
              <T size={12} color={colors.faint}>
                Uzaktan açma yalnızca ders saatinde ve sınıfa girdiğinizde kullanılmalıdır; tahta dersin sonunda kendiliğinden kilitlenir.
              </T>
              <BoardAdmin
                board={open}
                admin={admin}
                onRemoved={() => {
                  setOpen(null);
                  void refresh();
                }}
              />
            </View>
          )}
        </Sheet>
      )}
    </Screen>
  );
}
