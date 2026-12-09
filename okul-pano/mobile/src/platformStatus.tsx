import type { SupportTicket } from '@okulpano/shared/issues';
import { schoolFullName } from '@okulpano/shared/schoolName';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { errorText } from '@okulpano/shared';
import { api } from './api.ts';
import { openChoice } from './confirm.tsx';
import { useAcademicCalendars, usePlatformSchools, useSignups } from './data.ts';
import { fullDate, timeAgo } from './day.ts';
import { useOpenSchool, useContactRequests } from './platform.tsx';
import { Text } from './text.tsx';
import { colors, font, tiles, type TileTone } from './theme.ts';
import { Badge, Button, Card, confirm, Icon, SectionTitle } from './ui.tsx';

/*
 * Platform ana ekranı: web panelindeki "Yapılacaklar" ve "Durum" kartlarının telefondaki karşılığı. İçerik ve kurallar
 * webdeki Genel Bakış ile aynıdır (apps/admin/src/pages/PlatformHome.tsx); aynı uçları kullanır.
 */

const DAY = 86400_000;
type Tone = 'success' | 'warning' | 'danger' | 'primary' | 'muted';

interface ServerView {
  enabled: boolean;
  host?: 'render' | 'vps';
  current: string | null;
  available?: string | null;
  state?: 'latest' | 'ok' | 'updating' | 'failed' | 'rolledback' | null;
  message?: string | null;
  at?: string | null;
  checkedAt?: string | null;
  availableSince?: string | null;
  auto?: boolean;
  requestedAt?: string | null;
}
interface MailView {
  source: 'env' | 'panel' | null;
  broken: boolean;
}
interface BoardRelease {
  stable: string | null;
  beta: string | null;
  pending: string | null;
  betaSince: string | null;
  promoteDays: number;
  running: number;
  failed: number;
  promoted: boolean;
}

const TOPIC: Record<string, string> = { demo: 'Tanıtım', quote: 'Fiyat', question: 'Soru' };

/** Gece güncellemesi (03.45) bu zamandan sonra yapılmış olmalıydı */
function lastNightly(now = new Date()): number {
  const d = new Date(now);
  d.setHours(3, 45, 0, 0);
  if (now.getTime() < d.getTime() + 15 * 60_000) d.setDate(d.getDate() - 1);
  return d.getTime();
}
function serverMissed(v: ServerView | undefined): boolean {
  if (v?.host === 'render') return v.state === 'failed';
  if (!v?.enabled || !v.available) return false;
  if (!v.auto || v.state === 'failed' || v.state === 'rolledback') return true;
  return Boolean(v.availableSince && Date.parse(v.availableSince) < lastNightly());
}

function useServer() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['platform', 'server'],
    queryFn: () => api<ServerView>('/api/platform/server'),
    refetchInterval: (query) => (query.state.data?.requestedAt || query.state.data?.state === 'updating' ? 5000 : false),
  });
  const update = useMutation({
    mutationFn: () => api<ServerView>('/api/platform/server/update', { method: 'POST' }),
    onSuccess: (v) => qc.setQueryData(['platform', 'server'], v),
  });
  const v = q.data;
  const busy = Boolean(v?.requestedAt) || v?.state === 'updating';
  const ask = async () => {
    const ok = await confirm({
      title: 'Sunucu güncellensin mi?',
      message:
        v?.host === 'render'
          ? 'Render yeni sürümü derleyip açar (3-5 dakika). Bu sırada eski sürüm çalışmaya devam eder; yeni sürüm açılmazsa eski sürüm kalır.'
          : 'Önce yedek alınır. Uygulama 1 dakika içinde yeniden başlar; panolar, tahtalar ve telefonlar 30 saniye kadar bağlantıyı kaybeder ve kendiliğinden yeniden bağlanır. Yeni sürüm açılmazsa önceki sürüme dönülür.',
      confirmLabel: 'Güncelle',
      tone: 'warning',
    });
    if (ok) update.mutate();
  };
  return { v, busy, update, ask };
}

interface Task {
  key: string;
  tag: string;
  tone: TileTone;
  title: string;
  detail: string;
  action: ReactNode;
}

