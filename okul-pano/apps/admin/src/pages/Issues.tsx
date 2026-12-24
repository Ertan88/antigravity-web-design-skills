import { AssignmentsLink } from '../components/SettingsLink.tsx';
import { ISSUE_CATEGORIES, ISSUE_CATEGORY_KEYS, ISSUE_STATUSES, type IssueCategory, type IssueMessage, type IssueStatus, type SchoolIssue, errorText } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Bolt,
  Camera,
  CheckCircle2,
  Desk,
  Dots,
  Droplet,
  Filter,
  Inbox,
  Send,
  ShieldCheck,
  Spray,
  Temperature,
  Tool,
  Wifi,
  X,
  type AppIcon,
} from '../components/icons.tsx';
import { shrinkImage } from '../components/ImageUpload.tsx';
import { useToast } from '../components/Toast.tsx';
import { Alert, Badge, Button, Field, Input, Modal, PageHeader, Select, Spinner, Textarea, UploadBar } from '../components/ui.tsx';
import { api, type UploadProgress } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useSchoolPath } from '../lib/data.ts';

/*
 * Okul Sorunları: öğretmenler idareye arıza, temizlik, ısınma… bildirir. İdare (müdür ve yöneticiler) pano
 * görünümünde Yeni / İşlemde / Çözüldü sütunlarında izler; kart sürüklenerek ya da açılıp durumu değiştirilir.
 * Her adımda bildirimi gönderene haber gider. Diğer kullanıcılar yalnızca kendi bildirimlerini görür.
 */

export const CATEGORY_STYLE: Record<IssueCategory, { icon: AppIcon; cls: string }> = {
  repair: { icon: Tool, cls: 'bg-orange-100 text-orange-800 dark:bg-tile-peach dark:text-tile-peach-ink' },
  cleaning: { icon: Spray, cls: 'bg-green-100 text-green-800 dark:bg-tile-mint dark:text-tile-mint-ink' },
  heating: { icon: Temperature, cls: 'bg-rose-100 text-rose-800 dark:bg-tile-rose dark:text-tile-rose-ink' },
  electric: { icon: Bolt, cls: 'bg-amber-100 text-amber-800 dark:bg-tile-sun dark:text-tile-sun-ink' },
  it: { icon: Wifi, cls: 'bg-sky-100 text-sky-800 dark:bg-tile-sky dark:text-tile-sky-ink' },
  security: { icon: ShieldCheck, cls: 'bg-violet-100 text-violet-800 dark:bg-night-violet dark:text-tile-lilac-ink' },
  water: { icon: Droplet, cls: 'bg-cyan-100 text-cyan-800 dark:bg-night-teal dark:text-cyan-800' },
  furniture: { icon: Desk, cls: 'bg-stone-200 text-stone-700 dark:bg-night-stone-raised dark:text-night-stone-ink' },
  other: { icon: Dots, cls: 'bg-slate-100 text-slate-700' },
};

/** Kart ve boş hâllerdeki renkli simge kutusu */
const CATEGORY_TILE: Record<IssueCategory, string> = {
  repair: 'bg-tile-peach text-tile-peach-ink',
  cleaning: 'bg-tile-mint text-tile-mint-ink',
  heating: 'bg-tile-rose text-tile-rose-ink',
  electric: 'bg-tile-sun text-tile-sun-ink',
  it: 'bg-tile-sky text-tile-sky-ink',
  security: 'bg-tile-lilac text-tile-lilac-ink',
  water: 'bg-tile-sky text-tile-sky-ink',
  furniture: 'bg-tile-peach text-tile-peach-ink',
  other: 'bg-slate-200 text-slate-700',
};

/** Sütunların simgesi, rengi ve boşken ne işe yaradığını anlatan yazı */
const COLUMN: Record<IssueStatus, { title: string; icon: AppIcon; tile: string; empty: string; hint: string }> = {
  new: { title: 'Yeni', icon: Inbox, tile: 'bg-tile-rose text-tile-rose-ink', empty: 'Yeni bildirim yok', hint: 'Öğretmenlerin bildirdiği sorunlar önce buraya düşer.' },
  in_progress: { title: 'İşlemde', icon: Tool, tile: 'bg-tile-sun text-tile-sun-ink', empty: 'İşlemde sorun yok', hint: 'Üstlendiğiniz sorunu buraya sürükleyin.' },
  resolved: { title: 'Çözüldü · son 7 gün', icon: CheckCircle2, tile: 'bg-tile-mint text-tile-mint-ink', empty: 'Bu hafta çözülen yok', hint: 'Çözülen sorunlar 7 gün burada kalır.' },
};

