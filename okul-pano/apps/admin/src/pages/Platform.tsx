import { Stepper } from '../components/numberControls.tsx';
import { HoldButton } from '../components/confirm.tsx';
import { schoolFullName } from '@okulpano/shared';
import { createSchoolSchema, PLANS, trialStatus, type Plan, errorText } from '@okulpano/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Building2, CalendarPlus, Check, ChevronRight, Dots, Download, Inbox, Lock, Plus, Power, Search, Trash2, X } from '../components/icons.tsx';
import { Popover } from '../components/pickers.tsx';
import clsx from 'clsx';
import { createPortal } from 'react-dom';
import { OwnerTransferDialog, type TransferResult } from '../components/OwnerTransferDialog.tsx';
import { InviteDialog, type InviteResult } from './users/Credentials.tsx';
import { AccountFinderDialog } from './platform/AccountFinder.tsx';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useToast } from '../components/Toast.tsx';
import { Alert, Badge, Button, Card, EmptyState, Field, IconButton, Input, Modal, PageHeader, Select, Spinner, Table, Td, Toggle } from '../components/ui.tsx';
import { closeSubscription, confirm } from '../components/confirm.tsx';
import { downloadJson } from '../lib/download.ts';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import type { School } from '../lib/data.ts';
import { useForm } from '../lib/form.ts';
import { formatDate, formatDateTime, slugify } from '../lib/format.ts';

type Row = School & {
  screenCount: number;
  contactPhone: string | null;
  createdAt: string;
  /** Platform yöneticisi bu okulun üyesi (kendi okulu) */
  member: boolean;
  /** Aynı kurum kodu başka bir okulda da kayıtlı */
  codeShared?: boolean;
  /** Onay bekleyen deneme kötüye kullanımı işaretleri */
  trialFlags?: TrialFlag[];
  /** Okul verileri panelde açılabilir: üyelik ya da süreli destek erişimi (KVKK) */
  canOpen: boolean;
  /** Okulun müdürü (ad ve e-posta; üye listesi platforma açık değil) */
  owner: { fullName: string; email: string } | null;
};

type TrialFlag = 'code' | 'phone' | 'device';
const TRIAL_FLAG_TEXT: Record<TrialFlag, string> = {
  code: 'Kurum kodu daha önce deneme kullanmış',
  phone: 'Telefon numarası daha önce deneme kullanmış',
  device: 'TV daha önce başka bir okulun denemesinde kullanılmış',
};

interface Signup {
  id: string;
  flags?: TrialFlag[];
  institutionCode: string | null;
  /** Kurum kodu açık bir okulda zaten kayıtlı */
  codeTaken?: boolean;
  schoolName: string;
  schoolType: string;
  city: string;
  district: string | null;
  ownerName: string;
  email: string;
  phone: string;
  marketingConsent: boolean;
  createdAt: string;
  expired: boolean;
}

type Form = { name: string; slug: string; plan: Plan; maxScreens: number; ownerEmail: string; ownerName: string; ownerPassword: string };
const empty: Form = { name: '', slug: '', plan: 'trial', maxScreens: 3, ownerEmail: '', ownerName: '', ownerPassword: '' };

