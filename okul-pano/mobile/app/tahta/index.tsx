import { BOARD_FAULT_LABELS, boardOfflineState, boardShutdownAllText, formalName, type BoardFaultKind, boardShutdownSkipped, errorText, zoneKey, zoneNames, type BoardShutdownAllPreview, type BoardShutdownAllResult } from '@okulpano/shared';
import { classLabel } from '../../src/day.ts';
import { useQueryClient } from '@tanstack/react-query';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { sharedRoomLabels } from '@okulpano/shared/schoolName';
import { useSchoolInfo, useSchoolQuery } from '../../src/data.ts';
import { MyLessonCard, useBioUnlock, type MyLesson } from '../../src/boardLesson.tsx';
import { api } from '../../src/api.ts';
import { useAuth, useSchoolPath } from '../../src/auth.tsx';
import { FilePanel } from '../../src/boardFiles.tsx';
import { SendPanel } from '../../src/boardLink.tsx';
import { BoardAdmin } from '../../src/boardAdmin.tsx';
import { PlanPanel, type PlanRow } from '../../src/boardPlan.tsx';
import { ExamPanel, isTrouble, NoticePanel, UnlockCard, updateProgress, useBoards, versionBehind, type BoardRow, type UnlockResult } from '../../src/boards.tsx';
import { Sheet } from '../../src/sheet.tsx';
import { Text } from '../../src/text.tsx';
import { colors, tiles, font } from '../../src/theme.ts';
import { Banner, Button, Card, Chip, confirm, Empty, ErrorNote, HeaderButton, Icon, Loading, Screen, T } from '../../src/ui.tsx';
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

type Fact = { icon: string; text: string; color: string };

/**
 * Satırın bilgi şeridi (tasarım D): tahta programı, Pardus, kurulum; gerekince çakışma ve arıza. Her satırda aynı
 * sırada durur; yeşil sorun yok, turuncu bekleyen iş, kırmızı müdahale gerekir.
 */
function factsOf(b: BoardRow): Fact[] {
  if (!b.paired) return [];
  const f: Fact[] = [];
  const p = updateProgress(b);
  if (p) f.push({ icon: 'desktop-outline', text: p.state === 'installing' ? 'Program kuruluyor…' : p.pct === null ? 'Program güncelleniyor' : `Program güncelleniyor · %${p.pct}`, color: colors.info });
  else if (b.agentVersion && versionBehind(b)) f.push({ icon: 'desktop-outline', text: b.online ? 'Program bekliyor' : 'Program açılınca güncellenir', color: b.online ? colors.warning : colors.danger });
  else if (b.agentVersion) f.push({ icon: 'desktop-outline', text: 'Program güncel', color: colors.success });
  // Pardus (işletim sistemi): bağlı olmayan tahtanın eski sayısı gösterilmez
  const os = b.health?.osUpdates as { pending?: number; reboot?: boolean } | undefined;
  if (!b.online || !os) f.push({ icon: 'settings-outline', text: 'Pardus bilinmiyor', color: colors.faint });
  else if (os.reboot) f.push({ icon: 'settings-outline', text: 'Pardus yeniden başlatılacak', color: colors.warning });
  else if (os.pending) f.push({ icon: 'settings-outline', text: `Pardus ${os.pending} paket`, color: colors.warning });
  else f.push({ icon: 'settings-outline', text: 'Pardus güncel', color: colors.success });
  const items = b.setup && 'items' in b.setup ? b.setup : null;
  const miss = items && !items.legacy ? Object.values(items.items).filter((v) => v === 'todo' || v === 'later' || v === 'bad').length : 0;
  if (!b.needsSetup) f.push(miss ? { icon: 'checkbox-outline', text: `Kurulum ${miss} eksik`, color: colors.warning } : { icon: 'checkbox-outline', text: 'Kurulum tamam', color: colors.success });
  if (b.roomConflicts?.open) f.push({ icon: 'warning-outline', text: `${b.roomConflicts.open} çakışma`, color: colors.warning });
  if (b.openFaults?.length) f.push({ icon: 'alert-circle-outline', text: `Arıza: ${b.openFaults.map((k) => BOARD_FAULT_LABELS[k as BoardFaultKind] ?? k).join(', ')}`, color: colors.danger });
  return f;
}

