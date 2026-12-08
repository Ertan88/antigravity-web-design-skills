import { BOARD_APPS, BOARD_JOB_INFO, BOARD_PACKAGE_MIN_VERSION, BOARD_PACKAGE_RE, errorText, type BoardAppId, type BoardJobKind, type BoardJobStatus, type BoardPackageCheck } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useEffect, useState } from 'react';
import { confirm, HoldButton } from '../components/confirm.tsx';
import { ChevronDown } from '../components/icons.tsx';
import { useToast } from '../components/Toast.tsx';
import { Button, Card, Field, Input, Modal, Segmented, Spinner } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useSchoolPath } from '../lib/data.ts';

/*
 * Akıllı tahtalar › Kurulumlar (tasarım 2A): katalogdan seçilen program ya da ayar bütün tahtalara ya da bir kata
 * gönderilir. Her kartta kaç tahtada yapıldığı görünür; karta dokununca bekleyen ve hata veren tahtalar listelenir.
 * Sunucu tahtaya serbest komut gönderemez; tahta kurulumu kilitliyken ve ders dışındayken yapar. İdare ayrıca "Başka
 * program" satırından paket deposundaki bir programı adıyla kurar ya da kaldırır: önce bir tahtada denenir, sonra
 * basılı tutularak gönderilir.
 */

interface JobRow {
  id: string;
  kind: BoardJobKind;
  app: BoardAppId | null;
  label: string;
  floor: string | null;
  createdAt: string;
  total: number;
  done: number;
  failed: number;
  boards: { boardId: string; name: string; status: BoardJobStatus; error: string | null; at: string }[];
}

type CatalogItem = { key: string; kind: BoardJobKind; app?: BoardAppId; name: string; hint: string };

const CATALOG: CatalogItem[] = [
  ...BOARD_APPS.map((a) => ({ key: `app:${a.id}`, kind: 'app' as const, app: a.id, name: a.name, hint: a.hint })),
  ...(['wifi', 'homepage', 'shortcut'] as const).map((k) => ({ key: k, kind: k, name: BOARD_JOB_INFO[k].name, hint: BOARD_JOB_INFO[k].hint })),
];
const PACKAGE_ITEM: CatalogItem = { key: 'pkg', kind: 'package', name: 'Başka program', hint: 'Paket deposundaki bir programı kurun ya da kaldırın' };

/** Listede: kaldırma işi adıyla ayrılır */
const jobLabel = (j: Pick<JobRow, 'kind' | 'label'>) => (j.kind === 'remove' ? `${j.label} (kaldırma)` : j.label);
const statusLabel = (kind: BoardJobKind, s: BoardJobStatus) => (kind === 'remove' && s === 'done' ? 'Kaldırıldı' : STATUS[s].label);