/** SaaS sahibi için: okul (müşteri) oluşturma, paket ve ekran limiti yönetimi. Ödeme entegrasyonu bir sonraki aşamada. */
export function Platform() {
  const { reloadMe } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ['platform', 'schools'], queryFn: () => api<Row[]>('/api/platform/schools') });
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [confirmSlug, setConfirmSlug] = useState('');
  const [ownerOf, setOwnerOf] = useState<Row | null>(null);
  const [invited, setInvited] = useState<InviteResult | null>(null);
  const [finding, setFinding] = useState(false);
  const form = useForm<Form>(empty);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<StatusKey | 'all'>('all');
  const [detailId, setDetailId] = useState<string | null>(null);
  const detail = list.data?.find((x) => x.id === detailId) ?? null;
  const shown = (list.data ?? []).filter((x) => {
    if (filter !== 'all' && statusOf(x).key !== filter) return false;
    const q = query.trim().toLocaleLowerCase('tr');
    if (!q) return true;
    return [schoolFullName(x.name, x.settings?.schoolType), x.institutionCode ?? '', x.slug].some((t) => t.toLocaleLowerCase('tr').includes(q));
  });
  const askDelete = (s: Row) => {
    setConfirmSlug('');
    setDeleting(s);
  };
  // Abonelik: kapatmak onay ister (yanlışlıkla tıklanmasın); veriler silinmez
  const setActive = async (s: Row, x: boolean) => {
    if (!x && !(await confirm(closeSubscription(schoolFullName(s.name, s.settings?.schoolType))))) return;
    patch.mutate({ id: s.id, body: { isActive: x } });
  };
  const v = form.values;

  const create = useMutation({ mutationFn: (body: unknown) => api('/api/platform/schools', { method: 'POST', body }) });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Partial<Pick<School, 'plan' | 'maxScreens' | 'isActive'>> & { extendTrialDays?: number; approveTrial?: true } }) =>
      api(`/api/platform/schools/${id}`, { method: 'PATCH', body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['platform', 'schools'] }),
    onError: (e) => toast.error(e.message),
  });

  // Web'den gelen, e-postası doğrulanmamış başvurular (SMTP yoksa e-posta gitmez: buradan elle onaylanır)
  const signups = useQuery({ queryKey: ['platform', 'signups'], queryFn: () => api<Signup[]>('/api/platform/signups') });
  const approve = useMutation({
    mutationFn: (x: Signup) => api(`/api/platform/signups/${x.id}/approve`, { method: 'POST' }),
    onSuccess: async (_r, x) => {
      toast.success(`${x.schoolName} açıldı; ${x.email} kayıtta belirlediği şifreyle girebilir`);
      await Promise.all([qc.invalidateQueries({ queryKey: ['platform'] }), reloadMe()]);
    },
    onError: (e) => toast.error(e.message),
  });
  const reject = useMutation({
    mutationFn: (x: Signup) => api(`/api/platform/signups/${x.id}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['platform', 'signups'] }),
    onError: (e) => toast.error(e.message),
  });

  // KVKK: abonelik bitince okul bütün verileriyle silinir (önce dışa aktarılıp okula teslim edilebilir)
  const remove = useMutation({
    mutationFn: (s: Row) => api<{ removedUsers: number }>(`/api/platform/schools/${s.id}`, { method: 'DELETE', body: { confirmSlug } }),
    onSuccess: async (r, s) => {
      toast.success(`${schoolFullName(s.name, s.settings?.schoolType)} ve bütün verileri silindi${r.removedUsers ? ` · ${r.removedUsers} kullanıcı hesabı da kaldırıldı` : ''}`);
      setDeleting(null);
      await qc.invalidateQueries({ queryKey: ['platform', 'schools'] });
      await reloadMe();
    },
    onError: (e) => toast.error(e.message),
  });
  const exportSchool = async (s: Row) => {
    try {
      downloadJson(await api(`/api/schools/${s.id}/export`), `okul-pano-${s.slug}-${new Date().toISOString().slice(0, 10)}.json`);
    } catch (err) {
      toast.error(errorText(err, 'Dışa aktarılamadı'));
    }
  };

  const submit = async () => {
    const payload = form.validate(createSchoolSchema, { ...v, ownerPassword: v.ownerPassword || undefined });
    if (!payload) return;
    try {
      await create.mutateAsync(payload);
      toast.success(`${v.name} oluşturuldu`);
      await qc.invalidateQueries({ queryKey: ['platform', 'schools'] });
      await reloadMe();
      setOpen(false);
    } catch (err) {
      form.fail(err);
    }
  };

  return (
    <>
      <PageHeader
        title="Abonelikler"
        description="Platformdaki tüm okulların kayıt ve abonelik bilgileri. Okulların içeriğini (öğretmen, öğrenci, nöbet…) yalnızca kendi okulunuzda ya da okul yöneticisinin süreli destek erişimi verdiği okullarda açabilirsiniz (KVKK)."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" icon={<Search className="size-4" />} onClick={() => setFinding(true)}>
              Hesap bul
            </Button>
            <Button
              icon={<Plus className="size-4" />}
              onClick={() => {
                form.reset(empty);
                setOpen(true);
              }}
            >
              Yeni okul
            </Button>
          </div>
        }
      />
      {(signups.data?.length ?? 0) > 0 && (
        <Card className="mb-6">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-3.5">
            <Inbox className="size-4 text-brand-600" />
            <h2 className="text-sm font-semibold text-ink">E-postası doğrulanmamış kayıtlar ({signups.data!.length})</h2>
            <span className="text-xs text-slate-500">E-posta ulaşmadıysa buradan onaylayın; 30 gün sonra kendiliğinden silinir.</span>
          </div>
          <Table head={['Okul', 'Yetkili', 'İletişim', 'Tarih', '']}>
            {signups.data!.map((x) => (
              <tr key={x.id}>
                <Td>
                  <div className="font-semibold">{x.schoolName}</div>
                  <div className="text-xs text-slate-500">
                    {x.institutionCode && `Kurum kodu ${x.institutionCode} · `}
                    {x.schoolType} · {[x.district, x.city].filter(Boolean).join(', ')}
                  </div>
                  {(x.codeTaken || !!x.flags?.length) && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {x.codeTaken && !x.flags?.includes('code') && <Badge tone="amber">Bu kurum kodu başka bir okulda kayıtlı</Badge>}
                      {x.flags?.map((f) => (
                        <Badge key={f} tone="amber">
                          {TRIAL_FLAG_TEXT[f]}
                        </Badge>
                      ))}
                    </div>
                  )}
                </Td>
                <Td>{x.ownerName}</Td>
                <Td>
                  <div>{x.email}</div>
                  <div className="text-xs text-slate-500">
                    {x.phone}
                    {x.marketingConsent && ' · ileti izni var'}
                  </div>
                </Td>
                <Td className="whitespace-nowrap text-slate-500">
                  {formatDate(x.createdAt.slice(0, 10))}
                  {x.expired && <div className="text-xs">bağlantı süresi doldu</div>}
                </Td>
                <Td className="w-px">
                  <div className="flex justify-end gap-1">
                    <Button size="sm" icon={<Check className="size-4" />} loading={approve.isPending && approve.variables?.id === x.id} onClick={() => approve.mutate(x)}>
                      Onayla
                    </Button>
                    <IconButton label="Başvuruyu sil" tone="delete" onClick={() => reject.mutate(x)}>
                      <Trash2 className="size-4" />
                    </IconButton>
                  </div>
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
      {list.isLoading ? (
        <Card>
          <Spinner />
        </Card>
      ) : !list.data?.length ? (
        <Card>
          <EmptyState icon={<Building2 className="size-6" />} title="Henüz okul yok" />
        </Card>
      ) : (
        <>
          {/* Arama ve süzgeç (tasarım B): okul adı, kurum kodu ya da kısa ad; duruma göre */}
          <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
            <label className="relative block lg:w-80">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-slate-400" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Okul adı ya da kurum kodu" aria-label="Okul ara" className="pl-10" />
            </label>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Duruma göre süz">
              {FILTERS.map((f) => {
                const n = f.key === 'all' ? list.data!.length : list.data!.filter((x) => statusOf(x).key === f.key).length;
                if (f.key !== 'all' && !n) return null;
                return (
                  <button
                    key={f.key}
                    type="button"
                    aria-pressed={filter === f.key}
                    onClick={() => setFilter(f.key)}
                    className={clsx(
                      'h-9 rounded-full px-3.5 text-sm font-semibold ring-1 transition',
                      filter === f.key ? 'bg-ink text-white ring-ink dark:bg-white dark:text-slate-900 dark:ring-white' : 'bg-surface text-slate-600 ring-slate-200 hover:text-ink',
                    )}
                  >
                    {f.label} <span className="opacity-70">{n}</span>
                  </button>
                );
              })}
            </div>
          </div>
          {!shown.length ? (
            <Card>
              <EmptyState icon={<Search className="size-6" />} title="Bu aramaya uyan okul yok" description="Aramayı ya da süzgeci değiştirin." />
            </Card>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
              {shown.map((s) => (
                <SchoolCard
                  key={s.id}
                  s={s}
                  onOpen={() => setDetailId(s.id)}
                  menu={<SchoolMenu s={s} onOwner={() => setOwnerOf(s)} onExtend={() => patch.mutate({ id: s.id, body: { extendTrialDays: 30 } })} onActive={(x) => void setActive(s, x)} onExport={() => void exportSchool(s)} onDelete={() => askDelete(s)} />}
                />
              ))}
            </div>
          )}
        </>
      )}
      {detail && (
        <SchoolPanel
          s={detail}
          onClose={() => setDetailId(null)}
          onPatch={(body) => patch.mutate({ id: detail.id, body })}
          approving={patch.isPending && patch.variables?.id === detail.id}
          onActive={(x) => void setActive(detail, x)}
          onOwner={() => setOwnerOf(detail)}
          onExport={() => void exportSchool(detail)}
          onDelete={() => askDelete(detail)}
        />
      )}
      <OwnerTransferDialog
        open={ownerOf !== null}
        onClose={() => setOwnerOf(null)}
        schoolName={ownerOf ? schoolFullName(ownerOf.name, ownerOf.settings?.schoolType) : ''}
        currentOwner={ownerOf?.owner ?? null}
        ownerIsMe={false}
        onSubmit={async (body) => {
          const r = await api<TransferResult>(`/api/platform/schools/${ownerOf!.id}/owner`, { method: 'PUT', body });
          setOwnerOf(null);
          toast.success(`${ownerOf!.name} okulunun müdürü artık ${r.newOwner.fullName}`);
          if (r.invite) setInvited({ email: r.newOwner.email, fullName: r.newOwner.fullName, ...r.invite });
          await Promise.all([qc.invalidateQueries({ queryKey: ['platform'] }), reloadMe()]);
          return r;
        }}
      />
      <InviteDialog value={invited} onClose={() => setInvited(null)} />
      <AccountFinderDialog open={finding} onClose={() => setFinding(false)} onChanged={() => void qc.invalidateQueries({ queryKey: ['platform'] })} />

      <Modal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={`${deleting?.name ?? ''} silinsin mi?`}
        description="Okul, bütün kayıtları (öğretmenler, öğrenciler, duyurular, görseller, etkinlik geçmişi) ve başka okulda üyeliği olmayan kullanıcı hesapları kalıcı olarak silinir. Geri alınamaz."
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleting(null)}>
              Vazgeç
            </Button>
            {/* En ağır işlem (KURALLAR 3.5): kısa adı yazmak ve basılı tutmak */}
            <HoldButton
              label={remove.isPending ? 'Siliniyor…' : 'Kalıcı silmek için basılı tutun'}
              tone="danger"
              disabled={remove.isPending || confirmSlug !== deleting?.slug}
              onDone={() => deleting && remove.mutate(deleting)}
            />
          </>
        }
      >
        <div className="space-y-4">
          <Alert tone="amber">Silmeden önce verileri dışa aktarıp (indirme düğmesi) okula teslim etmeniz önerilir.</Alert>
          <Field label={`Onaylamak için okulun kısa adını yazın: ${deleting?.slug ?? ''}`}>
            {(id) => <Input id={id} value={confirmSlug} onChange={(e) => setConfirmSlug(e.target.value)} className="font-mono" autoComplete="off" />}
          </Field>
        </div>
      </Modal>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Yeni okul"
        description="Okul ve okul müdürü hesabı birlikte oluşturulur."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Vazgeç
            </Button>
            <Button loading={create.isPending} onClick={() => void submit()}>
              Oluştur
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {form.errors._form && <Alert tone="red">{form.errors._form}</Alert>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Okul adı" error={form.errors.name}>
              {(id) => (
                <Input
                  id={id}
                  value={v.name}
                  onChange={(e) => {
                    const name = e.target.value;
                    form.set('name', name);
                    if (!v.slug || v.slug === slugify(v.name)) form.set('slug', slugify(name));
                  }}
                />
              )}
            </Field>
            <Field label="Kısa ad" error={form.errors.slug}>
              {(id) => <Input id={id} value={v.slug} onChange={(e) => form.set('slug', e.target.value)} className="font-mono" />}
            </Field>
            <Field label="Paket">
              {(id) => (
                <Select id={id} value={v.plan} onChange={(e) => form.set('plan', e.target.value as Plan)}>
                  {Object.entries(PLANS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Ekran limiti" error={form.errors.maxScreens}>
              {(id) => <Stepper id={id} min={1} max={500} value={v.maxScreens} onChange={(n) => form.set('maxScreens', Number(n))} />}
            </Field>
          </div>
          <div className="border-t border-slate-100 pt-4">
            <div className="mb-3 text-sm font-semibold">Okul müdürü</div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Ad soyad" error={form.errors.ownerName}>
                {(id) => <Input id={id} value={v.ownerName} onChange={(e) => form.set('ownerName', e.target.value)} />}
              </Field>
              <Field label="E-posta" error={form.errors.ownerEmail}>
                {(id) => <Input id={id} type="email" value={v.ownerEmail} onChange={(e) => form.set('ownerEmail', e.target.value)} />}
              </Field>
              <Field label="Şifre" error={form.errors.ownerPassword} help="E-posta zaten kayıtlıysa boş bırakın" className="sm:col-span-2">
                {(id) => <Input id={id} value={v.ownerPassword} onChange={(e) => form.set('ownerPassword', e.target.value)} className="font-mono" />}
              </Field>
            </div>
          </div>
        </div>
      </Modal>
    </>
  );
}

/** Okul satırında ekran sınırı: değişince (bırakınca ya da yazma bitince) kaydedilir */
function ScreenLimit({ value, onSave }: { value: number; onSave: (n: number) => void }) {
  const [v, setV] = useState<number | ''>(value);
  useEffect(() => setV(value), [value]);
  return <Stepper min={1} max={500} value={v} aria-label="Ekran limiti" onChange={setV} onCommit={(n) => n !== '' && n !== value && onSave(n)} />;
}

/* ---------- Okul kartları (tasarım B) ---------- */

type StatusKey = 'active' | 'trial' | 'wait' | 'off';
const FILTERS: { key: StatusKey | 'all'; label: string }[] = [
  { key: 'all', label: 'Tümü' },
  { key: 'active', label: 'Aktif' },
  { key: 'trial', label: 'Denemede' },
  { key: 'wait', label: 'Onay bekleyen' },
  { key: 'off', label: 'Kapalı' },
];

/** Okulun durumu: onay bekleyen deneme, kapalı abonelik, deneme (kalan gün) ya da aktif */
function statusOf(s: Row): { key: StatusKey; label: string; tone: 'green' | 'amber' | 'red' | 'slate' } {
  if (s.trialFlags?.length) return { key: 'wait', label: 'Onay bekliyor', tone: 'red' };
  if (!s.isActive) return { key: 'off', label: 'Kapalı', tone: 'slate' };
  const t = trialStatus(s);
  if (t) return { key: 'trial', label: t.expired ? 'Deneme doldu' : `Deneme · ${t.daysLeft} gün`, tone: t.expired ? 'red' : 'amber' };
  if (s.plan === 'trial') return { key: 'trial', label: 'Deneme', tone: 'amber' };
  return { key: 'active', label: 'Aktif', tone: 'green' };
}

/** Okul verisine erişim: kendi okulu, süreli destek erişimi ya da kapalı (KVKK) */
function Access({ s }: { s: Row }) {
  if (s.member) return <Badge tone="blue">Kendi okulunuz</Badge>;
  if (s.canOpen) return <Badge tone="green">Destek erişimi{s.supportAccessUntil ? ` · ${formatDateTime(s.supportAccessUntil)}` : ''}</Badge>;
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400" title="Okul yöneticisi destek erişimi verirse açılır">
      <Lock className="size-3" /> Veriler kapalı
    </span>
  );
}

const placeOf = (s: Row) => [s.city, s.institutionCode && `Kurum kodu ${s.institutionCode}`].filter(Boolean).join(' · ');

function SchoolCard({ s, onOpen, menu }: { s: Row; onOpen: () => void; menu: ReactNode }) {
  const st = statusOf(s);
  const full = s.screenCount >= s.maxScreens;
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-start gap-2">
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
          <div className="leading-snug font-bold text-ink hover:underline">{schoolFullName(s.name, s.settings?.schoolType)}</div>
          {placeOf(s) && <div className="mt-0.5 text-xs text-slate-500">{placeOf(s)}</div>}
        </button>
        {menu}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={st.tone} dot>
          {st.label}
        </Badge>
        <Access s={s} />
        {s.codeShared && <Badge tone="amber">Kurum kodu başka okulda da var</Badge>}
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Box label="Paket" value={PLANS[s.plan]} />
        <Box label="Ekran" value={`${s.screenCount} / ${s.maxScreens}`} warn={full} />
        <Box label="Müdür" value={s.owner?.fullName ?? 'Atanmamış'} warn={!s.owner} />
      </div>
      <div className="mt-auto flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-white/10">
        <span>Kayıt: {formatDate(s.createdAt.slice(0, 10))}</span>
        <button type="button" onClick={onOpen} className="inline-flex items-center gap-0.5 font-semibold text-brand-700 hover:underline dark:text-brand-300">
          Ayrıntı <ChevronRight className="size-3.5" />
        </button>
      </div>
    </Card>
  );
}

function Box({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="min-w-0 rounded-2xl bg-slate-100/70 px-2.5 py-2 dark:bg-white/5">
      <div className="text-[11px] font-semibold text-slate-500">{label}</div>
      <div className={clsx('truncate text-sm font-bold', warn ? 'text-amber-700 dark:text-amber-300' : 'text-ink')} title={value}>
        {value}
      </div>
    </div>
  );
}

function SchoolMenu({ s, onOwner, onExtend, onActive, onExport, onDelete }: { s: Row; onOwner: () => void; onExtend: () => void; onActive: (x: boolean) => void; onExport: () => void; onDelete: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const item = (label: string, icon: ReactNode, onClick: () => void, danger = false) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        setOpen(false);
        onClick();
      }}
      className={clsx(
        'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-semibold',
        danger ? 'text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-500/10' : 'text-ink hover:bg-slate-100 dark:hover:bg-white/10',
      )}
    >
      {icon}
      {label}
    </button>
  );
  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-label={`${schoolFullName(s.name, s.settings?.schoolType)}: diğer işlemler`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-slate-500 ring-1 ring-slate-200 transition hover:bg-slate-100 hover:text-ink dark:hover:bg-white/10"
      >
        <Dots className="size-4" />
      </button>
      <Popover anchor={ref.current} open={open} onClose={() => setOpen(false)} width={240}>
        <div role="menu" className="grid gap-0.5">
          {item('Müdürü değiştir', <ArrowLeftRight className="size-4" />, onOwner)}
          {s.plan === 'trial' && item('Denemeyi 30 gün uzat', <CalendarPlus className="size-4" />, onExtend)}
          {item(s.isActive ? 'Aboneliği kapat' : 'Aboneliği aç', <Power className="size-4" />, () => onActive(!s.isActive))}
          {s.canOpen && item('Verileri dışa aktar', <Download className="size-4" />, onExport)}
          <div className="my-1 border-t border-slate-100 dark:border-white/10" />
          {item('Okulu sil', <Trash2 className="size-4" />, onDelete, true)}
        </div>
      </Popover>
    </>
  );
}

/** Okulun ayrıntısı (sağdan açılan panel; telefonda tam ekran): abonelik, okul, müdür, dışa aktarma ve silme */
function SchoolPanel({
  s,
  onClose,
  onPatch,
  approving,
  onActive,
  onOwner,
  onExport,
  onDelete,
}: {
  s: Row;
  onClose: () => void;
  onPatch: (body: { plan?: Plan; maxScreens?: number; extendTrialDays?: number; approveTrial?: true }) => void;
  approving: boolean;
  onActive: (x: boolean) => void;
  onOwner: () => void;
  onExport: () => void;
  onDelete: () => void;
}) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose]);
  const st = statusOf(s);
  const t = trialStatus(s);
  const name = schoolFullName(s.name, s.settings?.schoolType);
  const row = (label: string, value: ReactNode) => (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="text-slate-500">{label}</span>
      <span className="min-w-0 text-right font-medium break-words text-ink">{value}</span>
    </div>
  );
  const section = (title: string, children: ReactNode) => (
    <section className="space-y-2.5 rounded-2xl bg-surface p-3.5 ring-1 ring-slate-200 dark:ring-white/10">
      <h3 className="text-xs font-bold text-slate-500">{title}</h3>
      {children}
    </section>
  );
  return createPortal(
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-black/40 dark:bg-black/65" onClick={onClose} />
      <aside role="dialog" aria-modal="true" aria-label={name} className="animate-toast relative flex h-full w-full flex-col bg-elevated shadow-2xl sm:max-w-md dark:ring-1 dark:ring-white/12">
        <div className="flex items-start gap-3 border-b border-slate-100 px-5 py-4 dark:border-white/10">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg leading-snug font-extrabold tracking-tight text-ink">{name}</h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <Badge tone={st.tone} dot>
                {st.label}
              </Badge>
              <Access s={s} />
            </div>
          </div>
          <IconButton label="Kapat" onClick={onClose} className="-mr-2">
            <X className="size-5" />
          </IconButton>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {!!s.trialFlags?.length && (
            <div className="rounded-2xl bg-tile-sun p-3.5 text-sm text-tile-sun-ink">
              <div className="font-semibold">Deneme onay bekliyor</div>
              <ul className="mt-1 list-disc pl-4 text-xs">
                {s.trialFlags.map((f) => (
                  <li key={f}>{TRIAL_FLAG_TEXT[f]}</li>
                ))}
              </ul>
              <Button size="sm" className="mt-2.5" icon={<Check className="size-4" />} loading={approving} onClick={() => onPatch({ approveTrial: true })}>
                Onayla
              </Button>
            </div>
          )}
          {section(
            'Abonelik',
            <>
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="text-slate-500">Paket</span>
                <Select value={s.plan} onChange={(e) => onPatch({ plan: e.target.value as Plan })} className="h-9 w-40" aria-label="Paket">
                  {Object.entries(PLANS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="text-slate-500">
                  Ekran <span className="text-xs">({s.screenCount} kullanılıyor)</span>
                </span>
                <ScreenLimit value={s.maxScreens} onSave={(n) => onPatch({ maxScreens: n })} />
              </div>
              {t &&
                row(
                  'Deneme bitişi',
                  <span className="inline-flex items-center gap-2">
                    {formatDate(t.endsAt.slice(0, 10))}
                    <Button size="sm" variant="ghost" onClick={() => onPatch({ extendTrialDays: 30 })}>
                      +30 gün
                    </Button>
                  </span>,
                )}
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="text-slate-500">Abonelik açık</span>
                <Toggle checked={s.isActive} onChange={(x) => onActive(x)} />
              </div>
            </>,
          )}
          {section(
            'Okul',
            <>
              {s.institutionCode && row('Kurum kodu', s.institutionCode)}
              {row('Kısa ad', <span className="font-mono text-xs">{s.slug}</span>)}
              {s.city && row('İl', s.city)}
              {s.contactPhone && row('Telefon', s.contactPhone)}
              {row('Kayıt', formatDate(s.createdAt.slice(0, 10)))}
              {s.codeShared && <Badge tone="amber">Aynı kurum kodu başka bir okulda da var</Badge>}
            </>,
          )}
          {section(
            'Müdür',
            <>
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className={clsx('font-medium', s.owner ? 'text-ink' : 'text-amber-700 dark:text-amber-300')}>{s.owner?.fullName ?? 'Atanmamış'}</span>
                <button type="button" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300" onClick={onOwner}>
                  <ArrowLeftRight className="size-3.5" /> Değiştir
                </button>
              </div>
              {s.owner && <div className="text-xs break-all text-slate-500">{s.owner.email}</div>}
            </>,
          )}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-5 py-3.5 dark:border-white/10">
          {s.canOpen ? (
            <Button variant="secondary" size="sm" icon={<Download className="size-4" />} onClick={onExport}>
              Dışa aktar
            </Button>
          ) : (
            <span />
          )}
          <Button variant="delete" size="sm" icon={<Trash2 className="size-4" />} onClick={onDelete}>
            Okulu sil
          </Button>
        </div>
      </aside>
    </div>,
    document.body,
  );
}
