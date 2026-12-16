import { boardOfflineState, errorText, zoneKey, zoneNames } from '@okulpano/shared';
import { classLabel } from '../../src/day.ts';
import { useQueryClient } from '@tanstack/react-query';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { sharedRoomLabels } from '@okulpano/shared/schoolName';
import { useSchoolInfo, useSchoolQuery } from '../../src/data.ts';
import { MyLessonCard, type MyLesson } from '../../src/boardLesson.tsx';
import { api } from '../../src/api.ts';
import { useAuth, useSchoolPath } from '../../src/auth.tsx';
import { FilePanel } from '../../src/boardFiles.tsx';
import { SendPanel } from '../../src/boardLink.tsx';
import { BoardAdmin } from '../../src/boardAdmin.tsx';
import { PlanPanel, type PlanRow } from '../../src/boardPlan.tsx';
import { ExamPanel, isTrouble, NoticePanel, UnlockCard, updateProgress, useBoards, type BoardRow, type UnlockResult } from '../../src/boards.tsx';
import { Sheet } from '../../src/sheet.tsx';
import { ConflictPill } from '../../src/roomConflicts.tsx';
import { Text } from '../../src/text.tsx';
import { colors, tiles, font } from '../../src/theme.ts';
import { Banner, Button, Chip, confirm, Empty, ErrorNote, HeaderButton, Icon, Loading, Screen, T } from '../../src/ui.tsx';
import { withFeature } from '../../src/lockedFeature.tsx';

/*
 * Akıllı tahtalar (mobil): kat kat tahtaların durumu; nöbetçi ve idare açar ya da kilitler. Teneffüste bütün tahtalar
 * kendiliğinden kilitlenir; burada "kilitli mi" denetimi yapılır.
 */

const hhmm = (iso: string) => new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

/** kind (tasarım 2A): kilitli dolu hap ve yeşil nokta, çevrimdışı kesik çizgili hap ve içi boş nokta */
type Tone = { bg: string; fg: string; dot: string; label: string; kind?: 'locked' | 'offline' };

/** Durum rengi: açık yeşil, sınav sarı, sorunlu kırmızı, kilitli ve çevrimdışı sade */
function toneOf(b: BoardRow): Tone {
  if (b.removeRequested) return { bg: tiles.peach.bg, fg: tiles.peach.fg, dot: '#ea580c', label: 'Kaldırılıyor' };
  if (b.needsSetup) return { bg: tiles.peach.bg, fg: tiles.peach.fg, dot: '#ea580c', label: 'Kurulum bekliyor' };
  if (b.condition === 'ui') return { bg: colors.dangerSoft, fg: colors.danger, dot: '#dc2626', label: 'Kilit ekranı çalışmıyor' };
  if (b.condition === 'unlocked') return { bg: colors.dangerSoft, fg: colors.danger, dot: '#dc2626', label: 'Kilitlenmedi' };
  if (b.exam) return { bg: tiles.sun.bg, fg: tiles.sun.fg, dot: '#ca8a04', label: `Sınav · ${hhmm(b.exam.until)}` };
  if (b.unlocked) return { bg: tiles.mint.bg, fg: tiles.mint.fg, dot: '#16a34a', label: `Açık · ${hhmm(b.unlocked.until)}` };
  // Çevrimdışı (tasarım C): kapatıldı sade, nedeni bilinmeyen bağlantı kopması ders saatinde turuncu, hizmet durdurulduysa kırmızı
  if (!b.online) {
    const o = boardOfflineState(b);
    const label = o.at && new Date(o.at).toDateString() === new Date().toDateString() ? `${o.label} · ${hhmm(o.at)}` : o.label;
    if (o.tone === 'red') return { bg: colors.dangerSoft, fg: colors.danger, dot: '#dc2626', label };
    if (o.tone === 'amber') return { bg: 'transparent', fg: colors.warning, dot: '#ea580c', label, kind: 'offline' };
    return { bg: 'transparent', fg: colors.faint, dot: '#94a3b8', label, kind: 'offline' };
  }
  return { bg: colors.card, fg: colors.ink, dot: '#16a34a', label: 'Kilitli', kind: 'locked' };
}