/** Bekleyen iş sayısı (ana ekrandaki sayı kartı için de) ve satırlar */
export function usePlatformTasks(): Task[] {
  const qc = useQueryClient();
  const signups = useSignups();
  const support = useQuery({ queryKey: ['platform-support'], queryFn: () => api<SupportTicket[]>('/api/platform/support') });
  const calendars = useAcademicCalendars();
  const contact = useContactRequests();
  const server = useServer();
  const approve = useMutation({
    mutationFn: (id: string) => api(`/api/platform/signups/${id}/approve`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['platform'] }),
  });

  const tasks: Task[] = [
    ...(signups.data ?? [])
      .filter((s) => !s.expired)
      .map((s) => ({
        key: `s-${s.id}`,
        tag: 'Kayıt',
        tone: 'sky' as TileTone,
        title: schoolFullName(s.schoolName, s.schoolType),
        detail: `${s.city ? `${s.city} · ` : ''}${timeAgo(s.createdAt)} başvurdu`,
        action: (
          <Button size="sm" loading={approve.isPending && approve.variables === s.id} onPress={() => approve.mutate(s.id)}>
            Onayla
          </Button>
        ),
      })),
    ...(support.data ?? [])
      .filter((t) => t.status === 'new')
      .map((t) => ({
        key: `t-${t.id}`,
        tag: 'Destek',
        tone: 'rose' as TileTone,
        title: t.subject,
        detail: `${t.schoolName} · yanıt bekliyor`,
        action: (
          <Button size="sm" variant="secondary" onPress={() => router.push(`/talep/${t.id}?p=1`)}>
            Aç
          </Button>
        ),
      })),
    ...(calendars.data ?? [])
      .filter((c) => c.pending || c.status === 'review')
      .map((c) => ({
        key: `c-${c.startYear}`,
        tag: 'Takvim',
        tone: 'sun' as TileTone,
        title: `${c.label.replace('-', '–')} MEB takvimi`,
        detail: c.pending ? `MEB duyurusundan · ${timeAgo(c.pending.foundAt)} bulundu` : 'Onay bekliyor',
        action: (
          <Button size="sm" variant="secondary" onPress={() => router.push('/takvim')}>
            İncele
          </Button>
        ),
      })),
  ];
  const v = server.v;
  if (v && (serverMissed(v) || (v.enabled && server.busy)))
    tasks.push({
      key: 'server',
      tag: 'Sunucu',
      tone: 'lilac',
      title: `Sunucu güncellemesi · ${v.available ?? 'yeni sürüm'}`,
      detail:
        v.host === 'render'
          ? v.state === 'failed'
            ? `Render'da yüklenemedi: ${v.message ?? 'bilinmeyen neden'}`
            : 'Render yeni sürümü yüklüyor'
          : !v.auto
            ? 'Otomatik güncelleme kapalı'
            : v.state === 'failed' || v.state === 'rolledback'
              ? `Gece kurulamadı: ${v.message ?? 'bilinmeyen neden'}`
              : 'Gece kendiliğinden kurulmadı',
      action: server.busy ? (
        <Text style={{ fontSize: font.sm, fontWeight: '700', color: colors.info }}>Güncelleniyor…</Text>
      ) : (
        <Button size="sm" loading={server.update.isPending} onPress={() => void server.ask()}>
          Güncelle
        </Button>
      ),
    });
  const fresh = (contact.data ?? []).filter((c) => c.status === 'new');
  if (fresh.length)
    tasks.push({
      key: 'contact',
      tag: 'İletişim',
      tone: 'mint',
      title: fresh.length === 1 ? `${TOPIC[fresh[0]!.topic]} · ${fresh[0]!.school}` : `${fresh.length} yeni iletişim formu`,
      detail: fresh.length === 1 ? fresh[0]!.name : fresh.map((c) => TOPIC[c.topic]).filter((x, i, a) => a.indexOf(x) === i).join(', '),
      action: (
        <Button size="sm" variant="secondary" onPress={() => router.push('/platform/iletisim')}>
          Aç
        </Button>
      ),
    });
  return tasks;
}

export function PlatformTasks() {
  const tasks = usePlatformTasks();
  return (
    <>
      <SectionTitle right={tasks.length ? <Badge tone="warning">{String(tasks.length)}</Badge> : undefined}>Yapılacaklar</SectionTitle>
      <Card style={{ paddingVertical: 4 }}>
        {!tasks.length ? (
          <Text style={{ fontSize: font.md, color: colors.muted, paddingVertical: 10 }}>Bekleyen iş yok. Kayıt onayları, destek talepleri, MEB takvimi ve sunucu güncellemesi burada görünür.</Text>
        ) : (
          tasks.map((t, i) => (
            <View key={t.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: colors.divider }}>
              <View style={{ width: 62, borderRadius: 999, paddingVertical: 3, backgroundColor: tiles[t.tone].bg }}>
                <Text style={{ fontSize: font.xs, fontWeight: '700', color: tiles[t.tone].fg, textAlign: 'center' }}>{t.tag}</Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ fontSize: font.md, fontWeight: '700', color: colors.ink }}>
                  {t.title}
                </Text>
                <Text numberOfLines={1} style={{ fontSize: font.sm, color: colors.muted }}>
                  {t.detail}
                </Text>
              </View>
              {t.action}
            </View>
          ))
        )}
      </Card>
    </>
  );
}