const STATUS: Record<BoardJobStatus, { label: string; cls: string }> = {
  done: { label: 'Kuruldu', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' },
  pending: { label: 'Bekliyor', cls: 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300' },
  failed: { label: 'Hata', cls: 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300' },
};

const day = (iso: string) => new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

export function BoardJobs({ floors, isAdmin }: { floors: string[]; isAdmin: boolean }) {
  const path = useSchoolPath('boards');
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const key = [schoolId, 'boards', 'jobs'];
  const q = useQuery({ queryKey: key, queryFn: () => api<JobRow[]>(`${path}/jobs`), refetchInterval: 30_000 });
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<CatalogItem | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const jobsOf = (c: CatalogItem) => (q.data ?? []).filter((j) => (c.key === 'pkg' ? j.kind === 'package' || j.kind === 'remove' : j.kind === c.kind && (c.kind !== 'app' || j.app === c.app)));
  const catalog = isAdmin ? [...CATALOG, PACKAGE_ITEM] : CATALOG;

  const retry = async (j: JobRow) => {
    setBusy(j.id);
    try {
      await api(`${path}/jobs/${j.id}/retry`, { method: 'POST', body: {} });
      await qc.invalidateQueries({ queryKey: key });
      toast.success('Hata veren tahtalarda yeniden denenecek.');
    } catch (e) {
      toast.error(errorText(e, 'Olmadı'));
    } finally {
      setBusy(null);
    }
  };
  const remove = async (j: JobRow) => {
    if (!(await confirm({ title: `“${jobLabel(j)}” kurulumu kaldırılsın mı?`, message: 'Bekleyen tahtalarda yapılmaz. Kurulmuş olan tahtalardan kaldırılmaz.', tone: 'danger', confirmLabel: 'Kaldır' }))) return;
    setBusy(j.id);
    try {
      await api(`${path}/jobs/${j.id}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      toast.error(errorText(e, 'Kaldırılamadı'));
    } finally {
      setBusy(null);
    }
  };

  if (q.isLoading) return <Spinner />;
  return (
    <div className="space-y-4">
      <Card className="divide-y divide-slate-100 px-4 py-1 dark:divide-white/10">
        {catalog.map((c) => {
          const jobs = jobsOf(c);
          const last = jobs[0];
          const expanded = open === c.key;
          return (
            <div key={c.key} className="py-3">
              <div className="flex items-center gap-3">
                <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => setOpen(expanded ? null : c.key)} aria-expanded={expanded} disabled={!jobs.length}>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-extrabold">{c.name}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {last
                        ? `${c.kind === 'app' ? '' : `${jobLabel(last)} · `}${last.done} / ${last.total} tahtada${last.total - last.done - last.failed > 0 ? ` · ${last.total - last.done - last.failed} bekliyor` : ''}${last.failed ? ` · ${last.failed} hata` : ''}`
                        : c.hint}
                    </div>
                  </div>
                  {jobs.length > 0 && <ChevronDown className={clsx('size-4 shrink-0 text-slate-400 transition-transform', expanded && 'rotate-180')} />}
                </button>
                <Button size="sm" variant={last ? 'secondary' : 'primary'} onClick={() => setForm(c)}>
                  {c.key === 'pkg' ? 'Kur / kaldır' : c.kind === 'app' ? (last ? 'Yeniden gönder' : 'Kur') : 'Gönder'}
                </Button>
              </div>
              {expanded &&
                jobs.map((j) => (
                  <div key={j.id} className="mt-3 rounded-xl border border-slate-200 p-3 dark:border-white/10">
                    <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="flex-1">
                        {jobLabel(j)} · {j.floor ?? 'Bütün tahtalar'} · {day(j.createdAt)}
                      </span>
                      {j.failed > 0 && (
                        <Button size="sm" variant="secondary" loading={busy === j.id} onClick={() => void retry(j)}>
                          Yeniden dene
                        </Button>
                      )}
                      <Button size="sm" variant="delete" disabled={busy === j.id} onClick={() => void remove(j)}>
                        Kaldır
                      </Button>
                    </div>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {j.boards
                        .filter((b) => b.status !== 'done')
                        .map((b) => (
                          <div key={b.boardId} className="flex items-center gap-2 text-xs">
                            <span className={clsx('rounded-full px-2 py-0.5 font-bold', STATUS[b.status].cls)}>{statusLabel(j.kind, b.status)}</span>
                            <span className="font-bold">{b.name}</span>
                            {b.error && <span className="truncate text-slate-500 dark:text-slate-400">{b.error}</span>}
                          </div>
                        ))}
                      {j.boards.every((b) => b.status === 'done') && <div className="text-xs text-emerald-700 dark:text-emerald-300">{j.kind === 'remove' ? 'Bütün tahtalarda kaldırıldı.' : 'Bütün tahtalarda kuruldu.'}</div>}
                    </div>
                  </div>
                ))}
            </div>
          );
        })}
      </Card>
      <p className="text-xs text-slate-500 dark:text-slate-400">Kurulum tahta kilitliyken ve ders dışındayken yapılır.</p>
      {form?.key === 'pkg' && <PackageModal floors={floors} onClose={() => setForm(null)} onSent={() => void qc.invalidateQueries({ queryKey: key })} />}
      {form && form.key !== 'pkg' && <JobModal item={form} floors={floors} onClose={() => setForm(null)} onSent={() => void qc.invalidateQueries({ queryKey: key })} />}
    </div>
  );
}

function JobModal({ item, floors, onClose, onSent }: { item: CatalogItem; floors: string[]; onClose: () => void; onSent: () => void }) {
  const path = useSchoolPath('boards');
  const toast = useToast();
  const [floor, setFloor] = useState('');
  const [ssid, setSsid] = useState('');
  const [password, setPassword] = useState('');
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const body =
    item.kind === 'app' ? { kind: 'app', app: item.app } : item.kind === 'wifi' ? { kind: 'wifi', ssid, password } : item.kind === 'homepage' ? { kind: 'homepage', url } : { kind: 'shortcut', name, url };
  const ready = item.kind === 'app' || (item.kind === 'wifi' ? ssid.trim() && password.length >= 8 : url.trim().length >= 4 && (item.kind !== 'shortcut' || name.trim().length >= 2));
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ count: number }>(`${path}/jobs`, { method: 'POST', body: { ...body, floor: floor || null } });
      toast.success(`${r.count} tahtaya gönderildi. Tahtalar uygun anda kurar.`);
      onSent();
      onClose();
    } catch (e) {
      setError(errorText(e, 'Gönderilemedi'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={item.name}
      description={item.kind === 'app' ? `${item.hint}. Tahtalar kilitliyken ve ders dışındayken kurar.` : 'Tahtalar kilitliyken ve ders dışındayken uygular.'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Vazgeç
          </Button>
          <Button loading={busy} disabled={!ready || busy} onClick={() => void send()}>
            Gönder
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {floors.length > 0 && <Segmented value={floor} onChange={setFloor} options={[{ value: '', label: 'Bütün tahtalar' }, ...floors.map((f) => ({ value: f, label: f }))]} />}
        {item.kind === 'wifi' && (
          <>
            <Field label="Ağ adı">{(id) => <Input id={id} value={ssid} onChange={(e) => setSsid(e.target.value)} maxLength={32} autoComplete="off" />}</Field>
            <Field label="Şifre" help="Şifre şifreli saklanır; bütün tahtalar ekleyince sunucudan silinir.">
              {(id) => <Input id={id} type="password" value={password} onChange={(e) => setPassword(e.target.value)} maxLength={63} autoComplete="new-password" />}
            </Field>
          </>
        )}
        {item.kind === 'shortcut' && <Field label="Kısayolun adı">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Ör. EBA" />}</Field>}
        {(item.kind === 'homepage' || item.kind === 'shortcut') && (
          <Field label="Adres">{(id) => <Input id={id} value={url} onChange={(e) => setUrl(e.target.value)} maxLength={500} placeholder="Ör. eba.gov.tr" inputMode="url" />}</Field>
        )}
        {error && <p className="text-sm font-medium text-red-600 dark:text-red-400">{error}</p>}
      </div>
    </Modal>
  );
}

type Check = { id: string | null; boardName: string | null; status: 'none' | 'waiting' | 'done' | 'timeout'; result: BoardPackageCheck | { error: string } | null };

/** Paket deposundan kur ya da kaldır: önce bir tahtada denenir (hiçbir şey kurulmaz), sonra basılı tutularak gönderilir */
function PackageModal({ floors, onClose, onSent }: { floors: string[]; onClose: () => void; onSent: () => void }) {
  const path = useSchoolPath('boards');
  const toast = useToast();
  const [action, setAction] = useState<'install' | 'remove'>('install');
  const [pkg, setPkg] = useState('');
  const [floor, setFloor] = useState('');
  const [check, setCheck] = useState<Check | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = pkg.trim().toLowerCase();
  const valid = BOARD_PACKAGE_RE.test(name);

  // Seçim değişince eski deneme geçersiz
  useEffect(() => {
    setCheck(null);
    setError(null);
  }, [action, name, floor]);

  // Tahtanın cevabı beklenir (birkaç saniye; paket listesi eskiyse bir iki dakika)
  useEffect(() => {
    if (check?.status !== 'waiting' || !check.id) return;
    const t = setInterval(() => {
      api<Omit<Check, 'id'>>(`${path}/jobs/check/${check.id}`)
        .then((r) => setCheck((c) => (c && c.id === check.id ? { ...c, ...r } : c)))
        .catch((e: unknown) => setCheck((c) => (c ? { ...c, status: 'done', result: { error: errorText(e, 'Deneme yapılamadı.') } } : c)));
    }, 2000);
    return () => clearInterval(t);
  }, [check?.status, check?.id, path]);

  const tryIt = async () => {
    setChecking(true);
    setError(null);
    try {
      const r = await api<{ id: string | null; boardName: string | null }>(`${path}/jobs/check`, { method: 'POST', body: { pkg: name, action, floor: floor || null } });
      setCheck(r.id ? { ...r, status: 'waiting', result: null } : { ...r, status: 'none', result: null });
    } catch (e) {
      setError(errorText(e, 'Denenemedi'));
    } finally {
      setChecking(false);
    }
  };
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ count: number }>(`${path}/jobs`, { method: 'POST', body: { kind: action === 'install' ? 'package' : 'remove', pkg: name, floor: floor || null } });
      toast.success(`${r.count} tahtaya gönderildi. Tahtalar uygun anda ${action === 'install' ? 'kurar' : 'kaldırır'}.`);
      onSent();
      onClose();
    } catch (e) {
      setError(errorText(e, 'Gönderilemedi'));
    } finally {
      setBusy(false);
    }
  };

  const res = check?.status === 'done' ? check.result : null;
  const failed = res && 'error' in res;
  const okResult = res && !('error' in res) && res.ok;
  const canSend = valid && !busy && (check?.status === 'none' || check?.status === 'timeout' || Boolean(okResult));
  const verb = action === 'install' ? 'kurulur' : 'kaldırılır';

  return (
    <Modal
      open
      onClose={onClose}
      title="Başka program"
      description="Pardus paket deposundaki bir programı adıyla kurun ya da kaldırın. Tahtalar kilitliyken ve ders dışındayken yapar."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Vazgeç
          </Button>
          <HoldButton label={!check ? 'Önce deneyin' : action === 'install' ? 'Kurmak için basılı tutun' : 'Kaldırmak için basılı tutun'} tone={action === 'install' ? 'neutral' : 'danger'} disabled={!canSend} onDone={() => void send()} />
        </>
      }
    >
      <div className="space-y-4">
        <Segmented
          value={action}
          onChange={setAction}
          options={[
            { value: 'install', label: 'Kur' },
            { value: 'remove', label: 'Kaldır' },
          ]}
        />
        <Field label="Paket adı" help="Paket deposundaki adı yazın. Ör. inkscape, kturtle, libreoffice-calc. Listedeki programlar için kendi adı da olur (ör. geogebra).">
          {(id) => <Input id={id} value={pkg} onChange={(e) => setPkg(e.target.value)} maxLength={63} autoComplete="off" spellCheck={false} placeholder="Ör. inkscape" />}
        </Field>
        {floors.length > 0 && <Segmented value={floor} onChange={setFloor} options={[{ value: '', label: 'Bütün tahtalar' }, ...floors.map((f) => ({ value: f, label: f }))]} />}
        <div className="flex items-center gap-3">
          <Button size="sm" variant="secondary" loading={checking} disabled={!valid || checking || check?.status === 'waiting'} onClick={() => void tryIt()}>
            Dene
          </Button>
          <span className="text-xs text-slate-500 dark:text-slate-400">Bir tahtada denenir; hiçbir şey {verb === 'kurulur' ? 'kurulmaz' : 'kaldırılmaz'}.</span>
        </div>
        {check && (
          <div
            className={clsx(
              'rounded-xl border p-3 text-sm',
              failed || (res && !okResult) ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200' : check.status === 'none' || check.status === 'timeout' ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200' : 'border-slate-200 bg-slate-50 dark:border-white/10 dark:bg-white/5',
            )}
            aria-live="polite"
          >
            {check.status === 'waiting' && (
              <span className="flex items-center gap-2">
                <Spinner /> {check.boardName} tahtasında deneniyor…
              </span>
            )}
            {check.status === 'none' && `Denemek için internete bağlı ve ${BOARD_PACKAGE_MIN_VERSION} ya da daha yeni sürümlü tahta yok. Yine de gönderebilirsiniz; her tahta işi yapmadan önce kendisi de dener.`}
            {check.status === 'timeout' && 'Tahta yanıt vermedi. Yeniden deneyebilir ya da yine de gönderebilirsiniz; her tahta işi yapmadan önce kendisi de dener.'}
            {res && 'error' in res && res.error}
            {res && !('error' in res) && <CheckText action={action} name={name} board={check.boardName} r={res} />}
          </div>
        )}
        {error && <p className="text-sm font-medium text-red-600 dark:text-red-400">{error}</p>}
      </div>
    </Modal>
  );
}

function CheckText({ action, name, board, r }: { action: 'install' | 'remove'; name: string; board: string | null; r: BoardPackageCheck }) {
  const list = (xs: string[]) => xs.slice(0, 8).join(', ') + (xs.length > 8 ? ` ve ${xs.length - 8} paket daha` : '');
  if (action === 'install') {
    if (!r.ok) return <>Bu program kurulursa şu paketler kaldırılır: {list(r.removes)}. Bu yüzden kurulmaz.</>;
    return (
      <div className="space-y-1">
        <div>
          <b>{name}</b> paket deposunda var{r.summary ? `: ${r.summary}` : ''}.
        </div>
        <div className="text-slate-500 dark:text-slate-400">
          {r.installed ? `${board} tahtasında zaten kurulu.` : `${r.count} paket kurulur; yaklaşık ${r.sizeMb ?? 0} MB yer kaplar. Başka paket kaldırılmaz.`}
        </div>
      </div>
    );
  }
  if (!r.ok) return <>Kaldırılırsa sistem için gerekli paketler de gider: {list(r.blocked ?? [])}. Bu yüzden kaldırılamaz.</>;
  if (!r.count) return <>{board} tahtasında kurulu değil. Kurulu olan tahtalardan kaldırılır.</>;
  return <>Kaldırılacak paketler ({r.count}): {list(r.removes)}.</>;
}