const WORKSHOP = '__atolye__';
/** Atölye alanı süzgeci: önek + alan adı */
const ZONE = '__alan__';

/** Güncelleme sürerken ilerleme hapı (tasarım 2A): iniyorsa yüzde kadar dolar, kurulurken tam dolu ve soluk */
function UpdatePill({ b }: { b: BoardRow }) {
  const p = updateProgress(b);
  if (!p) return null;
  const label = p.state === 'installing' ? 'Kuruluyor…' : p.pct === null ? 'Güncelleniyor' : `Güncelleniyor · %${p.pct}`;
  return (
    <View
      accessibilityLabel={label}
      style={{ alignSelf: 'flex-start', marginTop: 5, borderRadius: 99, overflow: 'hidden', backgroundColor: colors.infoSoft, borderWidth: 1, borderColor: colors.info }}
    >
      <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${p.state === 'installing' ? 100 : (p.pct ?? 0)}%`, backgroundColor: colors.info, opacity: p.state === 'installing' ? 0.18 : 0.25 }} />
      <Text style={{ paddingHorizontal: 9, paddingVertical: 2, fontSize: font.xs, fontWeight: '800', color: colors.info }}>{label}</Text>
    </View>
  );
}

/** Bento özetinin küçük kutusu (tasarım A): açık ve sorunlu tahta sayısı */
function Mini({ n, label, bg, fg }: { n: number; label: string; bg: string; fg: string }) {
  return (
    <View style={{ flex: 1, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: bg, justifyContent: 'center' }}>
      <Text style={{ fontSize: 22, fontWeight: '800', color: fg, lineHeight: 26 }}>{n}</Text>
      <Text style={{ fontSize: font.xs, fontWeight: '700', color: fg, opacity: 0.85 }}>{label}</Text>
    </View>
  );
}

/** Tahta kutusu (tasarım A): rengi durumunu söyler; kendi dersinin tahtası turkuaz çerçeveli ve "Dersiniz" yazar */
function BoardBox({ b, mine, width, onPress }: { b: BoardRow; mine: boolean; width: number; onPress: () => void }) {
  const t = toneOf(b);
  const name = b.kind === 'workshop' ? b.name : b.className ? classLabel(b.className) : b.name;
  const label = mine && t.kind === 'locked' ? 'Dersiniz' : t.label;
  const fg = t.kind === 'locked' ? colors.ink : t.fg;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${label}`}
      onPress={onPress}
      style={({ pressed }) => ({
        width,
        minHeight: 62,
        borderRadius: 16,
        paddingHorizontal: 9,
        paddingVertical: 8,
        backgroundColor: t.kind === 'offline' ? 'transparent' : t.kind === 'locked' ? colors.card : t.bg,
        borderWidth: mine ? 2 : t.kind ? 1 : 0,
        borderStyle: t.kind === 'offline' && !mine ? 'dashed' : 'solid',
        borderColor: mine ? tiles.ink.bg : t.kind === 'offline' ? t.dot : colors.border,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ fontSize: font.base, fontWeight: '800', color: fg }} numberOfLines={2}>
        {name}
      </Text>
      <Text style={{ fontSize: font.xs, fontWeight: '700', color: t.kind === 'locked' ? colors.faint : t.fg, marginTop: 2 }} numberOfLines={2}>
        {label}
      </Text>
      {b.unlocked?.by && !b.exam ? (
        <Text style={{ fontSize: font.xs, color: t.fg, opacity: 0.8 }} numberOfLines={1}>
          {b.unlocked.by}
        </Text>
      ) : null}
      <UpdatePill b={b} />
      <ConflictPill count={b.roomConflicts?.open ?? 0} />
    </Pressable>
  );
}

export default withFeature('boards', 'Tahtalar', Tahtalar);

function Tahtalar() {
  const { role: who, school } = useAuth();
  // Tahta listesi idarede ve tahta sorumlularında; öğretmen kendi açtığı tahtaya Bugün'deki "Akıllı tahta" düğmesinden ulaşır
  if (who !== 'owner' && who !== 'admin' && !school?.boardManager) return <Redirect href="/tahta/benim" />;
  return <TahtaListesi />;
}

