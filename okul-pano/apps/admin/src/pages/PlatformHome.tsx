import { errorText, schoolFullName, type SupportTicket } from '@okulpano/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useToast } from '../components/Toast.tsx';
import { confirm } from '../components/confirm.tsx';
import { Badge, Button, Select, Spinner } from '../components/ui.tsx';
import { ChevronRight } from '../components/icons.tsx';
import { mailState, type MailView } from './platform/MailSettings.tsx';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { formatDate, timeAgo } from '../lib/format.ts';

interface PSchool {
  id: string;
  name: string;
  isActive: boolean;
  plan: 'trial' | 'basic' | 'pro';
  trialEndsAt: string | null;
  supportAccessUntil: string | null;
  settings?: { schoolType?: string | null } | null;
  screenCount: number;
  screensOnline?: number;
  createdAt: string;
  member: boolean;
  canOpen: boolean;
}
interface Signup {
  id: string;
  schoolName: string;
  schoolType: string;
  city: string;
  createdAt: string;
  expired: boolean;
}
interface Calendar {
  startYear: number;
  label: string;
  status: string;
  pending?: { foundAt: string } | null;
}
interface Contact {
  id: string;
  name: string;
  school: string;
  topic: 'demo' | 'quote' | 'question';
  status: 'new' | 'done';
  createdAt: string;
}

const TOPIC = { demo: 'Demo isteği', quote: 'Fiyat teklifi', question: 'Soru' } as const;
const DAY = 86400_000;

type Task = { key: string; tag: string; tone: string; title: string; detail: string; at: string; action: ReactNode };

/**
 * Platform yöneticisinin ana sayfası (A · yapılacaklar önde): üstte dört sayı, altında platformun beklettiği bütün
 * işler tek listede (kayıt onayı, destek talebi, MEB takvimi, iletişim formu); sağda denemesi biten ve destek erişimi
 * açık okullar. Yalnızca platform verisi görünür; okulların kendi içindeki işlemler görünmez (KVKK).
 */
