import { BOARD_APPS, BOARD_DEB_MAX_MB, BOARD_DEB_MIN_VERSION, BOARD_JOB_INFO, BOARD_OSUPDATE_MIN_VERSION, BOARD_PACKAGE_MIN_VERSION, BOARD_PACKAGE_RE, errorText, type BoardAppId, type BoardJobKind, type BoardJobStatus, type BoardPackageCheck } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { confirm, HoldButton } from '../components/confirm.tsx';
import { ChevronDown } from '../components/icons.tsx';
import { useToast } from '../components/Toast.tsx';
import { Button, Card, Field, Input, Modal, Segmented, Select, Spinner } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useSchoolPath } from '../lib/data.ts';

/*
 * Akıllı tahtalar › Kurulumlar (tasarım 2A): katalogdan seçilen program ya da ayar bütün tahtalara ya da bir kata
 * gönderilir. Satırda yalnızca süren iş (bekleyen ve hata veren tahtalar) görünür; biten kurulumlar Geçmiş sekmesindedir.
 * Sunucu tahtaya serbest komut gönderemez; tahta kurulumu kilitliyken ve ders dışındayken yapar. İdare ayrıca "Başka
 * program" satırından paket deposundaki bir programı adıyla kurar ya da kaldırır: önce bir tahtada denenir, sonra
 * basılı tutularak gönderilir. ".deb dosyasından kur" satırında dosya yüklenir, bir tahtada denenir ve önce yalnızca o
 * tahtaya kurulur; orada denendikten sonra bütün tahtalara gönderilir. Platformun doğruladığı programlar listede
 * kendi adlarıyla çıkar ve doğrudan kurulur. Bunları müdür, müdür yardımcıları ve tahta sorumluları kullanır.
 */

interface JobRow {
  id: string;
  kind: BoardJobKind;
  app: BoardAppId | null;
  debId: string | null;
  /** .deb deneme kurulumu: yalnızca bu tahtaya */
  pilot: string | null;
  /** Deneme bitti, bütün tahtalara gönderilebilir */
  offer: boolean;
  label: string;
  floor: string | null;
  createdAt: string;
  pending: number;
  failed: number;
  boards: { boardId: string; name: string; status: BoardJobStatus; error: string | null; at: string }[];
}

type CatalogItem = { key: string; kind: BoardJobKind; app?: BoardAppId; debId?: string; name: string; hint: string };
type BoardLite = { id: string; name: string; online: boolean; agentVersion: string | null; paired?: boolean; health?: Record<string, unknown> | null };
/** Tahtanın bildirdiği bekleyen Pardus güncellemesi sayısı (günde bir sayılır) */
const osPending = (b: BoardLite) => ((b.health?.osUpdates as { pending?: number } | undefined)?.pending ?? 0);
interface CatalogDeb {
  id: string;
  name: string;
  hint: string | null;
}

const CATALOG: CatalogItem[] = [
  ...BOARD_APPS.map((a) => ({ key: `app:${a.id}`, kind: 'app' as const, app: a.id, name: a.name, hint: a.hint })),
  ...(['wifi', 'homepage', 'shortcut'] as const).map((k) => ({ key: k, kind: k, name: BOARD_JOB_INFO[k].name, hint: BOARD_JOB_INFO[k].hint })),
];
const PACKAGE_ITEM: CatalogItem = { key: 'pkg', kind: 'package', name: 'Başka program', hint: 'Paket deposundaki bir programı kurun ya da kaldırın' };
const OS_ITEM: CatalogItem = { key: 'osupdate', kind: 'osupdate', name: 'Pardus güncellemeleri', hint: 'Tahtaların işletim sistemi güncellemeleri' };
const DEB_ITEM: CatalogItem = { key: 'debfile', kind: 'deb', name: '.deb dosyasından kur', hint: 'Paket deposunda olmayan programlar için' };

/** "0.12.8" < "0.12.10" */
const versionLess = (a: string, b: string) => {
  const pa = a.split('-')[0]!.split('.').map(Number);
  const pb = b.split('-')[0]!.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0);
  return false;
};
const mb = (n: number) => `${Math.max(1, Math.round(n / 1048576))} MB`;