function TahtaListesi() {
  // Güncelleme süren tahta varken ilerleme 3 saniyede bir yenilenir
  const [fast, setFast] = useState(false);
  const q = useBoards({ refetchInterval: fast ? 3000 : 20_000 });
  const updating = Boolean(q.data?.some((b) => updateProgress(b)));
  useEffect(() => setFast(updating), [updating]);
  const { school, role, can } = useAuth();
  const admin = role === 'owner' || role === 'admin';
  // Tahta yönetimi (uzaktan aç, kaldır): idare ve tahta sorumluları
  const manager = admin || Boolean(school?.boardManager);
  const canNotice = admin || can('announcements.manage');
  const { anons } = useLocalSearchParams<{ anons?: string }>();
  const [notice, setNotice] = useState(anons === '1');
  const [sendAll, setSendAll] = useState(false);
  const [fileFor, setFileFor] = useState(false);
  const qc = useQueryClient();
  const base = useSchoolPath('boards');
  const [floor, setFloor] = useState<string | null>(null);
  const [view, setView] = useState<'list' | 'plan'>('list');
  const [open, setOpen] = useState<BoardRow | null>(null);
  const [result, setResult] = useState<UnlockResult | null>(null);
  const [exam, setExam] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const my = useSchoolQuery<MyLesson>('boards/my-lesson', { refetchInterval: 30_000 });
  const myBoard = my.data?.board?.id ?? null;
  const insets = useSafeAreaInsets();
  // Kutular üç sütun: genişlik satırın ölçüsünden (yüzde ile aradaki boşluk taşabilir)
  const [gridW, setGridW] = useState(0);
  const boxW = gridW ? Math.floor((gridW - 16) / 3) : 0;
  const all = useMemo(() => q.data ?? [], [q.data]);
  const floors = useMemo(() => [...new Set(all.map((b) => b.floor).filter((f): f is string => Boolean(f)))].sort((a, b) => a.localeCompare(b, 'tr')), [all]);
  // Atölye alanları (ör. "Atölye binası"): her biri ayrı süzgeç ve başlık; alansız atölyeler "Atölye" süzgecinde
  const zones = useMemo(() => zoneNames(all), [all]);
  const inZone = (b: BoardRow, z: string) => b.kind === 'workshop' && Boolean(b.zone) && zoneKey(b.zone!) === zoneKey(z);
  const hasWorkshop = all.some((b) => b.kind === 'workshop' && !b.zone);
  const zoneOf = floor?.startsWith(ZONE) ? floor.slice(ZONE.length) : null;
  const info = useSchoolInfo();
  const room = sharedRoomLabels(info.data?.name ?? '', info.data?.settings?.schoolType);
  // Süzgeç: kat adı, alan ya da WORKSHOP (alanı olmayan atölye ve laboratuvarlar)
  const rows = all.filter((b) => (zoneOf !== null ? inZone(b, zoneOf) : floor === WORKSHOP ? b.kind === 'workshop' && !b.zone : !floor || b.floor === floor));
  // Tahtalar kat kat (tasarım A): her kat, her atölye alanı ve alansız atölyeler kendi başlığı altında
  const sections = useMemo(() => {
    const groups = new Map<string, BoardRow[]>();
    for (const b of rows) {
      const key = b.kind === 'workshop' ? (b.zone ? b.zone : room.many) : (b.floor ?? 'Diğer');
      groups.set(key, [...(groups.get(key) ?? []), b]);
    }
    const order = [...floors, 'Diğer', ...zones, room.many];
    return [...groups.entries()].sort(([a], [b]) => (order.indexOf(a) === -1 ? 99 : order.indexOf(a)) - (order.indexOf(b) === -1 ? 99 : order.indexOf(b))).map(([title, list]) => ({ title, rows: list }));
  }, [rows, floors, zones, room.many]);
  const count = {
    // Sınavdaki tahta kilitlidir
    locked: rows.filter((b) => b.online && !b.unlocked).length,
    open: rows.filter((b) => !b.exam && b.unlocked).length,
    offline: rows.filter((b) => b.paired && !b.online).length,
    total: rows.length,
    trouble: rows.filter(isTrouble).length,
  };
  const refresh = () => qc.invalidateQueries({ queryKey: [school?.id, 'boards'] });
  const faults = all.reduce((n, b) => n + (b.openFaults?.length ?? 0), 0);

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
    const where = zoneOf !== null ? `“${zoneOf}” alanındaki` : floor === WORKSHOP ? room.inMany : floor ? `${floor}'taki` : 'Okuldaki';
    if (!(await confirm({ title: `${where} bütün tahtalar kilitlensin mi?`, message: `${rows.length} tahta hemen kilitlenir; açık derslerde öğretmen yeniden okutarak açar.`, tone: 'danger', hold: true, holdLabel: 'Kilitlemek için basılı tutun' }))) return;
    try {
      await api(`${base}/lock-all`, { method: 'POST', body: zoneOf !== null ? { kind: 'workshop', zone: zoneOf } : floor === WORKSHOP ? { kind: 'workshop', zone: zones.length ? '' : undefined } : { floor } });
      await refresh();
    } catch (e) {
      setError(errorText(e, 'Kilitlenemedi'));
    }
  };

  return (
    <Screen
      back
      title="Akıllı tahtalar"
      subtitle={all.length ? `${all.length} tahta · teneffüste kendiliğinden kilitlenir` : undefined}
      refreshing={q.isRefetching}
      onRefresh={() => void q.refetch()}
      right={
        all.length ? (
          <HeaderButton
            icon={view === 'plan' ? 'list' : 'map'}
            label={view === 'plan' ? 'Liste' : 'Kat planı'}
            onPress={() => {
              setView(view === 'plan' ? 'list' : 'plan');
              setFloor(null);
            }}
          />
        ) : undefined
      }
      fab={
        all.length ? (
          // Altta yüzen işlem çubuğu (tasarım A): son kutular altında kalmasın diye ekran alta boşluk bırakır
          <View
            style={{
              position: 'absolute',
              left: 16,
              right: 16,
              bottom: 12 + insets.bottom,
              flexDirection: 'row',
              gap: 8,
              padding: 8,
              borderRadius: 24,
              backgroundColor: colors.elevated,
              borderWidth: 1,
              borderColor: colors.elevatedBorder,
              shadowColor: '#000',
              shadowOpacity: 0.14,
              shadowRadius: 16,
              shadowOffset: { width: 0, height: 6 },
              elevation: 8,
            }}
          >
            {canNotice && (
              <Button variant="secondary" icon="megaphone-outline" onPress={() => setNotice(true)} style={{ flex: 1 }}>
                Anons
              </Button>
            )}
            {admin && (
              <Button variant="secondary" icon="paperclip" onPress={() => setSendAll(true)} style={{ flex: 1 }}>
                Dosya
              </Button>
            )}
            <Button variant="delete" icon="lock-closed-outline" onPress={() => void lockAll()} style={{ flex: 1 }}>
              Kilitle
            </Button>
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
          <MyLessonCard />
          {/* Bento özet (tasarım A): büyük kutuda kilitli tahta oranı, yanında açık ve sorunlu sayısı */}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1.25, borderRadius: 22, padding: 14, backgroundColor: tiles.ink.bg, justifyContent: 'space-between', minHeight: 116 }}>
              <Text style={{ fontSize: font.xs, fontWeight: '700', color: tiles.ink.sub }}>Şu an</Text>
              <View>
                <Text style={{ fontSize: 34, fontWeight: '800', color: tiles.ink.fg, letterSpacing: -1, lineHeight: 38 }}>{`${count.locked}/${count.total}`}</Text>
                <Text style={{ fontSize: font.xs, fontWeight: '700', color: tiles.ink.sub }}>
                  {count.offline ? `tahta kilitli · ${count.offline} çevrimdışı` : 'tahta kilitli'}
                </Text>
              </View>
            </View>
            <View style={{ flex: 1, gap: 8 }}>
              <Mini n={count.open} label="açık" bg={tiles.mint.bg} fg={tiles.mint.fg} />
              <Mini n={count.trouble} label="sorunlu" bg={count.trouble ? colors.dangerSoft : tiles.paper.chip} fg={count.trouble ? colors.danger : colors.muted} />
            </View>
          </View>
          {faults > 0 && (
            <Pressable accessibilityRole="button" onPress={() => router.push('/tahta/arizalar')}>
              <Banner icon="tool" tone="danger" title={`${faults} açık arıza`} text="Tahtanın testi ve olası neden" right={<Icon name="chevron-forward" size={18} color={colors.danger} />} />
            </Pressable>
          )}
          {admin && (
            <Button variant="secondary" icon="megaphone-outline" onPress={() => router.push('/tahta/cagri')}>
              Sınıfa çağrı
            </Button>
          )}
          {error && view === 'plan' && (
            <T size={font.md} color={colors.danger}>
              {error}
            </T>
          )}
          {view === 'plan' ? (
            <PlanPanel
              boards={all as PlanRow[]}
              workshopLabel={room.many}
              paused={Boolean(open || sendAll || notice)}
              onBox={(b) => {
                setResult(null);
                setExam(false);
                setFileFor(false);
                setError(null);
                setOpen(b);
              }}
            />
          ) : (
            <>
          {(floors.length > 0 || hasWorkshop || zones.length > 0) && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8 }}>
              <Chip label="Bütün okul" selected={!floor} onPress={() => setFloor(null)} />
              {floors.map((f) => (
                <Chip key={f} label={f} selected={floor === f} onPress={() => setFloor(f)} />
              ))}
              {zones.map((z) => (
                <Chip key={z} label={z} selected={zoneOf !== null && zoneKey(zoneOf) === zoneKey(z)} onPress={() => setFloor(`${ZONE}${z}`)} />
              ))}
              {hasWorkshop && <Chip label={room.short} selected={floor === WORKSHOP} onPress={() => setFloor(WORKSHOP)} />}
            </ScrollView>
          )}
          {error && (
            <T size={font.md} color={colors.danger}>
              {error}
            </T>
          )}
          {sections.map((sec) => (
            <View key={sec.title} style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4, marginHorizontal: 4 }}>
                <Text style={{ fontSize: font.sm, fontWeight: '800', color: colors.muted }} accessibilityRole="header">
                  {sec.title}
                </Text>
                <Text style={{ fontSize: font.sm, fontWeight: '700', color: colors.faint }}>{`${sec.rows.length} tahta`}</Text>
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} onLayout={(e) => setGridW(e.nativeEvent.layout.width)}>
                {boxW > 0 && sec.rows.map((b) => <BoardBox key={b.id} b={b} mine={b.id === myBoard} width={boxW} onPress={() => router.push(`/tahta/${b.id}`)} />)}
              </View>
            </View>
          ))}
            </>
          )}
          {/* Yüzen işlem çubuğunun altında kalmasın */}
          <View style={{ height: insets.bottom + 16 }} />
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
            <SendPanel boardId={open.id} boardName={open.name} onClose={() => setFileFor(false)} />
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
              <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>{open.name}</Text>
              <T size={font.md} color={colors.muted}>
                {[(open as PlanRow).placeName, open.className, open.floor, toneOf(open).label, open.unlocked?.by ? `açan: ${open.unlocked.by}` : null].filter(Boolean).join(' · ')}
              </T>
              {error && (
                <T size={font.md} color={colors.danger}>
                  {error}
                </T>
              )}
              {open.unlocked ? (
                <>
                  <Button loading={busy} onPress={() => void act(open, 'lock')}>
                    Kilitle
                  </Button>
                  <Button variant="secondary" icon="paperclip" onPress={() => setFileFor(true)}>
                    Gönder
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
              <T size={font.sm} color={colors.faint}>
                Uzaktan açma yalnızca ders saatinde ve sınıfa girdiğinizde kullanılmalıdır; tahta dersin sonunda kendiliğinden kilitlenir.
              </T>
              <BoardAdmin
                board={open}
                admin={manager}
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