const Tile = ({ icon: I, cls, size = 'size-9' }: { icon: AppIcon; cls: string; size?: string }) => (
  <span className={clsx('grid shrink-0 place-items-center rounded-xl', size, cls)}>
    <I className={size === 'size-14' ? 'size-6' : 'size-[18px]'} />
  </span>
);

/** Kesik çizgili boş alan: simge, başlık ve ne olacağını anlatan cümle */
function EmptyBox({ icon, cls, title, text }: { icon: AppIcon; cls: string; title: string; text: string }) {
  return (
    <div className="flex min-h-56 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 px-6 py-10 text-center dark:border-white/15">
      <Tile icon={icon} cls={cls} size="size-14" />
      <h3 className="mt-4 text-base font-bold text-ink">{title}</h3>
      <p className="mt-1 max-w-64 text-sm text-slate-500">{text}</p>
    </div>
  );
}

const STATUS_TONE: Record<IssueStatus, 'red' | 'amber' | 'green'> = { new: 'red', in_progress: 'amber', resolved: 'green' };

export function CategoryPill({ category }: { category: IssueCategory }) {
  const s = CATEGORY_STYLE[category];
  return <span className={clsx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-bold', s.cls)}>{ISSUE_CATEGORIES[category]}</span>;
}

const ago = (iso: string) => {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86400_000);
  if (days < 1) return new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(d);
  if (days < 2) return 'dün';
  return new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short' }).format(d);
};

export function Thread({ messages }: { messages: IssueMessage[] }) {
  return (
    <div className="space-y-2">
      {messages.map((m) =>
        m.system ? (
          <div key={m.id} className="text-center text-xs text-slate-400">
            {m.body} · {ago(m.at)}
          </div>
        ) : (
          <div key={m.id} className={clsx('max-w-[85%] rounded-2xl px-3 py-2 text-sm', m.mine ? 'ml-auto rounded-br-md bg-brand-600 text-white' : 'rounded-bl-md bg-slate-100 text-ink')}>
            <div className="text-2xs font-bold opacity-70">
              {m.userName} · {ago(m.at)}
            </div>
            <div className="whitespace-pre-wrap">{m.body}</div>
          </div>
        ),
      )}
    </div>
  );
}