/** Listede: kaldırma işi adıyla ayrılır */
const jobLabel = (j: Pick<JobRow, 'kind' | 'label' | 'pilot'>) => (j.kind === 'remove' ? `${j.label} (kaldırma)` : j.pilot ? `${j.label} (deneme: ${j.pilot})` : j.label);

const DONE_CLS = 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300';
const STATUS: Record<BoardJobStatus, { label: string; cls: string }> = {
  done: { label: 'Kuruldu', cls: DONE_CLS },
  pending: { label: 'Bekliyor', cls: 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300' },
  failed: { label: 'Hata', cls: 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300' },
};

const day = (iso: string) => new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

export function BoardJobs({ floors, boards, installer }: { floors: string[]; boards: BoardLite[]; installer: boolean }) {
  const path = useSchoolPath('boards');
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const key = [schoolId, 'boards', 'jobs'];
  const q = useQuery({ queryKey: key, queryFn: () => api<JobRow[]>(`${path}/jobs`), refetchInterval: 30_000 });
  const debs = useQuery({ queryKey: [schoolId, 'boards', 'debs', 'catalog'], queryFn: () => api<CatalogDeb[]>(`${path}/debs/catalog`), enabled: installer });
  const verified = (debs.data ?? []).map((d): CatalogItem => ({ key: `deb:${d.id}`, kind: 'deb', debId: d.id, name: d.name, hint: d.hint || 'Platformun denetlediği program' }));
  const verifiedIds = new Set(verified.map((v) => v.debId));
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<CatalogItem | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const jobsOf = (c: CatalogItem) =>
    (q.data ?? []).filter((j) =>
      c.key === 'pkg'
        ? j.kind === 'package' || j.kind === 'remove'
        : c.key === 'debfile'
          ? j.kind === 'deb' && !verifiedIds.has(j.debId ?? undefined)
          : j.kind === c.kind && (c.kind !== 'app' || j.app === c.app) && (c.kind !== 'deb' || j.debId === c.debId),
    );
  const catalog = installer ? [OS_ITEM, ...CATALOG.slice(0, BOARD_APPS.length), ...verified, ...CATALOG.slice(BOARD_APPS.length), PACKAGE_ITEM, DEB_ITEM] : CATALOG;
  // Pardus güncellemesi bekleyen tahtalar (özet satırı)
  const osWaiting = boards.filter((b) => b.paired !== false && osPending(b) > 0).length;

  const sendAllOs = async (j: JobRow) => {
    const ok = await confirm({
      title: 'Pardus güncellemeleri bütün tahtalara gönderilsin mi?',
      message: `Güncelleme ${j.pilot} tahtasında sorunsuz kuruldu. Tahtalar kilitliyken ve ders dışındayken, internet tıkanmasın diye birkaç dakika arayla başlar. Çekirdek ya da masaüstü güncellenirse tahta kilitliyken kendini yeniden başlatır.`,
      tone: 'warning',
      confirmLabel: 'Gönder',
      hold: true,
      holdLabel: 'Göndermek için basılı tutun',
    });
    if (!ok) return;
    setBusy(j.id);
    try {
      const r = await api<{ count: number }>(`${path}/jobs`, { method: 'POST', body: { kind: 'osupdate' } });
      await qc.invalidateQueries({ queryKey: key });
      toast.success(`${r.count} tahtaya gönderildi. Tahtalar uygun anda günceller.`);
    } catch (e) {
      toast.error(errorText(e, 'Gönderilemedi'));
    } finally {
      setBusy(null);
    }
  };

  const sendAll = async (j: JobRow) => {
    if (j.kind === 'osupdate') return sendAllOs(j);
    if (!j.debId) return;
    const ok = await confirm({
      title: `“${j.label}” bütün tahtalara gönderilsin mi?`,
      message: `Dosya ${j.pilot} tahtasında kuruldu. Programı orada denediyseniz bütün tahtalara gönderin. Tahtalar kilitliyken ve ders dışındayken kurar.`,
      tone: 'warning',
      confirmLabel: 'Gönder',
      hold: true,
      holdLabel: 'Göndermek için basılı tutun',
      typed: { value: j.label.split(' ')[0]!, label: `Onaylamak için paket adını yazın: ${j.label.split(' ')[0]}` },
    });
    if (!ok) return;
    setBusy(j.id);
    try {
      const r = await api<{ count: number }>(`${path}/jobs`, { method: 'POST', body: { kind: 'deb', debId: j.debId } });
      await qc.invalidateQueries({ queryKey: key });
      toast.success(`${r.count} tahtaya gönderildi. Tahtalar uygun anda kurar.`);
    } catch (e) {
      toast.error(errorText(e, 'Gönderilemedi'));
    } finally {
      setBusy(null);
    }
  };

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
    if (!(await confirm({ title: `“${jobLabel(j)}” kurulumu kaldırılsın mı?`, message: 'Bekleyen ve hata veren tahtalarda yapılmaz. Kurulmuş olan tahtalardan kaldırılmaz; onlar Geçmiş sekmesinde kalır.', tone: 'danger', confirmLabel: 'Kaldır' }))) return;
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
          // Biten işin bilgisi satırda kalmaz; yalnızca süren işler ve sırası gelen "Bütün tahtalara gönder" görünür
          const offer = jobs.find((j) => j.offer);
          const active = jobs.filter((j) => j.boards.length || (j.offer && j !== offer));
          const pending = jobs.reduce((n, j) => n + j.pending, 0);
          const failed = jobs.reduce((n, j) => n + j.failed, 0);
          const status = [offer && `${c.key === 'osupdate' ? '' : `${offer.label}, `}${offer.pilot} tahtasında denendi.`, pending && `${pending} tahta bekliyor`, failed && `${failed} hata`].filter(Boolean).join(' · ');
          const expanded = open === c.key && active.length > 0;
          return (
            <div key={c.key} className="py-3">
              <div className="flex items-center gap-3">
                <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => setOpen(expanded ? null : c.key)} aria-expanded={expanded} disabled={!active.length}>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-extrabold">{c.name}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {status || (c.key === 'osupdate' && osWaiting ? `${osWaiting} tahtada güncelleme bekliyor` : c.hint)}
                    </div>
                  </div>
                  {active.length > 0 && <ChevronDown className={clsx('size-4 shrink-0 text-slate-400 transition-transform', expanded && 'rotate-180')} />}
                </button>
                {offer && (
                  <Button size="sm" loading={busy === offer.id} onClick={() => void sendAll(offer)}>
                    Bütün tahtalara gönder
                  </Button>
                )}
                <Button size="sm" variant={jobs.length ? 'secondary' : 'primary'} onClick={() => setForm(c)}>
                  {c.key === 'osupdate' ? '1 tahtada dene' : c.key === 'pkg' ? 'Kur / kaldır' : c.key === 'debfile' ? 'Yükle' : c.kind === 'app' || c.kind === 'deb' ? (active.length ? 'Yeniden gönder' : 'Kur') : 'Gönder'}
                </Button>
              </div>
              {expanded &&
                active.map((j) => (
                  <div key={j.id} className="mt-3 rounded-xl border border-slate-200 p-3 dark:border-white/10">
                    <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="flex-1">
                        {jobLabel(j)} · {j.floor ?? 'Bütün tahtalar'} · {day(j.createdAt)}
                      </span>
                      {j.offer && j !== offer && (
                        <Button size="sm" loading={busy === j.id} onClick={() => void sendAll(j)}>
                          Bütün tahtalara gönder
                        </Button>
                      )}
                      {j.failed > 0 && (
                        <Button size="sm" variant="secondary" loading={busy === j.id} onClick={() => void retry(j)}>
                          Yeniden dene
                        </Button>
                      )}
                      {j.boards.length > 0 && (
                        <Button size="sm" variant="delete" disabled={busy === j.id} onClick={() => void remove(j)}>
                          Kaldır
                        </Button>
                      )}
                    </div>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {j.boards.map((b) => (
                        <div key={b.boardId} className="flex items-center gap-2 text-xs">
                          <span className={clsx('rounded-full px-2 py-0.5 font-bold', STATUS[b.status].cls)}>{STATUS[b.status].label}</span>
                          <span className="font-bold">{b.name}</span>
                          {b.error && <span className="truncate text-slate-500 dark:text-slate-400">{b.error}</span>}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
            </div>
          );
        })}
      </Card>
      <p className="text-xs text-slate-500 dark:text-slate-400">Kurulum tahta kilitliyken ve ders dışındayken yapılır. Biten kurulumlar Geçmiş sekmesinde listelenir.</p>
      {form?.key === 'osupdate' && <OsUpdateModal boards={boards} onClose={() => setForm(null)} onSent={() => void qc.invalidateQueries({ queryKey: key })} />}
      {form?.key === 'debfile' && <DebModal boards={boards} onClose={() => setForm(null)} onSent={() => void qc.invalidateQueries({ queryKey: key })} />}
      {form?.key === 'pkg' && <PackageModal floors={floors} onClose={() => setForm(null)} onSent={() => void qc.invalidateQueries({ queryKey: key })} />}
      {form && form.key !== 'pkg' && form.key !== 'debfile' && form.key !== 'osupdate' && <JobModal item={form} floors={floors} onClose={() => setForm(null)} onSent={() => void qc.invalidateQueries({ queryKey: key })} />}
    </div>
  );
}

/* ---------- Geçmiş sekmesi (tasarım B): her gönderim bir satır, dokununca tahtalar açılır ---------- */

export type JobHistoryGroup = 'os' | 'deb' | 'other';

interface HistoryRow {
  id: string;
  kind: BoardJobKind;
  label: string;
  pilot: string | null;
  floor: string | null;
  createdAt: string;
  boards: { boardId: string; name: string; note: string | null; upToDate: boolean; at: string }[];
}

const isSetting = (k: BoardJobKind) => k === 'wifi' || k === 'homepage' || k === 'shortcut';
const doneWord = (k: BoardJobKind) => (k === 'osupdate' ? 'Güncellendi' : k === 'remove' ? 'Kaldırıldı' : isSetting(k) ? 'Uygulandı' : 'Kuruldu');

/** "21 tahtada güncellendi · 3 tahta günceldi" */
function doneSummary(j: HistoryRow) {
  const current = j.boards.filter((b) => b.upToDate).length;
  const n = j.boards.length - current;
  return [n && `${n} tahtada ${doneWord(j.kind).toLocaleLowerCase('tr')}`, current && `${current} tahta günceldi`].filter(Boolean).join(' · ');
}

export function BoardJobHistory({ group }: { group: JobHistoryGroup }) {
  const path = useSchoolPath('boards');
  const { schoolId } = useAuth();
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: [schoolId, 'boards', 'jobs', 'history', group], queryFn: () => api<HistoryRow[]>(`${path}/jobs/history?group=${group}`), staleTime: 0, refetchInterval: 30_000 });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <p className="py-2 text-sm text-red-600 dark:text-red-400">{errorText(q.error, 'Kayıtlar alınamadı.')}</p>;
  return (
    <>
      <p className="text-xs text-slate-500 dark:text-slate-400">Yalnızca biten kurulumlar listelenir; 1 yıl sonra silinir. Süren işler Toplu işler sekmesindedir.</p>
      <ul className="mt-3 divide-y divide-slate-100 text-sm dark:divide-white/10">
        {(q.data ?? []).map((j) => {
          const expanded = open === j.id;
          const what = isSetting(j.kind) ? `${BOARD_JOB_INFO[j.kind as 'wifi'].name} · ` : '';
          return (
            <li key={j.id}>
              <button type="button" className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 py-3 text-left" onClick={() => setOpen(expanded ? null : j.id)} aria-expanded={expanded}>
                <span className="w-28 shrink-0 text-xs text-slate-500 dark:text-slate-400">{day(j.createdAt)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-extrabold">{j.label}</span>
                  <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{`${what}${j.pilot ? `Deneme: ${j.pilot}` : (j.floor ?? 'Bütün tahtalar')}`}</span>
                </span>
                <span className={clsx('rounded-full px-2 py-0.5 text-xs font-bold', DONE_CLS)}>{doneSummary(j)}</span>
                <ChevronDown className={clsx('size-4 shrink-0 text-slate-400 transition-transform', expanded && 'rotate-180')} />
              </button>
              {expanded && (
                <ul className="mb-3 divide-y divide-slate-200 rounded-xl bg-slate-50 px-3 dark:divide-white/10 dark:bg-white/5">
                  {j.boards.map((b) => (
                    <li key={b.boardId} className="flex items-center gap-3 py-2">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-bold">{b.name}</span>
                        <span className="block text-xs text-slate-500 dark:text-slate-400">{`${day(b.at)}${b.note && !b.upToDate ? ` · ${b.note}` : ''}`}</span>
                      </span>
                      <span className={clsx('rounded-full px-2 py-0.5 text-xs font-bold', DONE_CLS)}>{b.upToDate ? 'Günceldi' : doneWord(j.kind)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
        {!q.data?.length && <li className="py-2 text-slate-500 dark:text-slate-400">Henüz kayıt yok.</li>}
      </ul>
    </>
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
    item.kind === 'app' ? { kind: 'app', app: item.app } : item.kind === 'deb' ? { kind: 'deb', debId: item.debId } : item.kind === 'wifi' ? { kind: 'wifi', ssid, password } : item.kind === 'homepage' ? { kind: 'homepage', url } : { kind: 'shortcut', name, url };
  const ready = item.kind === 'app' || item.kind === 'deb' || (item.kind === 'wifi' ? ssid.trim() && password.length >= 8 : url.trim().length >= 4 && (item.kind !== 'shortcut' || name.trim().length >= 2));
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
      description={item.kind === 'app' ? `${item.hint}. Tahtalar kilitliyken ve ders dışındayken kurar.` : item.kind === 'deb' ? `${item.hint}. Platformun denetlediği program. Tahtalar kilitliyken ve ders dışındayken kurar.` : 'Tahtalar kilitliyken ve ders dışındayken uygular.'}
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

/** Pardus güncellemesi: önce seçilen tek tahtada (deneme); sorunsuz biterse karttan bütün tahtalara gönderilir */
function OsUpdateModal({ boards, onClose, onSent }: { boards: BoardLite[]; onClose: () => void; onSent: () => void }) {
  const path = useSchoolPath('boards');
  const toast = useToast();
  // Güncellemesi en çok olan tahta önce (denemenin bir anlamı olsun)
  const ready = boards
    .filter((b) => b.paired !== false && b.agentVersion && !versionLess(b.agentVersion, BOARD_OSUPDATE_MIN_VERSION))
    .sort((a, b) => osPending(b) - osPending(a) || a.name.localeCompare(b.name, 'tr', { numeric: true }));
  const [boardId, setBoardId] = useState(ready[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`${path}/jobs`, { method: 'POST', body: { kind: 'osupdate', boardId } });
      toast.success('Deneme tahtasına gönderildi. Tahta kilitliyken ve ders dışındayken günceller.');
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
      title="Pardus güncellemeleri"
      description="Önce bir tahtada denenir. Güncelleme o tahtada sorunsuz biterse bu satırdan bütün tahtalara gönderilir. Hiçbir program kaldırılmaz; tahta kilitliyken ve ders dışındayken güncellenir, gerekirse kendini yeniden başlatır."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Vazgeç
          </Button>
          <Button loading={busy} disabled={!boardId || busy} onClick={() => void send()}>
            Bu tahtada dene
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {ready.length ? (
          <Field label="Deneme tahtası">
            {(id) => (
              <Select id={id} value={boardId} onChange={(e) => setBoardId(e.target.value)}>
                {ready.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                    {osPending(b) ? ` · ${osPending(b)} güncelleme` : ''}
                    {b.online ? '' : ' · kapalı'}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : (
          <p className="text-sm text-slate-600 dark:text-slate-300">{`Tahta programı ${BOARD_OSUPDATE_MIN_VERSION} ya da daha yeni olan tahta yok. Tahtalar programı kendiliğinden günceller; biraz sonra yeniden bakın.`}</p>
        )}
        {error && <p className="text-sm font-medium text-red-600 dark:text-red-400">{error}</p>}
      </div>
    </Modal>
  );
}

type Check = { id: string | null; boardName: string | null; status: 'none' | 'waiting' | 'done' | 'timeout'; result: BoardPackageCheck | { error: string } | null };

/** Denemenin sonucu beklenir (birkaç saniye; paket listesi eskiyse ya da dosya büyükse bir iki dakika) */
function useCheckPolling(path: string, check: Check | null, setCheck: Dispatch<SetStateAction<Check | null>>) {
  useEffect(() => {
    if (check?.status !== 'waiting' || !check.id) return;
    const t = setInterval(() => {
      api<Omit<Check, 'id'>>(`${path}/jobs/check/${check.id}`)
        .then((r) => setCheck((c) => (c && c.id === check.id ? { ...c, ...r } : c)))
        .catch((e: unknown) => setCheck((c) => (c ? { ...c, status: 'done', result: { error: errorText(e, 'Deneme yapılamadı.') } } : c)));
    }, 2000);
    return () => clearInterval(t);
  }, [check?.status, check?.id, path, setCheck]);
}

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

  useCheckPolling(path, check, setCheck);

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
              failed || (res && !okResult) ? 'border-red-200 bg-red-50 text-red-800' : check.status === 'none' || check.status === 'timeout' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-slate-50 dark:border-white/10 dark:bg-white/5',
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

/**
 * .deb dosyasından kur: dosya yüklenir, seçilen tahtada denenir (bilgileri okunur, kurulum denenir; hiçbir şey
 * kurulmaz), sonra önce yalnızca o tahtaya kurulur. Bütün tahtalara gönderme listeden, deneme kurulumu bitince yapılır.
 */
function DebModal({ boards, onClose, onSent }: { boards: BoardLite[]; onClose: () => void; onSent: () => void }) {
  const path = useSchoolPath('boards');
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [upload, setUpload] = useState<{ id: string; fileName: string; size: number } | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const ready = boards.filter((b) => b.online && b.agentVersion && !versionLess(b.agentVersion, BOARD_DEB_MIN_VERSION)).sort((a, b) => a.name.localeCompare(b.name, 'tr', { numeric: true }));
  const [boardId, setBoardId] = useState(ready[0]?.id ?? '');
  const [check, setCheck] = useState<Check | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useCheckPolling(path, check, setCheck);
  useEffect(() => setCheck(null), [boardId, upload?.id]);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (!/\.deb$/i.test(file.name)) return setError('Yalnızca .deb dosyası yüklenebilir.');
    if (file.size > BOARD_DEB_MAX_MB * 1048576) return setError(`Dosya en çok ${BOARD_DEB_MAX_MB} MB olabilir.`);
    const form = new FormData();
    form.append('file', file);
    setPercent(0);
    try {
      setUpload(await api<{ id: string; fileName: string; size: number }>(`${path}/debs`, { method: 'POST', form, onProgress: (p) => setPercent(p.phase === 'upload' ? p.percent : 100) }));
    } catch (e) {
      setError(errorText(e, 'Yüklenemedi'));
    } finally {
      setPercent(null);
    }
  };
  const tryIt = async () => {
    if (!upload) return;
    setChecking(true);
    setError(null);
    try {
      const r = await api<{ id: string; boardName: string }>(`${path}/jobs/check`, { method: 'POST', body: { debId: upload.id, boardId } });
      setCheck({ ...r, status: 'waiting', result: null });
    } catch (e) {
      setError(errorText(e, 'Denenemedi'));
    } finally {
      setChecking(false);
    }
  };
  const res = check?.status === 'done' ? check.result : null;
  const okResult = res && !('error' in res) && res.ok ? res : null;
  const send = async () => {
    if (!upload) return;
    setBusy(true);
    setError(null);
    try {
      await api(`${path}/jobs`, { method: 'POST', body: { kind: 'deb', debId: upload.id, boardId } });
      toast.success(`${check?.boardName} tahtasına gönderildi. Kurulunca programı orada deneyin, sonra listeden bütün tahtalara gönderin.`);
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
      title=".deb dosyasından kur"
      description="Dosya önce seçtiğiniz tek bir tahtada denenir ve yalnızca o tahtaya kurulur. Orada denedikten sonra listeden bütün tahtalara gönderirsiniz."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Vazgeç
          </Button>
          <HoldButton label={okResult ? 'Bu tahtaya kurmak için basılı tutun' : 'Önce deneyin'} tone="warning" disabled={!okResult || busy} onDone={() => void send()} />
        </>
      }
    >
      <div className="space-y-4">
        <input ref={input} type="file" accept=".deb,application/vnd.debian.binary-package" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
        <div className="flex items-center gap-3">
          <Button size="sm" variant="secondary" loading={percent !== null} disabled={percent !== null} onClick={() => input.current?.click()}>
            {upload ? 'Başka dosya seç' : 'Dosya seç'}
          </Button>
          <span className="min-w-0 truncate text-sm">
            {percent !== null ? `Yükleniyor… %${percent}` : upload ? `${upload.fileName} · ${mb(upload.size)}` : <span className="text-slate-500 dark:text-slate-400">{`En çok ${BOARD_DEB_MAX_MB} MB`}</span>}
          </span>
        </div>
        {upload &&
          (ready.length ? (
            <>
              <Field label="Deneme tahtası" help="Dosya bu tahtada denenir; beğenirseniz önce yalnızca bu tahtaya kurulur.">
                {(id) => (
                  <Select id={id} value={boardId} onChange={(e) => setBoardId(e.target.value)}>
                    {ready.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <div className="flex items-center gap-3">
                <Button size="sm" variant="secondary" loading={checking} disabled={checking || check?.status === 'waiting'} onClick={() => void tryIt()}>
                  Dene
                </Button>
                <span className="text-xs text-slate-500 dark:text-slate-400">Tahta dosyayı indirir, bilgilerini okur ve kurulumu dener; hiçbir şey kurulmaz.</span>
              </div>
            </>
          ) : (
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              {`Denemek için internete bağlı ve tahta programı ${BOARD_DEB_MIN_VERSION} ya da daha yeni olan bir tahta açın.`}
            </p>
          ))}
        {check && (
          <div
            className={clsx(
              'rounded-xl border p-3 text-sm',
              res && !okResult ? 'border-red-200 bg-red-50 text-red-800' : check.status === 'timeout' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-slate-50 dark:border-white/10 dark:bg-white/5',
            )}
            aria-live="polite"
          >
            {check.status === 'waiting' && (
              <span className="flex items-center gap-2">
                <Spinner /> {check.boardName} tahtasında deneniyor…
              </span>
            )}
            {check.status === 'timeout' && 'Tahta yanıt vermedi. Yeniden deneyin.'}
            {res && 'error' in res && res.error}
            {res && !('error' in res) && <DebCheckText r={res} board={check.boardName} />}
          </div>
        )}
        {okResult && (okResult.scripts?.length || okResult.addsRepo) ? (
          <div className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            {okResult.scripts?.length ? <div>{`Kurulurken tahtada tam yetkiyle çalışacak betikler var (${okResult.scripts.join(', ')}). Dosyanın kaynağına güveniyorsanız devam edin.`}</div> : null}
            {okResult.addsRepo ? <div>Program kendi paket deposunu ekliyor; sonra kendi kendine güncellenir.</div> : null}
          </div>
        ) : null}
        {error && <p className="text-sm font-medium text-red-600 dark:text-red-400">{error}</p>}
      </div>
    </Modal>
  );
}

function DebCheckText({ r, board }: { r: BoardPackageCheck; board: string | null }) {
  if (r.blocked?.length)
    return r.blocked[0]!.startsWith('okulyayin') ? (
      <>Bu dosya Okul Yayın tahta programının kendisi. Tahta programı panelden kendi güncellemesiyle kurulur.</>
    ) : (
      <>Bu dosya bir sistem paketi ({r.blocked[0]}). Tahtanın çalışmasını bozabileceği için bu yolla kurulmaz.</>
    );
  if (!r.ok) return <>Bu dosya kurulursa şu paketler kaldırılır: {r.removes.slice(0, 8).join(', ')}. Bu yüzden kurulmaz.</>;
  return (
    <div className="space-y-1">
      <div>
        <b>{r.packages[0]}</b>
        {r.version ? ` ${r.version}` : ''}
        {r.summary ? `: ${r.summary}` : ''}
      </div>
      <div className="text-slate-500 dark:text-slate-400">
        {r.maintainer ? `Hazırlayan: ${r.maintainer}. ` : ''}
        {r.installed ? `${board} tahtasında zaten kurulu.` : `${r.count} paket kurulur; yaklaşık ${r.sizeMb ?? 0} MB yer kaplar. Başka paket kaldırılmaz.`}
      </div>
    </div>
  );
}