/** Satırın solundaki renkli şerit (tasarım E): kilitli gri, açık yeşil, sınav ve kurulum sarı, sorun kırmızı */
function stripeOf(b: BoardRow): string {
  if (b.removeRequested || b.condition === 'ui' || b.condition === 'unlocked') return colors.danger;
  if (b.needsSetup || b.exam) return colors.gold;
  if (b.unlocked) return colors.success;
  if (!b.online) {
    const t = boardOfflineState(b).tone;
    return t === 'red' ? colors.danger : t === 'amber' ? colors.warning : 'transparent';
  }
  // Kilitli: iki temada da seçilen orta gri
  return '#a8a29e';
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

/** Liste sırası (tasarım 3A): açıklar üstte, sonra sınavdakiler, kilitliler ve en altta çevrimdışılar */
const rank = (b: BoardRow) => (b.unlocked && !b.exam ? 0 : b.exam ? 1 : b.online ? 2 : 3);

/**
 * Tahta satırı (tasarım D + E şeridi): solda durum şeridi, ad (iki satıra kadar), tahta adı ve durum, açıksa açan,
 * altında bilgi şeridi. Kendi dersinin kilitli tahtasında "Aç" düğmesi (parmak izi); öteki satırlar tahtanın ekranına gider.
 */
function BoardLine({ b, mine, first, onOpen, opening, onPress }: { b: BoardRow; mine: boolean; first: boolean; onOpen?: () => void; opening?: boolean; onPress: () => void }) {
  const t = toneOf(b);
  // Büyük yazan ad: sınıf ya da atölye/laboratuvar adı; altında tahta adı (krokideki kod; yazılmadıysa yok)
  const name = b.kind === 'workshop' ? b.name : b.className ? classLabel(b.className) : b.name;
  const code = b.placeName?.trim() || null;
  const state = mine && t.kind === 'locked' ? 'Dersiniz · kilitli' : t.label;
  const opener = b.unlocked && !b.exam ? (b.unlocked.by ? `${formalName(b.unlocked.by)} açtı` : null) : null;
  const offline = t.kind === 'offline';
  const facts = factsOf(b);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}${code ? `, tahta adı ${code}` : ''}, ${state}${opener ? `, ${opener}` : ''}${facts.length ? `. ${facts.map((x) => x.text).join(', ')}` : ''}`}
      onPress={onPress}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 16, paddingRight: 14, paddingVertical: 12, borderTopWidth: first ? 0 : 1, borderTopColor: colors.divider, opacity: pressed ? 0.7 : 1 })}
    >
      <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, backgroundColor: stripeOf(b) }} />
      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: offline ? 'transparent' : mine && t.kind === 'locked' ? colors.primary : t.kind === 'locked' ? colors.faint : t.dot, borderWidth: offline ? 1.5 : 0, borderStyle: 'dashed', borderColor: t.dot }} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: font.base, fontWeight: '800', color: offline ? colors.muted : colors.ink }} numberOfLines={2}>
          {name}
        </Text>
        <Text style={{ fontSize: font.sm, fontWeight: '600', color: colors.muted, marginTop: 1 }} numberOfLines={2}>
          {code && (
            <>
              Tahta adı: <Text style={{ fontWeight: '800', color: offline ? colors.muted : colors.ink }}>{code}</Text>
              {' · '}
            </>
          )}
          <Text style={{ color: t.kind ? colors.muted : t.fg }}>{state}</Text>
        </Text>
        {opener && (
          <Text style={{ fontSize: font.sm, fontWeight: '800', color: colors.success, marginTop: 1 }} numberOfLines={1}>
            {opener}
          </Text>
        )}
        {facts.length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 10, rowGap: 2, marginTop: 5 }}>
            {facts.map((x) => (
              <View key={x.icon + x.text} style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                <Icon name={x.icon as 'desktop-outline'} size={12} color={x.color} />
                <Text style={{ fontSize: font.xs, fontWeight: '800', color: x.color }}>{x.text}</Text>
              </View>
            ))}
          </View>
        )}
      </View>
      {onOpen ? (
        <Button size="sm" icon="finger-print" loading={opening} onPress={onOpen}>
          Aç
        </Button>
      ) : (
        <Icon name="chevron-forward" size={18} color={colors.faint} />
      )}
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
  const [offNote, setOffNote] = useState<{ lines: string[]; tone: 'success' | 'warning' } | null>(null);
  const [shutting, setShutting] = useState(false);
  const my = useSchoolQuery<MyLesson>('boards/my-lesson', { refetchInterval: 30_000 });
  const myBoard = my.data?.board?.id ?? null;
  const insets = useSafeAreaInsets();
  const bio = useBioUnlock();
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
    return [...groups.entries()]
      .sort(([a], [b]) => (order.indexOf(a) === -1 ? 99 : order.indexOf(a)) - (order.indexOf(b) === -1 ? 99 : order.indexOf(b)))
      .map(([title, list]) => ({ title, rows: [...list].sort((x, y) => rank(x) - rank(y)) }));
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

  // Seçili kat ya da alan (kilitleme ve kapatma aynı kapsamı kullanır)
  const where = zoneOf !== null ? `“${zoneOf}” alanındaki` : floor === WORKSHOP ? room.inMany : floor ? `${floor}'taki` : 'Okuldaki';
  const scope = () => (zoneOf !== null ? { kind: 'workshop', zone: zoneOf } : floor === WORKSHOP ? { kind: 'workshop', zone: zones.length ? '' : undefined } : { floor });

  // Toplu kapatma (KURALLAR 3.5, en ağır seviye): önce kapanacak tahta sayısı yazılır, sonra basılı tutulur.
  // Açık, sınavdaki, bağlı olmayan ve programı eski tahtalar kapatılmaz; sonuçta her durum ayrı sayılır (3.8).
  const shutdownAll = async () => {
    setError(null);
    setOffNote(null);
    try {
      const p = await api<BoardShutdownAllPreview>(`${base}/shutdown-all`, { method: 'POST', body: { ...scope(), preview: true } });
      const skipped = boardShutdownSkipped(p);
      if (!p.count) {
        setOffNote({ lines: ['Kapatılacak tahta yok.', ...skipped], tone: 'warning' });
        return;
      }
      const ok = await confirm({
        title: `${where} tahtalar kapatılsın mı?`,
        message: `${p.count} tahta kapanır. Yeniden açmak için her tahtadaki güç düğmesine basılır.`,
        effects: skipped.map((text) => ({ text, ok: true })),
        tone: 'danger',
        icon: 'power-outline',
        typed: { value: String(p.count), label: `Onaylamak için ${p.count} yazın` },
        hold: true,
        holdLabel: 'Kapatmak için basılı tutun',
      });
      if (!ok) return;
      setShutting(true);
      const r = await api<BoardShutdownAllResult>(`${base}/shutdown-all`, { method: 'POST', body: { ...scope(), count: p.count } });
      setOffNote(boardShutdownAllText(r));
      await refresh();
    } catch (e) {
      setError(errorText(e, 'Tahtalar kapatılamadı'));
    } finally {
      setShutting(false);
    }
  };

  const lockAll = async () => {
    if (!(await confirm({ title: `${where} bütün tahtalar kilitlensin mi?`, message: `${rows.length} tahta hemen kilitlenir; açık derslerde öğretmen yeniden okutarak açar.`, tone: 'danger', hold: true, holdLabel: 'Kilitlemek için basılı tutun' }))) return;
    try {
      await api(`${base}/lock-all`, { method: 'POST', body: scope() });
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
            {manager && (
              <Button variant="delete" icon="power-outline" loading={shutting} disabled={shutting} onPress={() => void shutdownAll()} style={{ flex: 1 }}>
                Kapat
              </Button>
            )}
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
          {/* Bento özet (tasarım 3A): büyük kutuda açık tahta oranı, yanında kapalı (çevrimdışı) ve sorunlu sayısı */}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1.25, borderRadius: 22, padding: 14, backgroundColor: tiles.ink.bg, justifyContent: 'space-between', minHeight: 116 }}>
              <Text style={{ fontSize: font.xs, fontWeight: '700', color: tiles.ink.sub }}>Şu an</Text>
              <View>
                <Text style={{ fontSize: 34, fontWeight: '800', color: tiles.ink.fg, letterSpacing: -1, lineHeight: 38 }}>{`${count.open}/${count.total}`}</Text>
                <Text style={{ fontSize: font.xs, fontWeight: '700', color: tiles.ink.sub }}>tahta açık</Text>
              </View>
            </View>
            <View style={{ flex: 1, gap: 8 }}>
              <Mini n={count.offline} label="kapalı" bg={tiles.paper.chip} fg={colors.muted} />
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
          {shutting && (
            <T size={font.md} color={colors.muted}>
              Kapatma komutu gönderildi; tahtaların yanıtı bekleniyor.
            </T>
          )}
          {offNote && (
            <Card style={{ gap: 4 }}>
              {offNote.lines.map((l) => (
                <T key={l} size={font.md} color={offNote.tone === 'success' ? colors.success : colors.ink}>
                  {l}
                </T>
              ))}
            </Card>
          )}
          {bio.error && (
            <T size={font.md} color={colors.danger}>
              {bio.error}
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
              <Card style={{ padding: 0, gap: 0, overflow: 'hidden' }}>
                {sec.rows.map((b, i) => (
                  <BoardLine
                    key={b.id}
                    b={b}
                    first={i === 0}
                    mine={b.id === myBoard}
                    onOpen={bio.lesson?.id === b.id ? () => void bio.unlock() : undefined}
                    opening={bio.busy}
                    onPress={() => router.push(`/tahta/${b.id}`)}
                  />
                ))}
              </Card>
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