export function Issues() {
  const { school } = useAuth();
  const manager = school?.role === 'owner' || school?.role === 'admin';
  const path = useSchoolPath('issues');
  const [params, setParams] = useSearchParams();
  const [cat, setCat] = useState<IssueCategory | ''>('');
  // Genel Bakış'taki "Sorun bildir" düğmesi ?yeni=1 ile gelir; form doğrudan açılır
  const [creating, setCreating] = useState(() => params.get('yeni') === '1');
  const openId = params.get('id');
  const qc = useQueryClient();
  const list = useQuery({ queryKey: [school?.id, 'issues', manager], queryFn: () => api<SchoolIssue[]>(`${path}?scope=${manager ? 'all' : 'mine'}`), refetchInterval: 30_000 });
  const toast = useToast();
  const rows = (list.data ?? []).filter((r) => !cat || r.category === cat);
  const weekAgo = Date.now() - 7 * 86400_000;
  const cols: { status: IssueStatus; items: SchoolIssue[] }[] = [
    { status: 'new', items: rows.filter((r) => r.status === 'new').sort((a, b) => Number(b.urgent) - Number(a.urgent)) },
    { status: 'in_progress', items: rows.filter((r) => r.status === 'in_progress') },
    { status: 'resolved', items: rows.filter((r) => r.status === 'resolved' && Date.parse(r.resolvedAt ?? r.updatedAt) > weekAgo) },
  ];
  const move = async (id: string, status: IssueStatus) => {
    try {
      await api(`${path}/${id}`, { method: 'PATCH', body: { status } });
      await qc.invalidateQueries({ queryKey: [school?.id, 'issues'] });
    } catch (err) {
      toast.error(errorText(err, 'Değiştirilemedi'));
    }
  };

  return (
    <div>
      <PageHeader
        title="Okul Sorunları"
        description={
          manager
            ? 'Öğretmenlerin bildirdiği arıza, temizlik ve benzeri sorunlar'
            : 'Okuldaki bir sorunu (arıza, temizlik, ısınma…) idareye bildirin; durumunu buradan izleyin.'
        }
        actions={
          <div className="flex gap-2">
            {manager && (
              <AssignmentsLink label="Sorumlular" />
            )}
            <Button icon={<Send className="size-4" />} onClick={() => setCreating(true)}>
              Sorun bildir
            </Button>
          </div>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        <Filter className="size-4 text-slate-400" />
        {(['', ...ISSUE_CATEGORY_KEYS] as const).map((k) => (
          <button
            key={k || 'all'}
            type="button"
            onClick={() => setCat(k)}
            className={clsx('rounded-full px-3 py-1 text-xs font-bold ring-1', cat === k ? 'bg-brand-600 text-white ring-brand-600' : 'bg-surface text-slate-600 ring-slate-200 hover:bg-slate-50')}
          >
            {k ? ISSUE_CATEGORIES[k] : 'Tümü'}
          </button>
        ))}
      </div>
      {list.isLoading ? (
        <Spinner />
      ) : manager ? (
        <div className="grid gap-4 lg:grid-cols-3">
          {cols.map((c) => {
            const col = COLUMN[c.status];
            return (
              <section
                key={c.status}
                aria-label={col.title}
                className="rounded-3xl bg-slate-100 p-3.5 ring-1 ring-slate-200 lg:min-h-[60vh]"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  const id = e.dataTransfer.getData('text/plain');
                  if (id) void move(id, c.status);
                }}
              >
                <div className="mb-3 flex items-center gap-3 px-1">
                  <Tile icon={col.icon} cls={col.tile} />
                  <h2 className="flex-1 text-base font-bold text-ink">{col.title}</h2>
                  <span className="rounded-full bg-surface px-3 py-1 text-xs font-extrabold text-ink tabular-nums">{c.items.length}</span>
                </div>
                <div className="space-y-2.5">
                  {c.items.map((r) => (
                    <IssueCard key={r.id} issue={r} onOpen={() => setParams({ id: r.id })} />
                  ))}
                  {!c.items.length && <EmptyBox icon={col.icon} cls={col.tile} title={col.empty} text={cat ? `Seçili konuda (${ISSUE_CATEGORIES[cat]}) kayıt yok.` : col.hint} />}
                </div>
              </section>
            );
          })}
        </div>
      ) : rows.length ? (
        <div className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((r) => (
            <IssueCard key={r.id} issue={r} onOpen={() => setParams({ id: r.id })} showStatus />
          ))}
        </div>
      ) : (
        <EmptyBox icon={AlertTriangle} cls="bg-tile-lilac text-tile-lilac-ink" title={cat ? 'Bu konuda bildiriminiz yok' : 'Bildiriminiz yok'} text="Okulda bir sorun görürseniz “Sorun bildir” ile idareye iletin." />
      )}
      {creating && (
        <IssueForm
          onClose={() => {
            setCreating(false);
            if (params.has('yeni')) {
              const next = new URLSearchParams(params);
              next.delete('yeni');
              setParams(next, { replace: true });
            }
          }}
        />
      )}
      {openId && <IssueDetail id={openId} manager={manager} onClose={() => setParams({})} />}
    </div>
  );
}

function IssueCard({ issue: r, onOpen, showStatus }: { issue: SchoolIssue; onOpen: () => void; showStatus?: boolean }) {
  return (
    <button
      type="button"
      draggable
      onDragStart={(e) => e.dataTransfer.setData('text/plain', r.id)}
      onClick={onOpen}
      className={clsx('flex w-full flex-col justify-start rounded-2xl bg-surface p-4 text-left ring-1 ring-slate-200 transition hover:ring-slate-300', r.urgent && r.status !== 'resolved' && 'shadow-[inset_4px_0_0_#dc2626]')}
    >
      <div className="flex items-start gap-3">
        <Tile icon={CATEGORY_STYLE[r.category].icon} cls={CATEGORY_TILE[r.category]} size="size-10" />
        <div className="min-w-0 flex-1">
          <div className="text-base leading-snug font-bold break-words text-ink">{r.location}</div>
          <div className="text-xs-plus text-slate-500">{ISSUE_CATEGORIES[r.category]}</div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {r.urgent && r.status !== 'resolved' && <Badge tone="red">Acil</Badge>}
          {showStatus && <Badge tone={STATUS_TONE[r.status]}>{ISSUE_STATUSES[r.status]}</Badge>}
        </div>
      </div>
      <p className="mt-2.5 line-clamp-2 text-sm text-slate-600">{r.description}</p>
      <div className="mt-2.5 flex items-center gap-2 text-xs-plus text-slate-500">
        <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-tile-sky text-2xs font-extrabold text-tile-sky-ink">
          {(r.reporterName ?? '').trim().charAt(0).toLocaleUpperCase('tr-TR')}
        </span>
        <span className="min-w-0">
          {r.mine ? 'Siz' : r.reporterName} · {ago(r.createdAt)}
          {r.assigneeName ? ` · ${r.assigneeName} ilgileniyor` : ''}
        </span>
      </div>
      {r.lastMessage && <div className="mt-1.5 truncate rounded-lg bg-slate-50 px-2 py-1 text-xs text-slate-600 dark:bg-white/5">{r.lastMessage}</div>}
    </button>
  );
}