/* ---------------- Durum ---------------- */

function Row({ label, badge, tone, lines, children, onPress, first }: { label: string; badge: string; tone: Tone; lines?: string[]; children?: ReactNode; onPress?: () => void; first?: boolean }) {
  const head = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 11 }}>
      <Text style={{ flex: 1, fontSize: font.md, fontWeight: '600', color: colors.ink }}>{label}</Text>
      <Badge tone={tone}>{badge}</Badge>
      {onPress && <Icon name="chevron-forward" size={16} color={colors.faint} />}
    </View>
  );
  return (
    <View style={{ borderTopWidth: first ? 0 : 1, borderTopColor: colors.divider }}>
      {onPress ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${badge}`} onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
          {head}
        </Pressable>
      ) : (
        head
      )}
      {(lines?.length || children) && (
        <View style={{ borderLeftWidth: 2, borderLeftColor: colors.border, paddingLeft: 10, marginLeft: 2, marginTop: -4, marginBottom: 10, gap: 3 }}>
          {lines?.map((l) => (
            <Text key={l} style={{ fontSize: font.sm, color: colors.muted }}>
              {l}
            </Text>
          ))}
          {children}
        </View>
      )}
    </View>
  );
}

function ServerStatus() {
  const { v, busy, update, ask } = useServer();
  if (!v?.enabled) return null;
  const [badge, tone]: [string, Tone] = busy
    ? ['Güncelleniyor', 'primary']
    : v.available && v.host !== 'render'
      ? ['Yeni sürüm var', 'warning']
      : v.state === 'rolledback'
        ? ['Önceki sürüme dönüldü', 'danger']
        : v.state === 'failed'
          ? ['Güncellenemedi', 'danger']
          : ['Güncel', 'success'];
  const lines = [
    `Çalışan: ${v.current ?? 'bilinmiyor'}${v.available ? ` · Yeni: ${v.available}` : ''}`,
    busy
      ? v.host === 'render'
        ? 'Render derliyor (3-5 dakika)'
        : 'Uygulama birazdan yeniden başlar (1-2 dakika)'
      : v.host === 'render'
        ? v.state === 'failed'
          ? 'Son yükleme başarısız; çalışan sürüm devam ediyor'
          : v.at
            ? `Son yükleme: ${timeAgo(v.at)}`
            : 'Her gönderimde kendiliğinden yüklenir'
        : !v.auto
          ? 'Otomatik güncelleme kapalı'
          : v.available
            ? 'Kendiliğinden: bu gece 03.45'
            : `Son bakış: ${timeAgo(v.checkedAt)}`,
    ...((v.state === 'failed' || v.state === 'rolledback') && v.message && !busy ? [`${v.message} (${timeAgo(v.at)})`] : []),
  ];
  return (
    <Row label="Sunucu" badge={badge} tone={tone} lines={lines}>
      {(v.available || (v.host === 'render' && v.state === 'failed')) && !busy && (
        <View style={{ flexDirection: 'row', paddingTop: 4 }}>
          <Button size="sm" variant="secondary" loading={update.isPending} onPress={() => void ask()}>
            Güncelle
          </Button>
        </View>
      )}
      {update.error ? <Text style={{ fontSize: font.sm, color: colors.danger }}>{errorText(update.error, 'Güncelleme başlatılamadı')}</Text> : null}
    </Row>
  );
}

function BoardReleaseStatus() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['platform', 'board-release'], queryFn: () => api<BoardRelease>('/api/platform/board-release'), refetchInterval: 5 * 60_000 });
  const save = useMutation({
    mutationFn: (promoteDays: number) => api('/api/platform/board-release', { method: 'PUT', body: { promoteDays } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['platform', 'board-release'] }),
  });
  const v = q.data;
  if (!v) return null;
  const at = v.betaSince ? Date.parse(v.betaSince) + v.promoteDays * DAY : null;
  const [badge, tone]: [string, Tone] = !v.pending
    ? [`Güncel · ${v.stable ?? 'bilinmiyor'}`, 'success']
    : v.promoted
      ? [`Kararlıya geçti · ${v.pending}`, 'success']
      : v.failed
        ? ['Geçiş durdu', 'danger']
        : [`Denemede · ${v.pending}`, 'primary'];
  const lines = [
    `Kararlı: ${v.stable ?? 'bilinmiyor'} · Deneme: ${v.beta ?? 'bilinmiyor'}`,
    !v.pending
      ? 'Deneme kanalında yeni sürüm yok.'
      : v.promoted
        ? `Kararlı kanaldaki tahtalar da ${v.pending} sürümünü alıyor.`
        : v.failed
          ? `${v.failed} tahtada kurulamadı. Kararlı kanaldaki tahtalar eski sürümde kalır.`
          : !v.running
            ? 'Henüz hiçbir tahtada çalışmıyor. En az bir tahtada denenince geçiş sayılır.'
            : `${v.running} tahtada sorunsuz çalışıyor.${at ? ` Kararlıya geçiş: ${fullDate(new Date(at).toISOString())}` : ''}`,
  ];
  const pick = async () => {
    const days = await openChoice({
      title: 'Kararlıya geçiş süresi',
      message: 'Deneme kanalındaki sürüm bu kadar gün sorunsuz çalışınca kararlı kanaldaki tahtalara da gider.',
      choices: [1, 2, 3, 5, 7].map((n) => ({ value: String(n), label: `${n} gün`, kind: n === v.promoteDays ? ('primary' as const) : ('secondary' as const) })),
      cancelLabel: 'Vazgeç',
    });
    if (days && Number(days) !== v.promoteDays) save.mutate(Number(days));
  };
  return (
    <Row label="Tahta programı" badge={badge} tone={tone} lines={lines}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 4 }}>
        <Text style={{ fontSize: font.sm, color: colors.muted }}>Kararlıya geçiş süresi</Text>
        <Button size="sm" variant="secondary" loading={save.isPending} onPress={() => void pick()}>
          {`${v.promoteDays} gün`}
        </Button>
      </View>
    </Row>
  );
}

export function PlatformStatus() {
  const schools = usePlatformSchools();
  const calendars = useAcademicCalendars();
  const mail = useQuery({ queryKey: ['platform', 'mail'], queryFn: () => api<MailView>('/api/platform/mail') });
  const openSchool = useOpenSchool();
  const now = Date.now();
  const list = schools.data ?? [];
  const name = (s: (typeof list)[number]) => schoolFullName(s.name, s.settings?.schoolType);
  const ending = list
    .filter((s) => s.isActive && s.plan === 'trial' && s.trialEndsAt && Date.parse(s.trialEndsAt) > now && Date.parse(s.trialEndsAt) - now < 7 * DAY)
    .sort((a, b) => a.trialEndsAt!.localeCompare(b.trialEndsAt!));
  const supportOpen = list.filter((s) => !s.member && s.canOpen && s.supportAccessUntil && Date.parse(s.supportAccessUntil) > now);
  const review = (calendars.data ?? []).filter((c) => c.pending || c.status === 'review').length;
  const m = mail.data;
  const [mailBadge, mailTone]: [string, Tone] = !m ? ['…', 'muted'] : m.broken ? ['Anahtar çözülemedi', 'danger'] : m.source ? ['Ayarlı', 'success'] : ['Ayarlı değil', 'warning'];
  return (
    <>
      <SectionTitle>Durum</SectionTitle>
      <Card style={{ paddingVertical: 2 }}>
        <Row
          first
          label="Denemesi bitecek okul"
          badge={ending.length ? `${ending.length} okul · 7 gün içinde` : '7 gün içinde yok'}
          tone={ending.length ? 'warning' : 'muted'}
          lines={ending.map((s) => `${name(s)} · ${Math.max(1, Math.ceil((Date.parse(s.trialEndsAt!) - now) / DAY))} gün kaldı`)}
          onPress={ending.length ? () => router.push('/okullar') : undefined}
        />
        <Row label="Destek erişimi veren okul" badge={supportOpen.length ? `${supportOpen.length} okul` : 'yok'} tone={supportOpen.length ? 'primary' : 'muted'}>
          {supportOpen.length
            ? supportOpen.map((s) => {
                const hours = Math.max(1, Math.round((Date.parse(s.supportAccessUntil!) - now) / 3600_000));
                return (
                  <Pressable key={s.id} accessibilityRole="button" onPress={() => void openSchool(s.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 2 }}>
                    <Text numberOfLines={1} style={{ flex: 1, fontSize: font.sm, color: colors.ink, fontWeight: '600' }}>
                      {name(s)}
                    </Text>
                    <Text style={{ fontSize: font.sm, color: colors.muted }}>{hours < 48 ? `${hours} saat` : `${Math.round(hours / 24)} gün`}</Text>
                    <Icon name="chevron-forward" size={14} color={colors.faint} />
                  </Pressable>
                );
              })
            : null}
        </Row>
        <Row label="E-posta gönderimi" badge={mailBadge} tone={mailTone} />
        <Row label="MEB takvimi" badge={review ? `${review} yıl kontrol bekliyor` : 'Güncel'} tone={review ? 'warning' : 'success'} onPress={() => router.push('/takvim')} />
        <ServerStatus />
        <BoardReleaseStatus />
      </Card>
    </>
  );
}