export function PlatformHome() {
  const { me, setSchoolId } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const schools = useQuery({ queryKey: ['platform', 'schools'], queryFn: () => api<PSchool[]>('/api/platform/schools') });
  const signups = useQuery({ queryKey: ['platform', 'signups'], queryFn: () => api<Signup[]>('/api/platform/signups') });
  const support = useQuery({ queryKey: ['platform', 'support'], queryFn: () => api<SupportTicket[]>('/api/platform/support') });
  const calendars = useQuery({ queryKey: ['platform', 'academic-calendars'], queryFn: () => api<Calendar[]>('/api/platform/academic-calendars') });
  const contact = useQuery({ queryKey: ['platform', 'contact'], queryFn: () => api<Contact[]>('/api/platform/contact') });
  const mail = useQuery({ queryKey: ['platform', 'mail'], queryFn: () => api<MailView>('/api/platform/mail') });
  const server = useServer().q;
  const approve = useMutation({
    mutationFn: (x: Signup) => api(`/api/platform/signups/${x.id}/approve`, { method: 'POST' }),
    onSuccess: async (_r, x) => {
      toast.success(`${x.schoolName} açıldı`);
      await qc.invalidateQueries({ queryKey: ['platform'] });
    },
    onError: (e) => toast.error(errorText(e, 'Onaylanamadı')),
  });

  const now = Date.now();
  const list = schools.data ?? [];
  const active = list.filter((s) => s.isActive);
  const trials = active.filter((s) => s.plan === 'trial');
  const screensTotal = list.reduce((n, s) => n + s.screenCount, 0);
  const screensOnline = list.reduce((n, s) => n + (s.screensOnline ?? 0), 0);
  const month = new Date().toISOString().slice(0, 7);
  const newThisMonth = list.filter((s) => s.createdAt.slice(0, 7) === month).length;
  const ending = trials
    .filter((s) => s.trialEndsAt && Date.parse(s.trialEndsAt) - now < 7 * DAY && Date.parse(s.trialEndsAt) > now)
    .sort((a, b) => a.trialEndsAt!.localeCompare(b.trialEndsAt!));
  const supportOpen = list.filter((s) => !s.member && s.canOpen && s.supportAccessUntil && Date.parse(s.supportAccessUntil) > now);
  const name = (s: PSchool) => schoolFullName(s.name, s.settings?.schoolType);

  const waitingSignups = (signups.data ?? []).filter((s) => !s.expired);
  const tasks: Task[] = [
    ...waitingSignups.map(
      (x): Task => ({
        key: `s-${x.id}`,
        tag: 'Kayıt',
        tone: 'bg-tile-sky text-tile-sky-ink',
        title: schoolFullName(x.schoolName, x.schoolType),
        detail: `${x.city} · ${timeAgo(x.createdAt)} başvurdu`,
        at: x.createdAt,
        action: (
          <Button size="sm" loading={approve.isPending && approve.variables?.id === x.id} onClick={() => approve.mutate(x)}>
            Onayla
          </Button>
        ),
      }),
    ),
    ...(support.data ?? [])
      .filter((t) => t.status === 'new')
      .map(
        (t): Task => ({
          key: `t-${t.id}`,
          tag: 'Destek',
          tone: 'bg-tile-rose text-tile-rose-ink',
          title: t.subject,
          detail: `${t.schoolName} · yanıt bekliyor`,
          at: t.updatedAt,
          action: <LinkButton to={`/platform/destek?id=${t.id}`}>Aç</LinkButton>,
        }),
      ),
    ...(calendars.data ?? [])
      .filter((c) => c.pending || c.status === 'review')
      .map(
        (c): Task => ({
          key: `c-${c.startYear}`,
          tag: 'Takvim',
          tone: 'bg-tile-sun text-tile-sun-ink',
          title: `${c.label.replace('-', '–')} MEB takvimi`,
          detail: c.pending ? `MEB duyurusundan · ${timeAgo(c.pending.foundAt)} bulundu` : 'Onay bekliyor',
          at: c.pending?.foundAt ?? '',
          action: <LinkButton to="/tatil-takvimi#meb">İncele</LinkButton>,
        }),
      ),
  ];
  // Sunucu: yeni sürüm gece kendiliğinden kurulmadıysa (güncelleme sürerken de görünür; bitince Durum'da "Güncel")
  if (serverMissed(server.data) || (server.data?.enabled && (server.data.requestedAt || server.data.state === 'updating')))
    tasks.push({
      key: 'server',
      tag: 'Sunucu',
      tone: 'bg-tile-lilac text-tile-lilac-ink',
      title: `Sunucu güncellemesi · ${server.data!.available ?? 'yeni sürüm'}`,
      detail:
        server.data!.host === 'render'
          ? server.data!.state === 'failed'
            ? `Render'da yüklenemedi: ${server.data!.message ?? 'bilinmeyen neden'}`
            : 'Render yeni sürümü yüklüyor'
          : !server.data!.auto
            ? 'Otomatik güncelleme kapalı'
            : server.data!.state === 'failed' || server.data!.state === 'rolledback'
              ? `Gece kurulamadı: ${server.data!.message ?? 'bilinmeyen neden'}`
              : 'Gece kendiliğinden kurulmadı',
      at: server.data!.availableSince ?? '',
      action: <ServerTaskAction />,
    });
  const newContacts = (contact.data ?? []).filter((c) => c.status === 'new');
  if (newContacts.length)
    tasks.push({
      key: 'contact',
      tag: 'İletişim',
      tone: 'bg-tile-mint text-tile-mint-ink',
      title: newContacts.length === 1 ? `${TOPIC[newContacts[0]!.topic]} · ${newContacts[0]!.school}` : `${newContacts.length} yeni iletişim formu`,
      detail: newContacts.length === 1 ? newContacts[0]!.name : newContacts.map((c) => TOPIC[c.topic]).filter((v, i, a) => a.indexOf(v) === i).join(', '),
      at: newContacts[0]!.createdAt,
      action: <LinkButton to={newContacts.length === 1 ? `/platform/iletisim?id=${newContacts[0]!.id}` : '/platform/iletisim'}>Aç</LinkButton>,
    });

  const calendarReview = (calendars.data ?? []).filter((c) => c.pending || c.status === 'review').length;
  const loading = schools.isLoading;
  const hour = new Date().getHours();
  const hello = hour < 6 ? 'İyi geceler' : hour < 12 ? 'Günaydın' : hour < 18 ? 'İyi günler' : 'İyi akşamlar';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[34px] leading-[1.1] font-extrabold tracking-[-0.04em] sm:text-[42px]">
          {hello}, {me?.user.fullName.split(' ')[0]}
        </h1>
        <p className="mt-2 text-sm font-medium text-slate-500">
          Platformun bugünkü durumu · {new Intl.DateTimeFormat('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}
        </p>
      </div>

      {loading ? (
        <Spinner />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi to="/platform" tone="bg-ink text-surface" label="Etkin okul" value={String(active.length)} sub={`${trials.length} deneme · ${active.length - trials.length} abone`} />
            <Kpi to="/platform" tone="bg-tile-mint text-tile-mint-ink" label="Panolar" value={`${screensOnline}/${screensTotal}`} sub="çevrimiçi" />
            <Kpi to="#yapilacaklar" tone="bg-tile-sun text-tile-sun-ink" label="Bekleyen iş" value={String(tasks.length)} sub="onay ve talep" />
            <Kpi to="/platform" tone="bg-tile-lilac text-tile-lilac-ink" label="Bu ay yeni okul" value={String(newThisMonth)} sub={waitingSignups.length ? `${waitingSignups.length} kayıt onayda` : 'kayıt onayı yok'} />
          </div>

          <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
            <section id="yapilacaklar" className="scroll-mt-20 rounded-3xl bg-surface p-5 ring-1 ring-slate-200/70 dark:ring-white/10">
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-extrabold text-ink">Yapılacaklar</h2>
                {tasks.length > 0 && <span className="rounded-full bg-tile-sun px-2 py-0.5 text-xs font-extrabold text-tile-sun-ink">{tasks.length}</span>}
              </div>
              {!tasks.length ? (
                <p className="mt-3 text-sm text-slate-500">Bekleyen iş yok. Kayıt onayları, destek talepleri ve MEB takvimi burada görünür.</p>
              ) : (
                <ul className="mt-2 divide-y divide-slate-100 dark:divide-white/10">
                  {tasks.map((t) => (
                    <li key={t.key} className="flex items-center gap-3 py-3">
                      <span className={clsx('w-16 shrink-0 rounded-full px-2 py-0.5 text-center text-xs font-bold', t.tone)}>{t.tag}</span>
                      <div className="min-w-0 flex-1 text-sm">
                        <div className="truncate font-bold text-ink">{t.title}</div>
                        <div className="truncate text-xs text-slate-500">{t.detail}</div>
                      </div>
                      <div className="shrink-0">{t.action}</div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Durum (1A): boşken yer kaplayan ayrı kartlar yerine tek kart; dolu satırın altında okullar listelenir */}
            <section className="self-start rounded-3xl bg-surface p-5 ring-1 ring-slate-200/70 dark:ring-white/10">
              <h2 className="text-lg font-extrabold text-ink">Durum</h2>
              <ul className="mt-1 divide-y divide-slate-100 dark:divide-white/10">
                <StatusRow label="Denemesi bitecek okul" value={ending.length ? <Badge tone="amber">{ending.length} okul · 7 gün içinde</Badge> : <span className="text-xs text-slate-500">7 gün içinde yok</span>}>
                  {ending.map((s) => {
                    const left = Math.max(1, Math.ceil((Date.parse(s.trialEndsAt!) - now) / DAY));
                    return (
                      <SubRow key={s.id} title={name(s)} sub={`${left} gün kaldı · ${formatDate(s.trialEndsAt!.slice(0, 10))} · ${s.screenCount} pano`}>
                        <LinkButton to="/platform">Paket</LinkButton>
                      </SubRow>
                    );
                  })}
                </StatusRow>
                <StatusRow label="Destek erişimi veren okul" value={supportOpen.length ? <Badge tone="blue">{supportOpen.length} okul</Badge> : <span className="text-xs text-slate-500">yok</span>}>
                  {supportOpen.map((s) => {
                    const hours = Math.max(1, Math.round((Date.parse(s.supportAccessUntil!) - now) / 3600_000));
                    return (
                      <SubRow key={s.id} title={name(s)} sub={hours < 48 ? `${hours} saat kaldı` : `${Math.round(hours / 24)} gün kaldı`}>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setSchoolId(s.id);
                            navigate('/');
                          }}
                        >
                          Okulu aç
                        </Button>
                      </SubRow>
                    );
                  })}
                </StatusRow>
                <StatusRow
                  label="E-posta gönderimi"
                  to="/platform/e-posta"
                  value={
                    mail.data ? (
                      <Badge tone={mailState(mail.data).tone} dot>
                        {mailState(mail.data).short}
                      </Badge>
                    ) : null
                  }
                />
                <StatusRow
                  label="MEB takvimi"
                  to="/tatil-takvimi#meb"
                  value={
                    calendars.data ? (
                      calendarReview ? (
                        <Badge tone="amber" dot>
                          {calendarReview} yıl kontrol bekliyor
                        </Badge>
                      ) : (
                        <Badge tone="green" dot>
                          Güncel
                        </Badge>
                      )
                    ) : null
                  }
                />
                <ServerRow />
                <BoardReleaseRow />
              </ul>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

interface ServerView {
  enabled: boolean;
  /** render: her gönderimde Render yükler; vps: gece 03.45'te oto-guncelle.sh kurar */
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

/**
 * Sunucu (VPS): otomatik güncellemenin durumu. Kurulum her gece 03.45'te kendiliğinden yapılır; yeni sürüm varsa
 * buradan hemen de kurulabilir (sunucudaki zamanlanmış görev en geç 1 dakikada başlar). Yalnızca VPS kurulumunda görünür.
 */
/** Gece güncellemesi (03.45) bu zamandan sonra yapılmış olmalıydı: son 03.45 (15 dk pay) */
function lastNightly(now = new Date()): number {
  const d = new Date(now);
  d.setHours(3, 45, 0, 0);
  if (now.getTime() < d.getTime() + 15 * 60_000) d.setDate(d.getDate() - 1);
  return d.getTime();
}

/** Yeni sürüm gece kendiliğinden kurulmadı (kapalı, başarısız ya da gece görevi çalışmadı): "Yapılacaklar"a düşer */
function serverMissed(v: ServerView | undefined): boolean {
  // Render her gönderimde kendisi yükler: yalnızca son yükleme başarısızsa yapılacak iş vardır
  if (v?.host === 'render') return v.state === 'failed';
  if (!v?.enabled || !v.available) return false;
  if (!v.auto || v.state === 'failed' || v.state === 'rolledback') return true;
  return Boolean(v.availableSince && Date.parse(v.availableSince) < lastNightly());
}

/** Sunucu durumu ve "Şimdi güncelle" (Durum satırı ve Yapılacaklar aynı sorguyu kullanır) */
function useServer() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: ['platform', 'server'],
    queryFn: () => api<ServerView>('/api/platform/server'),
    // Güncellenirken uygulama yeniden başlar: durum birkaç saniyede bir yenilenir (bağlantı kopsa da sürer)
    refetchInterval: (query) => (query.state.data?.requestedAt || query.state.data?.state === 'updating' ? 5000 : false),
    retry: true,
  });
  const update = useMutation({
    mutationFn: () => api<ServerView>('/api/platform/server/update', { method: 'POST' }),
    onSuccess: (v) => {
      qc.setQueryData(['platform', 'server'], v);
      toast.success(v.host === 'render' ? 'Güncelleme başladı' : 'Güncelleme 1 dakika içinde başlayacak');
    },
    onError: (e) => toast.error(errorText(e, 'Güncelleme başlatılamadı')),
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
  return { q, v, busy, update, ask };
}

/** Yapılacaklar satırındaki düğme: tıklanınca aynı yerde "Güncelleme devam ediyor" yazar */
function ServerTaskAction() {
  const { busy, update, ask } = useServer();
  if (busy)
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-brand-700">
        <span className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden /> Güncelleme devam ediyor
      </span>
    );
  return (
    <Button size="sm" loading={update.isPending} onClick={() => void ask()}>
      Güncelle
    </Button>
  );
}

function ServerRow() {
  const { v, busy, update, ask } = useServer();
  if (!v?.enabled) return null;
  const badge = busy ? (
    <Badge tone="blue" dot>
      Güncelleniyor
    </Badge>
  ) : v.available && v.host !== 'render' ? (
    <Badge tone="amber" dot>
      Yeni sürüm var
    </Badge>
  ) : v.state === 'rolledback' ? (
    <Badge tone="red" dot>
      Önceki sürüme dönüldü
    </Badge>
  ) : v.state === 'failed' ? (
    <Badge tone="red" dot>
      Güncellenemedi
    </Badge>
  ) : (
    <Badge tone="green" dot>
      Güncel
    </Badge>
  );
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
    <li>
      <div className="flex items-center justify-between gap-3 py-3 text-sm">
        <span className="font-semibold text-ink">Sunucu</span>
        <span className="inline-flex shrink-0 items-center gap-2">
          {badge}
          {(v.available || (v.host === 'render' && v.state === 'failed')) && !busy && (
            <Button size="sm" variant="secondary" loading={update.isPending} onClick={() => void ask()}>
              Güncelle
            </Button>
          )}
        </span>
      </div>
      <ul className="-mt-1 mb-2 space-y-0.5 border-l-2 border-slate-100 pl-3 text-xs text-slate-500 dark:border-white/10">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </li>
  );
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

/**
 * Tahta programı (1B): deneme kanalındaki sürüm, ayardaki gün kadar sorunsuz çalışınca kararlı kanaldaki tahtalara da
 * kendiliğinden gider. Bir tahtada kurulamazsa geçiş durur.
 */
function BoardReleaseRow() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['platform', 'board-release'], queryFn: () => api<BoardRelease>('/api/platform/board-release'), refetchInterval: 5 * 60_000 });
  const save = useMutation({
    mutationFn: (promoteDays: number) => api('/api/platform/board-release', { method: 'PUT', body: { promoteDays } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['platform', 'board-release'] }),
    onError: (e) => toast.error(errorText(e)),
  });
  const v = q.data;
  if (!v) return null;
  const at = v.betaSince ? Date.parse(v.betaSince) + v.promoteDays * DAY : null;
  const badge = !v.pending ? (
    <Badge tone="green" dot>
      Güncel · {v.stable ?? 'bilinmiyor'}
    </Badge>
  ) : v.promoted ? (
    <Badge tone="green" dot>
      Kararlıya geçti · {v.pending}
    </Badge>
  ) : v.failed ? (
    <Badge tone="red" dot>
      Geçiş durdu
    </Badge>
  ) : (
    <Badge tone="blue" dot>
      Denemede · {v.pending}
    </Badge>
  );
  const lines = [
    `Kararlı: ${v.stable ?? 'bilinmiyor'} · Deneme: ${v.beta ?? 'bilinmiyor'}`,
    ...(!v.pending
      ? ['Deneme kanalında yeni sürüm yok.']
      : v.promoted
        ? [`Kararlı kanaldaki tahtalar da ${v.pending} sürümünü alıyor.`]
        : v.failed
          ? [`${v.failed} tahtada kurulamadı. Kararlı kanaldaki tahtalar eski sürümde kalır.`]
          : !v.running
            ? ['Henüz hiçbir tahtada çalışmıyor. En az bir tahtada denenince geçiş sayılır.']
            : [`${v.running} tahtada sorunsuz çalışıyor.${at ? ` Kararlıya geçiş: ${formatDate(new Date(at).toISOString().slice(0, 10))}` : ''}`]),
  ];
  return (
    <li>
      <div className="flex items-center justify-between gap-3 py-3 text-sm">
        <span className="font-semibold text-ink">Tahta programı</span>
        <span className="inline-flex shrink-0 items-center gap-2">{badge}</span>
      </div>
      <ul className="-mt-1 mb-2 space-y-0.5 border-l-2 border-slate-100 pl-3 text-xs text-slate-500 dark:border-white/10">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
        <li className="flex items-center gap-2 pt-1">
          <span>Kararlıya geçiş süresi</span>
          <Select className="h-9 w-28" aria-label="Kararlıya geçiş süresi" value={v.promoteDays} disabled={save.isPending} onChange={(e) => save.mutate(Number(e.target.value))}>
            {[1, 2, 3, 5, 7].map((n) => (
              <option key={n} value={n}>
                {n} gün
              </option>
            ))}
          </Select>
        </li>
      </ul>
    </li>
  );
}

function StatusRow({ label, value, to, children }: { label: string; value: ReactNode; to?: string; children?: ReactNode }) {
  const head = (
    <div className="flex items-center justify-between gap-3 py-3 text-sm">
      <span className="font-semibold text-ink">{label}</span>
      <span className="inline-flex shrink-0 items-center gap-1">
        {value}
        {to && <ChevronRight className="size-4 text-slate-400" />}
      </span>
    </div>
  );
  return (
    <li>
      {to ? (
        <Link to={to} className="-mx-2 block rounded-xl px-2 hover:bg-slate-50 dark:hover:bg-white/5">
          {head}
        </Link>
      ) : (
        head
      )}
      {children && <ul className="-mt-1 mb-2 space-y-1.5 border-l-2 border-slate-100 pl-3 dark:border-white/10">{children}</ul>}
    </li>
  );
}

function SubRow({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3">
      <div className="min-w-0 flex-1 text-sm">
        <div className="truncate font-bold text-ink">{title}</div>
        <div className="text-xs text-slate-500">{sub}</div>
      </div>
      {children}
    </li>
  );
}

function Kpi({ tone, label, value, sub, to }: { tone: string; label: string; value: string; sub: string; to?: string }) {
  const body = (
    <>
      <div className="flex items-center gap-1 text-sm font-bold opacity-80">
        {label}
        {to && <ChevronRight className="size-4" />}
      </div>
      <div className="mt-1 text-4xl font-extrabold tracking-tight">{value}</div>
      <div className="mt-1 text-xs font-semibold opacity-75">{sub}</div>
    </>
  );
  const cls = clsx('block rounded-3xl p-5', tone);
  if (to?.startsWith('#'))
    return (
      <button type="button" onClick={() => document.getElementById(to.slice(1))?.scrollIntoView({ behavior: 'smooth' })} className={clsx(cls, 'text-left transition hover:opacity-90')}>
        {body}
      </button>
    );
  return to ? (
    <Link to={to} className={clsx(cls, 'transition hover:opacity-90')}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function LinkButton({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="inline-flex min-h-8 items-center rounded-full px-3 text-sm font-bold text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50 dark:text-slate-200 dark:ring-white/20 dark:hover:bg-white/5">
      {children}
    </Link>
  );
}