function IssueDetail({ id, manager, onClose }: { id: string; manager: boolean; onClose: () => void }) {
  const { school } = useAuth();
  const path = useSchoolPath('issues');
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: [school?.id, 'issues', 'detail', id], queryFn: () => api<SchoolIssue>(`${path}/${id}`) });
  const r0 = q.data;
  const mgrs = useQuery({
    queryKey: [school?.id, 'issues', 'managers', r0?.category],
    queryFn: () => api<{ id: string; fullName: string; helper: boolean }[]>(`${path}/managers?category=${r0!.category}`),
    enabled: manager && Boolean(r0),
  });
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = (data: SchoolIssue) => {
    qc.setQueryData([school?.id, 'issues', 'detail', id], data);
    void qc.invalidateQueries({ queryKey: [school?.id, 'issues'] });
  };
  const call = async (body: unknown, url = `${path}/${id}`, method: 'PATCH' | 'POST' = 'PATCH') => {
    setBusy(true);
    try {
      refresh(await api<SchoolIssue>(url, { method, body }));
      return true;
    } catch (err) {
      toast.error(errorText(err, 'İşlem yapılamadı'));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const r = q.data;
  return (
    <Modal open onClose={onClose} title={r ? `${ISSUE_CATEGORIES[r.category]} · ${r.location}` : 'Bildirim'} description={r ? `${r.mine ? 'Siz' : r.reporterName} · ${new Date(r.createdAt).toLocaleString('tr-TR')}` : undefined} size="lg">
      {!r ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {r.urgent && <Badge tone="red">Acil</Badge>}
            <CategoryPill category={r.category} />
            <Badge tone={STATUS_TONE[r.status]}>{ISSUE_STATUSES[r.status]}</Badge>
          </div>
          <p className="text-sm whitespace-pre-wrap text-ink">{r.description}</p>
          {r.photoUrl && <img src={r.photoUrl} alt="Sorunun fotoğrafı" className="max-h-72 rounded-2xl object-contain ring-1 ring-slate-200" />}
          {(manager || r.canUpdate) && (
            <div className="flex flex-wrap items-end gap-2 rounded-2xl bg-slate-50 p-3 dark:bg-white/5">
              <div className="flex gap-1.5">
                {(Object.keys(ISSUE_STATUSES) as IssueStatus[]).map((s) => (
                  <Button key={s} size="sm" variant={r.status === s ? 'primary' : 'secondary'} disabled={busy || r.status === s} onClick={() => void call({ status: s })}>
                    {s === 'in_progress' ? 'İşleme al' : s === 'resolved' ? 'Çözüldü' : 'Yeni'}
                  </Button>
                ))}
              </div>
              {manager ? (
                <div className="min-w-48 flex-1">
                  <Select value={r.assigneeUserId ?? ''} onChange={(e) => void call({ assigneeUserId: e.target.value || null })}>
                    <option value="">Sorumlu seçilmedi</option>
                    {(mgrs.data ?? []).map((m) => (
                      <option key={m.id} value={m.id}>
                        Sorumlu: {m.fullName}
                        {m.helper ? ' (ek sorumlu)' : ''}
                      </option>
                    ))}
                  </Select>
                </div>
              ) : (
                r.assigneeName && <span className="text-sm text-slate-500">Sorumlu: {r.assigneeName}</span>
              )}
            </div>
          )}
          <Thread messages={r.messages ?? []} />
          <div className="flex gap-2">
            <Input value={reply} maxLength={2000} placeholder="Yanıt yazın…" onChange={(e) => setReply(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && reply.trim() && void call({ body: reply }, `${path}/${id}/messages`, 'POST').then((ok) => ok && setReply(''))} />
            <Button icon={<Send className="size-4" />} loading={busy} disabled={!reply.trim()} onClick={() => void call({ body: reply }, `${path}/${id}/messages`, 'POST').then((ok) => ok && setReply(''))}>
              Gönder
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export function IssueForm({ onClose }: { onClose: () => void }) {
  const { school } = useAuth();
  const path = useSchoolPath('issues');
  const qc = useQueryClient();
  const toast = useToast();
  const [v, setV] = useState({ category: '' as IssueCategory | '', location: '', description: '', urgent: false, photoUrl: null as string | null });
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const upload = async (f: File | undefined) => {
    if (!f) return;
    setUploading(true);
    setProgress(null);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', await shrinkImage(f));
      const { url } = await api<{ url: string }>(`${path}/photo`, { method: 'POST', form, onProgress: setProgress });
      setV((x) => ({ ...x, photoUrl: url }));
    } catch (err) {
      setError(errorText(err, 'Fotoğraf yüklenemedi'));
    } finally {
      setUploading(false);
    }
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(path, { method: 'POST', body: v });
      await qc.invalidateQueries({ queryKey: [school?.id, 'issues'] });
      toast.success('Sorun idareye iletildi');
      onClose();
    } catch (err) {
      setError(errorText(err, 'Gönderilemedi'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Sorun bildir"
      description="Okul idaresine iletilir; durumunu Okul Sorunları sayfasından izlersiniz."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Vazgeç
          </Button>
          <Button icon={<Send className="size-4" />} loading={busy} disabled={!v.category || !v.location.trim() || v.description.trim().length < 3} onClick={() => void save()}>
            İdareye gönder
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Alert tone="red">Acil durumda (yangın, yaralanma, kavga) telefonla arayın ya da Acil durum düğmesini kullanın; bu form geç görülebilir.</Alert>
        <div>
          <div className="mb-2 text-sm font-semibold text-ink">Ne ile ilgili?</div>
          <div className="grid grid-cols-3 gap-2">
            {ISSUE_CATEGORY_KEYS.map((k) => {
              const S = CATEGORY_STYLE[k];
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setV({ ...v, category: k })}
                  className={clsx('flex flex-col items-center gap-1.5 rounded-2xl bg-surface p-2.5 text-xs font-bold ring-1', v.category === k ? 'ring-2 ring-ink' : 'ring-slate-200 hover:ring-slate-300')}
                >
                  <span className={clsx('grid size-9 place-items-center rounded-xl', S.cls)}>
                    <S.icon className="size-5" />
                  </span>
                  {ISSUE_CATEGORIES[k]}
                </button>
              );
            })}
          </div>
        </div>
        <Field label="Nerede?">{(id) => <Input id={id} value={v.location} maxLength={80} placeholder="ör. 2. kat koridor, 10-B sınıfı, bahçe" onChange={(e) => setV({ ...v, location: e.target.value })} />}</Field>
        <Field label="Açıklama">{(id) => <Textarea id={id} rows={3} value={v.description} maxLength={1000} placeholder="Sorunu kısaca anlatın" onChange={(e) => setV({ ...v, description: e.target.value })} />}</Field>
        <div className="flex flex-wrap items-center gap-2">
          {uploading ? (
            <UploadBar progress={progress} reading="Fotoğraf kaydediliyor…" className="max-w-56" />
          ) : (
            <Button variant="secondary" size="sm" icon={<Camera className="size-4" />} onClick={() => file.current?.click()}>
              {v.photoUrl ? 'Fotoğrafı değiştir' : 'Fotoğraf ekle'}
            </Button>
          )}
          <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
          <button
            type="button"
            onClick={() => setV({ ...v, urgent: !v.urgent })}
            className={clsx('inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold ring-1', v.urgent ? 'bg-rose-600 text-white ring-rose-600' : 'bg-surface text-rose-700 ring-rose-200')}
          >
            <AlertTriangle className="size-4" /> Acil
          </button>
          {v.photoUrl && (
            <span className="inline-flex items-center gap-1 text-xs text-slate-500">
              Fotoğraf eklendi
              <button type="button" aria-label="Fotoğrafı kaldır" onClick={() => setV({ ...v, photoUrl: null })}>
                <X className="size-3.5" />
              </button>
            </span>
          )}
        </div>
        <p className="text-xs text-slate-500">Fotoğrafta öğrenci yüzü ya da kişisel bilgi olmasın. Fotoğraflar sorun çözüldükten 90 gün sonra silinir.</p>
        {error && <Alert tone="red">{error}</Alert>}
      </div>
    </Modal>
  );
}
