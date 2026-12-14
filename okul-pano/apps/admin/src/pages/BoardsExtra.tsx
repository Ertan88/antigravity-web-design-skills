import { Slider } from '../components/numberControls.tsx';
import { BOARD_FAULT_LABELS, errorText, type BoardDevice, type BoardFaultChecks, type BoardFaultKind, type SchoolSettings } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useState } from 'react';
import { ChevronDown, Copy, FileSpreadsheet, RefreshCw, Search, Tool } from '../components/icons.tsx';
import { confirm } from '../components/confirm.tsx';
import { useToast } from '../components/Toast.tsx';
import { Button, Card, EmptyState, Input, Modal, Segmented, Spinner, Toggle } from '../components/ui.tsx';
import { api, downloadFile } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useSchool, useSchoolPath, type School } from '../lib/data.ts';
import { SettingsLink } from '../components/SettingsLink.tsx';
import { ImageUpload } from '../components/ImageUpload.tsx';

/*
 * Akıllı tahtalar sayfasının ek parçaları: ses üst sınırı ve gürültü uyarısı (Ayarlar), kullanım raporu (Kullanım sekmesi).
 * Kat planı: BoardPlan.tsx.
 */

/* ---------------- Ses üst sınırı ---------------- */

export function VolumeCard() {
  const school = useSchool();
  const path = useSchoolPath();
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const saved = school.data?.settings.boardVolumeMax ?? 100;
  const [value, setValue] = useState<number | null>(null);
  const v = value ?? saved;
  const save = async (n: number) => {
    if (n === saved) return;
    try {
      const data = await api<School>(path, { method: 'PATCH', body: { settings: { boardVolumeMax: n } satisfies Partial<SchoolSettings> } });
      qc.setQueryData([schoolId, 'school'], data);
      toast.success('Kaydedildi');
    } catch (e) {
      toast.error(errorText(e, 'Kaydedilemedi'));
    } finally {
      setValue(null);
    }
  };
  return (
    <Card className="p-5">
      <h2 className="text-base font-bold">Ses üst sınırı</h2>
      <p className="mt-0.5 text-xs text-slate-500">Tahtanın sesi bu düzeyin üstüne çıkamaz. Konferans salonu, müzik sınıfı gibi yerlere tahtanın kendi ayarından ayrı sınır verilir.</p>
      <div className="mt-2 max-w-md">
        <Slider
          min={30}
          max={100}
          step={5}
          value={v}
          disabled={!school.data}
          aria-label="Ses üst sınırı"
          format={(n) => (n >= 100 ? 'Sınır yok' : `%${n}`)}
          ticks={[30, 50, 70, 100]}
          onChange={setValue}
          onCommit={(n) => void save(n)}
        />
      </div>
      <p className="mt-2 text-xs text-slate-500">Tahtanın kendi Android'i ve kasadaki ses tuşları bu sınırın dışında kalır.</p>
    </Card>
  );
}

/* ---------------- Gürültü uyarısı ---------------- */

export function NoiseCard() {
  const school = useSchool();
  const path = useSchoolPath();
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const on = school.data?.settings.boardNoise ?? false;
  const level = school.data?.settings.boardNoiseLevel ?? 'mid';
  const save = async (settings: Partial<SchoolSettings>) => {
    if (busy) return;
    setBusy(true);
    try {
      const data = await api<School>(path, { method: 'PATCH', body: { settings } });
      qc.setQueryData([schoolId, 'school'], data);
      toast.success('Kaydedildi');
    } catch (e) {
      toast.error(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="p-5">
      <h2 className="text-base font-bold">Gürültü uyarısı</h2>
      <p className="mt-0.5 text-xs text-slate-500">Tahta kilitliyken teneffüste, öğle arasında ve boş derste sınıfta ses uzun süre yüksek kalırsa tahtada uyarı çıkar ve kısa bir uyarı sesi çalar.</p>
      <div className="mt-3">
        <Toggle checked={on} disabled={busy || !school.data} onChange={(v) => void save({ boardNoise: v })} label="Gürültü uyarısı açık" description="Atölye, kütüphane gibi yerlerde tahtanın kendi ayarından kapatılabilir." />
      </div>
      {on && (
        <div className="mt-4">
          <div className="mb-1.5 text-sm font-semibold text-slate-700">Hassasiyet</div>
          <Segmented
            value={level}
            onChange={(v) => void save({ boardNoiseLevel: v })}
            options={[
              { value: 'low', label: 'Az' },
              { value: 'mid', label: 'Orta' },
              { value: 'high', label: 'Çok' },
            ]}
          />
          <p className="mt-2 text-xs text-slate-500">Uyarı sık çıkıyorsa hassasiyeti azaltın. Tahtada mikrofon yoksa uyarı çalışmaz.</p>
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500">Ses kaydedilmez ve hiçbir yere gönderilmez; tahta yalnızca anlık ses düzeyini ölçer.</p>
    </Card>
  );
}

/* ---------------- Arıza bildirimi ---------------- */

interface Fault {
  id: string;
  boardId: string;
  boardName: string;
  category: BoardFaultKind;
  note: string | null;
  reportedBy: string | null;
  createdAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
  diagnosis: { checks: BoardFaultChecks; device: BoardDevice; cause: { text: string; hardware: boolean }; at: string | null } | null;
  online: boolean;
  locked: boolean;
  lastSeenAt: string | null;
}

type CheckLevel = 'ok' | 'warn' | 'bad' | 'unknown';

/** Test ayrıntıları: her denetimin sonucu ve düzeyi */
/** Ön panel tuşları (tahta 0.26.0 ve sonrası): aygıt yoksa tuşlar tahtanın kendi devresindedir, yazılımla kapatılamaz */
function panelKeysRow(c: BoardFaultChecks): { label: string; value: string; level: CheckLevel; note?: string }[] {
  if (c.panelKeys === undefined) return [];
  const note = c.panelKeyDevices ?? undefined;
  if (c.panelKeys === null) return [{ label: 'Ön panel tuşları', value: 'Okunamadı', level: 'unknown', note }];
  if (c.panelKeys === 0) return [{ label: 'Ön panel tuşları', value: 'Yazılımla kapatılamıyor', level: 'unknown', note }];
  const pressed = c.panelKeysPressed ?? 0;
  return [{ label: 'Ön panel tuşları', value: pressed > 0 ? `Kilitliyken bugün ${pressed} kez basıldı` : 'Kilitliyken kapatılabiliyor', level: 'ok', note }];
}

function checkRows(c: BoardFaultChecks): { label: string; value: string; level: CheckLevel; note?: string }[] {
  const count = (n: number | null, none: string, some: (n: number) => string) => (n === null ? { value: 'Okunamadı', level: 'unknown' as const } : n === 0 ? { value: none, level: 'bad' as const } : { value: some(n), level: 'ok' as const });
  return [
    { label: 'Dokunmatik', ...count(c.touch, 'Bağlı değil', (n) => (n > 1 ? `${n} aygıt bağlı` : 'Bağlı')) },
    { label: 'Ekran', ...count(c.displays, 'Bağlı ekran yok', (n) => (n > 1 ? `${n} ekran bağlı` : 'Bağlı')) },
    { label: 'Ses', ...(c.audio === 0 ? { value: 'Ses kartı yok', level: 'bad' as const } : c.muted ? { value: 'Ses kapalı', level: 'warn' as const } : c.audio === null ? { value: 'Okunamadı', level: 'unknown' as const } : { value: 'Çalışıyor', level: 'ok' as const }) },
    { label: 'İnternet', ...(c.latencyMs === null ? { value: 'Ölçülemedi', level: 'unknown' as const } : { value: `${c.latencyMs} ms`, level: c.latencyMs > 1500 ? ('warn' as const) : ('ok' as const) }) },
    { label: 'Disk', ...(c.diskFreePct === null ? { value: 'Okunamadı', level: 'unknown' as const } : { value: `%${Math.round(c.diskFreePct)} boş`, level: c.diskFreePct < 5 ? ('warn' as const) : ('ok' as const) }) },
    { label: 'Saat', ...(c.clockOffsetSec === null ? { value: 'Okunamadı', level: 'unknown' as const } : Math.abs(c.clockOffsetSec) >= 120 ? { value: `${Math.round(Math.abs(c.clockOffsetSec) / 60)} dk kaymış`, level: 'warn' as const } : { value: 'Doğru', level: 'ok' as const }) },
    ...panelKeysRow(c),
  ];
}

const LEVEL_DOT: Record<CheckLevel, string> = {
  ok: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  warn: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  bad: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
  unknown: 'bg-slate-100 text-slate-500 dark:bg-white/10 dark:text-slate-400',
};
const LEVEL_MARK: Record<CheckLevel, string> = { ok: '✓', warn: '!', bad: '×', unknown: '?' };

const serviceText = (f: Fault) => {
  const d = f.diagnosis?.device;
  return [d?.model && `Model ${d.model}`, d?.serial && `Seri no ${d.serial}`, d?.os, d?.version && `Okul Yayın ${d.version}`].filter(Boolean).join(' · ');
};

const when = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400_000);
  const time = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(d).replace(':', '.');
  if (d.toDateString() === today.toDateString()) return `bugün ${time}`;
  if (d.toDateString() === yesterday.toDateString()) return `dün ${time}`;
  return new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long' }).format(d);
};

/** Arızalar sekmesi: açık arızalar üstte, son 90 günde giderilenler soluk. Açık arızada tahtanın testi (tasarım B):
 * önce olası neden, sonra servis bilgisi, ayrıntılar katlanır; yeniden başlatma yalnızca kilitli tahtada. */
export function FaultList({ onChanged }: { onChanged: () => void }) {
  const path = useSchoolPath('boards');
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: [schoolId, 'boards', 'faults'], queryFn: () => api<Fault[]>(`${path}/faults`), refetchInterval: (query) => ((query.state.data ?? []).some((f) => !f.resolvedAt && !f.diagnosis && f.online && Date.now() - Date.parse(f.createdAt) < 120_000) ? 5_000 : 60_000) });
  const resolve = async (f: Fault) => {
    setBusy(f.id);
    try {
      await api(`${path}/faults/${f.id}/resolve`, { method: 'POST', body: {} });
      await qc.invalidateQueries({ queryKey: [schoolId, 'boards', 'faults'] });
      onChanged();
      toast.success(`${f.boardName}: giderildi olarak işaretlendi.`);
    } catch (e) {
      toast.error(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(null);
    }
  };
  const restart = async (f: Fault) => {
    if (!(await confirm({ title: `${f.boardName} yeniden başlatılsın mı?`, message: 'Tahta kapanıp yeniden açılır; bu bir iki dakika sürer. Kilitli olduğu için kimsenin çalışması kesilmez.', tone: 'warning', confirmLabel: 'Yeniden başlat', icon: RefreshCw }))) return;
    setBusy(`r:${f.id}`);
    try {
      await api(`${path}/${f.boardId}/restart`, { method: 'POST', body: {} });
      toast.success(`${f.boardName} yeniden başlatılıyor.`);
    } catch (e) {
      toast.error(errorText(e, 'Yeniden başlatılamadı'));
    } finally {
      setBusy(null);
    }
  };
  const copy = async (f: Fault) => {
    try {
      await navigator.clipboard.writeText(`${f.boardName} · ${BOARD_FAULT_LABELS[f.category] ?? f.category}\n${serviceText(f)}`);
      toast.success('Servis bilgisi kopyalandı.');
    } catch {
      toast.error('Kopyalanamadı.');
    }
  };
  if (q.isLoading) return <Spinner />;
  const rows = [...(q.data ?? [])].sort((a, b) => Number(Boolean(a.resolvedAt)) - Number(Boolean(b.resolvedAt)));
  if (!rows.length) {
    return (
      <Card className="p-8">
        <EmptyState icon={<Tool className="size-6" />} title="Arıza yok" description="Öğretmenler tahtadaki arızayı telefondan, tahtanın sayfasındaki “Arıza bildir” ile bildirir." />
      </Card>
    );
  }
  return (
    <Card className="divide-y divide-slate-100 px-4 py-1 dark:divide-white/10">
      {rows.map((f) => {
        const checks = f.diagnosis ? checkRows(f.diagnosis.checks) : [];
        const tally = (l: CheckLevel) => checks.filter((c) => c.level === l).length;
        const summary = [tally('bad') && `${tally('bad')} sorun`, tally('warn') && `${tally('warn')} uyarı`, tally('ok') && `${tally('ok')} normal`].filter(Boolean).join(', ');
        const service = serviceText(f);
        return (
          <div key={f.id} className={clsx('py-3', f.resolvedAt && 'opacity-55')}>
            <div className="flex items-center gap-3">
              <span className={clsx('flex size-10 shrink-0 items-center justify-center rounded-full', f.resolvedAt ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300')}>
                <Tool className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-extrabold">
                  {f.boardName} · {BOARD_FAULT_LABELS[f.category] ?? f.category}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {f.resolvedAt
                    ? `Giderildi · ${when(f.resolvedAt)}${f.resolvedBy ? ` · ${f.resolvedBy}` : ''}`
                    : `${f.reportedBy ? `${f.reportedBy} bildirdi` : 'Bildirildi'} · ${when(f.createdAt)}${f.note ? ` · “${f.note}”` : ''}`}
                </div>
              </div>
              {!f.resolvedAt && (
                <div className="flex shrink-0 items-center gap-2">
                  {f.online && f.locked && (
                    <Button variant="secondary" size="sm" loading={busy === `r:${f.id}`} disabled={Boolean(busy)} onClick={() => void restart(f)}>
                      Yeniden başlat
                    </Button>
                  )}
                  <Button variant="secondary" size="sm" loading={busy === f.id} disabled={Boolean(busy)} onClick={() => void resolve(f)}>
                    Giderildi
                  </Button>
                </div>
              )}
            </div>
            {!f.resolvedAt && (
              <div className="mt-3 space-y-2 sm:pl-13">
                {f.diagnosis ? (
                  <>
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                      <div className="font-extrabold">Olası neden</div>
                      <div className="mt-0.5">{f.diagnosis.cause.text}</div>
                    </div>
                    {service && (
                      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 dark:border-white/10">
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-extrabold">Servis bilgisi</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">{service}</div>
                        </div>
                        <Button variant="secondary" size="sm" onClick={() => void copy(f)}>
                          <Copy className="size-4" /> Servis bilgisini kopyala
                        </Button>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => setOpen(open === f.id ? null : f.id)}
                      aria-expanded={open === f.id}
                      className="flex w-full items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-left text-xs dark:border-white/10"
                    >
                      <span className="font-extrabold">Test ayrıntıları</span>
                      <span className="flex-1 text-slate-500 dark:text-slate-400">· {summary}</span>
                      <ChevronDown className={clsx('size-4 transition-transform', open === f.id && 'rotate-180')} />
                    </button>
                    {open === f.id && (
                      <div className="grid gap-1.5 rounded-xl border border-slate-200 px-3 py-2.5 sm:grid-cols-2 dark:border-white/10">
                        {checks.map((c) => (
                          <div key={c.label} className="flex items-center gap-2 text-xs" title={c.note}>
                            <span className={clsx('flex size-5 items-center justify-center rounded-full text-2xs font-extrabold', LEVEL_DOT[c.level])}>{LEVEL_MARK[c.level]}</span>
                            <span className="font-bold">{c.label}</span>
                            <span className="text-slate-500 dark:text-slate-400">{c.value}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-500 dark:border-white/10 dark:text-slate-400">
                    {f.online && Date.now() - Date.parse(f.createdAt) < 120_000
                      ? 'Tahta kendini test ediyor…'
                      : f.online
                        ? 'Bildirim geldiğinde tahta kapalıydı, test yapılamadı.'
                      : `Tahtaya ulaşılamadı, test yapılamadı.${f.lastSeenAt ? ` Tahta en son ${when(f.lastSeenAt)} görüldü.` : ''}`}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </Card>
  );
}

interface MemberRow {
  userId: string;
  fullName: string;
  role: string;
  permissions: string[];
}

/** Akıllı Tahtalar › Ayarlar › Arıza ve nöbet: sorumlular yalnızca gösterilir; seçimi Genel Ayarlar'da yapılır */
export function FaultContactsCard() {
  const school = useSchool();
  const path = useSchoolPath();
  const { schoolId, can } = useAuth();
  const members = useQuery({ queryKey: [schoolId, 'members'], queryFn: () => api<MemberRow[]>(`${path}/members`) });
  const ids = school.data?.settings.boardFaultContacts ?? [];
  const nameOf = new Map((members.data ?? []).map((m) => [m.userId, m.fullName]));
  return (
    <Card className="p-5">
      <h2 className="text-base font-bold">Tahta sorumluları</h2>
      <p className="mt-0.5 text-xs text-slate-500">Tahta arızaları sorumlulara gider. Sorumlu seçilmezse müdür ve müdür yardımcılarına gider. Sorumlular Genel Ayarlar › Görev dağılımı sekmesinde seçilir.</p>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {ids.length === 0 && <span className="text-sm text-slate-500">Sorumlu seçilmemiş.</span>}
        {ids.map((id) => (
          <span key={id} className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700 dark:bg-white/10 dark:text-slate-200">
            {nameOf.get(id) ?? '…'}
          </span>
        ))}
      </div>
      {can('settings.manage') && <SettingsLink tab="gorev" label="Sorumluları seç" className="mt-3" />}
    </Card>
  );
}

/** Genel Ayarlar › Görev dağılımı › Görevlendirmeler: akıllı tahta sorumluları (en çok 20).
 *  Sorumlu tahtaları tam yönetir: arıza bildirimini alır, bütün tahtaları görür, uzaktan açar ve kilitler, tahta ayarlarını değiştirir. */
export function BoardManagersRow() {
  const school = useSchool();
  const path = useSchoolPath();
  const { schoolId } = useAuth();
  const [open, setOpen] = useState(false);
  const members = useQuery({ queryKey: [schoolId, 'members'], queryFn: () => api<MemberRow[]>(`${path}/members`) });
  const ids = school.data?.settings.boardFaultContacts ?? [];
  const nameOf = new Map((members.data ?? []).map((m) => [m.userId, m.fullName]));
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-ink">Akıllı tahta sorumluları</div>
        <p className="text-sm text-slate-500">Tahta arızalarını alır, bütün tahtaları görür, uzaktan açıp kilitler ve tahta ayarlarını değiştirir. Seçilmezse arızalar müdür ve müdür yardımcılarına gider.</p>
        {ids.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {ids.map((id) => (
              <span key={id} className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700 dark:bg-white/10 dark:text-slate-200">
                {nameOf.get(id) ?? '…'}
              </span>
            ))}
          </div>
        )}
      </div>
      <Button size="sm" variant="secondary" disabled={!school.data} onClick={() => setOpen(true)}>
        Düzenle
      </Button>
      {open && <BoardManagersDialog members={members.data ?? []} current={ids} onClose={() => setOpen(false)} />}
    </div>
  );
}

function BoardManagersDialog({ members, current, onClose }: { members: MemberRow[]; current: string[]; onClose: () => void }) {
  const path = useSchoolPath();
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [picked, setPicked] = useState<string[]>(current);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const needle = q.trim().toLocaleLowerCase('tr-TR');
  const sorted = [...members].sort((a, b) => a.fullName.localeCompare(b.fullName, 'tr'));
  const match = (m: MemberRow) => !needle || m.fullName.toLocaleLowerCase('tr-TR').includes(needle);
  const admins = sorted.filter((m) => (m.role === 'owner' || m.role === 'admin') && match(m));
  const teachers = sorted.filter((m) => m.role !== 'owner' && m.role !== 'admin' && match(m));
  const full = picked.length >= 20;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const save = async () => {
    setBusy(true);
    try {
      const data = await api<School>(path, { method: 'PATCH', body: { settings: { boardFaultContacts: picked } satisfies Partial<SchoolSettings> } });
      qc.setQueryData([schoolId, 'school'], data);
      toast.success('Tahta sorumluları kaydedildi');
      onClose();
    } catch (e) {
      toast.error(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(false);
    }
  };
  const group = (title: string, list: MemberRow[]) => (
    <section>
      <h3 className="mb-1 text-xs font-bold tracking-wide text-slate-500 uppercase">{title}</h3>
      {list.length === 0 ? (
        <p className="px-2 py-2 text-sm text-slate-400">{needle ? 'Aramaya uyan kişi yok.' : 'Kimse yok.'}</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200 dark:divide-white/10 dark:ring-white/10">
          {list.map((m) => {
            const on = picked.includes(m.userId);
            return (
              <li key={m.userId}>
                <label className={clsx('flex cursor-pointer items-center gap-3 px-3 py-2 text-sm', !on && full && 'cursor-not-allowed opacity-50')}>
                  <input type="checkbox" className="size-4 accent-brand-600" checked={on} disabled={!on && full} onChange={() => toggle(m.userId)} />
                  <span className="min-w-0 flex-1 truncate font-semibold">{m.fullName}</span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="Akıllı tahta sorumluları"
      description="İdarecilerden ve öğretmenlerden istediğiniz kadar kişi seçebilirsiniz (en çok 20). Seçilen kişi tahtaları tam yönetir; okulun diğer ayarlarını değiştiremez."
      footer={
        <>
          <span className="mr-auto text-sm text-slate-500">{picked.length} kişi seçili</span>
          <Button variant="secondary" onClick={onClose}>
            Vazgeç
          </Button>
          <Button loading={busy} onClick={() => void save()}>
            Kaydet
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ad ara" aria-label="Kişi ara" className="pl-9" />
        </div>
        {group('İdareciler', admins)}
        {group('Öğretmenler', teachers)}
      </div>
    </Modal>
  );
}

/** Ayarlar: başka biri açınca tarayıcı hesaplarının kapatılması */
export function CleanSessionsCard() {
  const school = useSchool();
  const path = useSchoolPath();
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const on = school.data?.settings.boardCleanSessions ?? true;
  const save = async (v: boolean) => {
    setBusy(true);
    try {
      const data = await api<School>(path, { method: 'PATCH', body: { settings: { boardCleanSessions: v } } });
      qc.setQueryData([schoolId, 'school'], data);
      toast.success('Kaydedildi');
    } catch (e) {
      toast.error(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="p-5">
      <h2 className="text-base font-bold">Tarayıcı hesapları</h2>
      <div className="mt-3">
        <Toggle
          checked={on}
          disabled={busy || !school.data}
          onChange={(v) => void save(v)}
          label="Başka öğretmen açınca hesapları kapat"
          description="Tahtayı önceki öğretmenden başka biri açınca ve gün sonunda tarayıcıdaki hesaplar (EBA, e-posta vb.), kayıtlı şifreler ve geçmiş silinir. Aynı öğretmen sonraki derste açarsa hiçbir şey silinmez. Yer imleri kalır."
        />
      </div>
    </Card>
  );
}

/** Okul ayarını kaydeder (tahta ayar kartları) */
function useSaveSettings() {
  const path = useSchoolPath();
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const save = async (settings: Partial<SchoolSettings>) => {
    setBusy(true);
    try {
      const data = await api<School>(path, { method: 'PATCH', body: { settings } });
      qc.setQueryData([schoolId, 'school'], data);
      toast.success('Kaydedildi');
    } catch (e) {
      toast.error(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(false);
    }
  };
  return { busy, save };
}

/* ---------------- Parmak iziyle açma (tasarım 4B) ---------------- */

export function BioUnlockCard() {
  const school = useSchool();
  const { busy, save } = useSaveSettings();
  return (
    <Card className="p-5">
      <h2 className="text-base font-bold">Parmak iziyle açma</h2>
      <div className="mt-3">
        <Toggle
          checked={school.data?.settings.boardBioUnlock ?? true}
          disabled={busy || !school.data}
          onChange={(v) => void save({ boardBioUnlock: v })}
          label="Öğretmen kendi dersinde parmak iziyle açsın"
          description="Öğretmen, şu an dersi olan (ya da derse görevlendirildiği) sınıfın tahtasını telefonda Tahtam ekranından parmak izi ya da yüz tanımayla açar; karekod okutmaz. Başka sınıfın tahtası ve teneffüs için karekod gerekir. Kayıtlarda “parmak izi” yazar."
        />
      </div>
    </Card>
  );
}

/* ---------------- Kilit ekranı arka planı (tasarım 3B) ---------------- */

type LockTheme = SchoolSettings['boardLockTheme'];

/** Tahtadaki renklerle aynı (tahta/planner.py LOCK_THEMES) */
const LOCK_THEMES: { key: Exclude<LockTheme, 'image'>; label: string; css: string }[] = [
  { key: 'teal', label: 'Gece', css: 'radial-gradient(circle at 10% 0%, rgb(19 64 107), rgb(11 26 46) 45%, rgb(8 17 29))' },
  { key: 'purple', label: 'Mor', css: 'radial-gradient(circle at 10% 0%, rgb(77 36 112), rgb(33 15 54) 45%, rgb(18 10 31))' },
  { key: 'blue', label: 'Mavi', css: 'radial-gradient(circle at 10% 0%, rgb(26 77 168), rgb(13 31 71) 45%, rgb(8 15 38))' },
  { key: 'brown', label: 'Kahve', css: 'radial-gradient(circle at 10% 0%, rgb(107 61 28), rgb(46 26 13) 45%, rgb(23 13 8))' },
  { key: 'gray', label: 'Gri', css: 'radial-gradient(circle at 10% 0%, rgb(69 77 87), rgb(28 31 36) 45%, rgb(15 18 20))' },
];
const LOCK_DIM: Record<number, number> = { 1: 0.3, 2: 0.45, 3: 0.6, 4: 0.75 };

export function LockLookCard() {
  const school = useSchool();
  const { busy, save } = useSaveSettings();
  const st = school.data?.settings;
  const img = st?.boardLockImageUrl ?? null;
  const theme: LockTheme = st?.boardLockTheme === 'image' && !img ? 'teal' : (st?.boardLockTheme ?? 'teal');
  const dim = st?.boardLockDim ?? 3;
  const [picking, setPicking] = useState(false);
  const imageMode = theme === 'image' || picking;
  const bg = theme === 'image' && img ? `url("${img}") center / cover` : (LOCK_THEMES.find((x) => x.key === theme) ?? LOCK_THEMES[0]!).css;
  return (
    <Card className="p-5">
      <h2 className="text-base font-bold">Kilit ekranı arka planı</h2>
      <p className="mt-0.5 text-xs text-slate-500">Bütün tahtaların kilit ekranında görünür. Sınav, acil durum ve kurulum ekranları değişmez.</p>
      <div className="mt-3 grid gap-4 sm:grid-cols-[minmax(0,1fr)_14rem]">
        <div>
          <div className="flex flex-wrap gap-2">
            {LOCK_THEMES.map((t) => (
              <button
                key={t.key}
                type="button"
                disabled={busy || !school.data}
                onClick={() => {
                  setPicking(false);
                  void save({ boardLockTheme: t.key });
                }}
                aria-pressed={theme === t.key && !picking}
                className={clsx('flex w-16 flex-col items-center gap-1 rounded-xl p-1 text-2xs font-semibold', theme === t.key && !picking ? 'ring-2 ring-brand-500' : 'ring-1 ring-slate-200 hover:ring-slate-300 dark:ring-white/10')}
              >
                <span className="block h-9 w-full rounded-lg" style={{ background: t.css }} />
                {t.label}
              </button>
            ))}
            <button
              type="button"
              disabled={busy || !school.data}
              onClick={() => (img ? void save({ boardLockTheme: 'image' }) : setPicking(true))}
              aria-pressed={imageMode}
              className={clsx('flex w-16 flex-col items-center gap-1 rounded-xl p-1 text-2xs font-semibold', imageMode ? 'ring-2 ring-brand-500' : 'ring-1 ring-slate-200 hover:ring-slate-300 dark:ring-white/10')}
            >
              <span className="grid h-9 w-full place-items-center rounded-lg bg-slate-100 text-slate-500 dark:bg-white/10" style={img ? { background: `url("${img}") center / cover` } : undefined}>
                {img ? '' : '+'}
              </span>
              Görsel
            </button>
          </div>
          {img && !imageMode && (
            <div className="mt-3">
              <Button
                variant="delete"
                size="sm"
                onClick={async () => {
                  if (await confirm({ title: 'Okul görseli kaldırılsın mı?', message: 'Görsel listeden silinir. İsterseniz sonra yeniden yükleyebilirsiniz.', tone: 'danger', confirmLabel: 'Kaldır' })) void save({ boardLockImageUrl: null });
                }}
              >
                Okul görselini kaldır
              </Button>
            </div>
          )}
          {imageMode && (
            <div className="mt-4 grid gap-3">
              <ImageUpload
                value={img}
                onChange={(url) => void save(url ? { boardLockTheme: 'image', boardLockImageUrl: url } : { boardLockTheme: 'teal', boardLockImageUrl: null })}
                hint="Yatay, en az 1920 × 1080 · PNG, JPG veya WEBP · en fazla 10 MB"
              />
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-amber-200">
                Görselde öğrenci yüzü ya da adı olmasın (KVKK). Okulun binası, bahçesi ya da logosu uygundur.
              </p>
              <div>
                <div className="text-xs font-semibold text-slate-600">Koyulaştırma</div>
                <p className="text-xs text-slate-500">Saat ve yazılar her görselde okunsun diye görsel koyulaştırılır.</p>
                <div className="mt-2 flex gap-1.5" role="radiogroup" aria-label="Koyulaştırma">
                  {[1, 2, 3, 4].map((n) => (
                    <button
                      key={n}
                      type="button"
                      role="radio"
                      aria-checked={dim === n}
                      aria-label={['Az', 'Orta', 'Çok', 'En çok'][n - 1]}
                      disabled={busy || !school.data}
                      onClick={() => void save({ boardLockDim: n })}
                      className={clsx('flex gap-0.5 rounded-lg px-2.5 py-2', dim === n ? 'bg-ink text-surface' : 'bg-slate-100 text-slate-500 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10')}
                    >
                      {[1, 2, 3, 4].map((d) => (
                        <span key={d} className={clsx('size-1.5 rounded-full bg-current', d > n && 'opacity-25')} />
                      ))}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
        <div>
          <div className="text-xs font-semibold text-slate-600">Önizleme</div>
          <div className="relative mt-1.5 aspect-video overflow-hidden rounded-xl ring-1 ring-slate-200 dark:ring-white/10" style={{ background: bg }}>
            {theme === 'image' && img && <span className="absolute inset-0" style={{ background: `rgb(0 0 0 / ${LOCK_DIM[dim] ?? 0.6})` }} />}
            <span className="absolute top-2 left-2.5 text-[9px] font-extrabold tracking-wide text-white/90">OKUL ADI</span>
            <span className="absolute top-1.5 right-2.5 text-sm font-extrabold text-white">10:24</span>
            <span className="absolute bottom-2.5 left-2.5 size-8 rounded bg-white" />
            <span className="absolute bottom-3 left-12 text-[9px] font-bold text-white/85">Karekodu okutun</span>
          </div>
        </div>
      </div>
    </Card>
  );
}

/* ---------------- Kilit ekranında pano bilgileri (tasarım C) ---------------- */

type PanoSettings = SchoolSettings['boardPano'];
const PANO_DEFAULT: PanoSettings = { on: true, announcements: true, ticker: true, duty: true, exams: true };
const PANO_PARTS: { key: Exclude<keyof PanoSettings, 'on'>; label: string; description: string }[] = [
  { key: 'announcements', label: 'Duyurular', description: '“Akıllı tahtalarda göster” seçilen duyurular, görselleriyle.' },
  { key: 'ticker', label: 'Kayan yazı', description: 'Panodaki kayan yazı metni.' },
  { key: 'duty', label: 'Nöbetçiler', description: 'Tahtanın katı başta. Atölye ve laboratuvarda gösterilmez.' },
  { key: 'exams', label: 'Yaklaşan sınavlar', description: 'Yalnızca o sınıfın önümüzdeki 7 gündeki sınavları.' },
];

export function LockPanoCard() {
  const school = useSchool();
  const { busy, save } = useSaveSettings();
  const cur: PanoSettings = { ...PANO_DEFAULT, ...(school.data?.settings.boardPano ?? {}) };
  const set = (patch: Partial<PanoSettings>) => void save({ boardPano: { ...cur, ...patch } });
  const theme = LOCK_THEMES.find((x) => x.key === school.data?.settings.boardLockTheme) ?? LOCK_THEMES[0]!;
  const cards = cur.on && (cur.duty || cur.exams);
  return (
    <Card className="p-5">
      <h2 className="text-base font-bold">Pano bilgileri</h2>
      <p className="mt-0.5 text-xs text-slate-500">Teneffüste ve ders dışında kilit ekranı panodaki bilgileri gösterir. Derste kilit ekranı değişmez.</p>
      <div className="mt-3 grid gap-4 sm:grid-cols-[minmax(0,1fr)_14rem]">
        <div className="grid gap-3">
          <Toggle
            checked={cur.on}
            disabled={busy || !school.data}
            onChange={(v) => set({ on: v })}
            label="Pano bilgilerini göster"
            description="Kapalıyken kilit ekranı eskisi gibidir. Tek bir tahtada kapatmak için tahtanın kendi ayarını kullanın."
          />
          {cur.on && (
            <div className="grid gap-3 border-t border-slate-100 pt-3 dark:border-white/10">
              {PANO_PARTS.map((p) => (
                <Toggle key={p.key} checked={cur[p.key]} disabled={busy || !school.data} onChange={(v) => set({ [p.key]: v })} label={p.label} description={p.description} />
              ))}
            </div>
          )}
        </div>
        <div>
          <div className="text-xs font-semibold text-slate-600">Önizleme (teneffüs)</div>
          <div className="relative mt-1.5 aspect-video overflow-hidden rounded-xl ring-1 ring-slate-200 dark:ring-white/10" style={{ background: theme.css }} aria-hidden>
            <span className="absolute top-[6%] left-[4%] text-[8px] font-extrabold tracking-wide text-white/90">OKUL ADI</span>
            <span className="absolute top-[3%] right-[4%] text-xs font-extrabold text-white">10:44</span>
            <span className="absolute top-[22%] right-[3%] bottom-[6%] w-[27%] rounded-md bg-white/10 ring-1 ring-white/15">
              <span className="absolute top-[8%] left-1/2 size-8 -translate-x-1/2 rounded bg-white" />
            </span>
            {cur.on ? (
              <>
                <span className="absolute top-[21%] left-[3%] h-[9%] w-[64%] rounded bg-white/10 ring-1 ring-white/15" />
                <span className={clsx('absolute top-[33%] left-[3%] w-[64%] rounded bg-white/10 ring-1 ring-white/15', cards ? (cur.ticker ? 'h-[33%]' : 'h-[40%]') : cur.ticker ? 'h-[50%]' : 'h-[59%]')}>
                  <span className="absolute top-[14%] left-[5%] text-[7px] font-bold text-emerald-300">{cur.announcements ? 'DUYURU' : 'BUGÜNKÜ DERSLER'}</span>
                  {cur.announcements && <span className="absolute top-[12%] right-[4%] bottom-[12%] w-[34%] rounded bg-gradient-to-br from-sky-500/70 to-violet-500/70" />}
                </span>
                {cards && (
                  <span className={clsx('absolute left-[3%] flex h-[16%] w-[64%] gap-[3%]', cur.ticker ? 'top-[69%]' : 'top-[76%]')}>
                    {cur.duty && <span className="flex-1 rounded bg-white/10 px-1 pt-0.5 text-[6px] font-bold text-sky-300 ring-1 ring-white/15">NÖBETÇİLER</span>}
                    {cur.exams && <span className="flex-1 rounded bg-white/10 px-1 pt-0.5 text-[6px] font-bold text-orange-300 ring-1 ring-white/15">SINAVLAR</span>}
                  </span>
                )}
                {cur.ticker && <span className="absolute bottom-[6%] left-[3%] h-[8%] w-[64%] rounded-full bg-black/30 ring-1 ring-white/15" />}
              </>
            ) : (
              <>
                <span className="absolute top-[28%] left-[4%] size-[22%] rounded-full border-4 border-white/15 border-t-amber-400" />
                <span className="absolute top-[63%] left-[3%] h-[31%] w-[64%] rounded bg-white/10 ring-1 ring-white/15" />
              </>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}

/* ---------------- Ön panel tuşları ---------------- */

export function PanelKeysCard() {
  const school = useSchool();
  const { busy, save } = useSaveSettings();
  return (
    <Card className="p-5">
      <h2 className="text-base font-bold">Tuşlar ve klavye</h2>
      <div className="mt-3">
        <Toggle
          checked={school.data?.settings.boardPanelKeysLock ?? true}
          disabled={busy || !school.data}
          onChange={(v) => void save({ boardPanelKeysLock: v })}
          label="Kilitliyken tuşları ve klavyeyi kapat"
          description="Tahta kilitliyken ön paneldeki ses, parlaklık ve kaynak tuşları, uyku düğmesi ve klavye çalışmaz; tahta açılınca yeniden çalışır. Güç düğmesi ve dokunmatik ekran her zaman çalışır (internetsiz kod dokunarak girilir). Sınav sayacı açıkken kapatılmaz. Bazı tahtalarda panel tuşları tahtanın kendi devresine bağlıdır ve yazılımla kapatılamaz; arıza testinde görünür."
        />
      </div>
    </Card>
  );
}

/* ---------------- USB bellek ---------------- */

const USB_OPTIONS: { value: SchoolSettings['boardUsb']; title: string; text: string }[] = [
  { value: 'locked', title: 'Kilitliyken engelle', text: 'Tahta açılınca öğretmen belleği kullanır.' },
  { value: 'always', title: 'Her zaman engelle', text: 'Yalnızca idare açtığında bellek kullanılır.' },
  { value: 'off', title: 'Engelleme', text: 'Bellek her zaman kullanılır.' },
];

export function UsbCard() {
  const school = useSchool();
  const path = useSchoolPath();
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const value = school.data?.settings.boardUsb ?? 'locked';
  const choose = async (v: SchoolSettings['boardUsb']) => {
    if (v === value || busy) return;
    setBusy(true);
    try {
      const data = await api<School>(path, { method: 'PATCH', body: { settings: { boardUsb: v } } });
      qc.setQueryData([schoolId, 'school'], data);
      toast.success('Kaydedildi');
    } catch (e) {
      toast.error(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="p-5">
      <h2 className="text-base font-bold">USB bellek</h2>
      <p className="mt-0.5 text-xs text-slate-500">Yalnızca bellek engellenir; dokunmatik ekran, klavye ve fare etkilenmez.</p>
      <div className="mt-3 space-y-2" role="radiogroup" aria-label="USB bellek">
        {USB_OPTIONS.map((o) => {
          const on = value === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={busy || !school.data}
              onClick={() => void choose(o.value)}
              className={clsx('flex w-full gap-3 rounded-xl border p-3 text-left transition-colors', on ? 'border-brand-600 bg-brand-50' : 'border-slate-200 hover:border-slate-400')}
            >
              <span className={clsx('mt-0.5 size-4 shrink-0 rounded-full', on ? 'border-[5px] border-brand-600' : 'border-2 border-slate-400')} />
              <span>
                <span className="block text-sm font-bold">{o.title}</span>
                <span className="block text-xs text-slate-500">{o.text}</span>
              </span>
            </button>
          );
        })}
      </div>
    </Card>
  );
}

/* ---------------- Kullanım raporu ---------------- */

interface Report {
  from: string;
  to: string;
  openShare: number | null;
  opens: number;
  boards: { id: string; name: string; lessonMin: number; openMin: number; share: number | null; opens: number }[];
  heat: { weekday: number; periodNo: number; share: number | null }[];
  periods: number[];
}

const DAYS = ['', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum'];
const isoDaysAgo = (n: number) => new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10);
const yearStart = () => {
  const d = new Date();
  return `${d.getMonth() >= 8 ? d.getFullYear() : d.getFullYear() - 1}-09-01`;
};

/** Isı haritası rengi: açık oranı arttıkça koyulaşır (tema tokenlarıyla, iki temada da okunur) */
const heatCls = (share: number | null) =>
  share === null ? 'bg-slate-50' : share >= 75 ? 'bg-brand-700 text-white' : share >= 50 ? 'bg-brand-500 text-white' : share >= 25 ? 'bg-brand-200' : share > 0 ? 'bg-brand-50' : 'bg-slate-100';

export function UsageReport() {
  const path = useSchoolPath('boards');
  const { schoolId } = useAuth();
  const [range, setRange] = useState<'30' | 'year'>('30');
  const from = range === '30' ? isoDaysAgo(29) : yearStart();
  const q = useQuery({ queryKey: [schoolId, 'boards', 'report', from], queryFn: () => api<Report>(`${path}/report?from=${from}`) });
  const r = q.data;
  const unused = r?.boards.filter((b) => b.lessonMin > 0 && b.openMin === 0).length ?? 0;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          value={range}
          onChange={setRange}
          options={[
            { value: '30', label: 'Son 30 gün' },
            { value: 'year', label: 'Bu öğretim yılı' },
          ]}
        />
        <div className="flex-1" />
        <Button variant="secondary" icon={<FileSpreadsheet className="size-4" />} onClick={() => void downloadFile(`${path}/report.xlsx?from=${from}`, 'tahta-kullanimi.xlsx')}>
          Excel indir
        </Button>
      </div>
      {!r ? (
        <Spinner />
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3">
            <Tile n={r.openShare === null ? '—' : `%${r.openShare}`} label="derslerde açık" cls="bg-emerald-50 text-emerald-900 ring-1 ring-emerald-200" />
            <Tile n={String(r.opens)} label="açılma" cls="bg-slate-100 text-slate-800" />
            <Tile n={String(unused)} label="hiç açılmayan" cls="bg-orange-50 text-orange-900 ring-1 ring-orange-200" />
          </div>
          <Card className="p-5">
            <h2 className="text-base font-bold">Tahta tahta</h2>
            <p className="mt-0.5 text-xs text-slate-500">Derslerin yüzde kaçında tahtanın açık olduğu. Öğretmen adı içermez.</p>
            <div className="mt-3 space-y-2">
              {r.boards.map((b) => (
                <div key={b.id} className="flex items-center gap-3 text-sm">
                  <span className="w-40 shrink-0 truncate font-bold">{b.name}</span>
                  <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-brand-600" style={{ width: `${b.share ?? 0}%` }} />
                  </div>
                  <span className="w-28 shrink-0 text-right text-xs text-slate-500 tabular-nums">{b.share === null ? 'veri yok' : `%${b.share} · ${b.opens} açılma`}</span>
                </div>
              ))}
              {!r.boards.length && <p className="text-sm text-slate-500">Henüz tahta yok.</p>}
            </div>
          </Card>
          {r.periods.length > 0 && (
            <Card className="p-5">
              <h2 className="text-base font-bold">Gün ve ders saatine göre</h2>
              <p className="mt-0.5 text-xs text-slate-500">Koyu kutu: o saatte tahtaların çoğu açık. Kutunun üstüne gelince oran görünür.</p>
              <div className="mt-3 overflow-x-auto">
                <table className="border-separate border-spacing-1 text-xs">
                  <thead>
                    <tr>
                      <th />
                      {r.periods.map((p) => (
                        <th key={p} className="px-1 font-semibold text-slate-500">
                          {p}. ders
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[1, 2, 3, 4, 5].map((d) => (
                      <tr key={d}>
                        <td className="pr-2 font-semibold text-slate-500">{DAYS[d]}</td>
                        {r.periods.map((p) => {
                          const share = r.heat.find((h) => h.weekday === d && h.periodNo === p)?.share ?? null;
                          return (
                            <td key={p} title={share === null ? 'Veri yok' : `%${share}`} className={clsx('h-7 w-14 rounded-md text-center font-bold tabular-nums', heatCls(share))}>
                              {share === null ? '' : share}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          <p className="text-xs text-slate-500">Kimin açtığını gösteren kayıtlar 30 gün sonra silinir; bu rapor kişi bilgisi içermeyen günlük özetten hesaplanır ve öğretim yılı boyunca saklanır.</p>
        </>
      )}
    </div>
  );
}

function Tile({ n, label, cls }: { n: string; label: string; cls: string }) {
  return (
    <div className={clsx('rounded-2xl px-4 py-3', cls)}>
      <div className="text-2xl font-extrabold tabular-nums">{n}</div>
      <div className="text-xs font-bold">{label}</div>
    </div>
  );
}

/* ---------------- Güncelleme kanalı ---------------- */

const CHANNEL_OPTIONS: { value: SchoolSettings['boardChannel']; title: string; text: string }[] = [
  { value: 'stable', title: 'Kararlı', text: 'Yeni sürüm önce deneme kanalında birkaç gün denenir. Sorun çıkmazsa bütün tahtalara kendiliğinden gelir.' },
  { value: 'beta', title: 'Deneme', text: 'Yeni sürüm yayımlanır yayımlanmaz gelir. Yeni özellikler önce bu tahtalarda görülür; sorun çıkabilir.' },
];

export function ChannelCard() {
  const school = useSchool();
  const path = useSchoolPath();
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const value = school.data?.settings.boardChannel ?? 'stable';
  const choose = async (v: SchoolSettings['boardChannel']) => {
    if (v === value || busy) return;
    setBusy(true);
    try {
      const data = await api<School>(path, { method: 'PATCH', body: { settings: { boardChannel: v } } });
      qc.setQueryData([schoolId, 'school'], data);
      void qc.invalidateQueries({ queryKey: [schoolId, 'boards'] });
      toast.success('Kaydedildi');
    } catch (e) {
      toast.error(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="p-5">
      <h2 className="text-base font-bold">Güncelleme kanalı</h2>
      <p className="mt-0.5 text-xs text-slate-500">Okulun bütün tahtaları ve sonradan eklenenler bu kanaldan güncellenir.</p>
      <div className="mt-3 space-y-2" role="radiogroup" aria-label="Güncelleme kanalı">
        {CHANNEL_OPTIONS.map((o) => {
          const on = value === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={busy || !school.data}
              onClick={() => void choose(o.value)}
              className={clsx('flex w-full gap-3 rounded-xl border p-3 text-left transition-colors', on ? 'border-brand-600 bg-brand-50' : 'border-slate-200 hover:border-slate-400')}
            >
              <span className={clsx('mt-0.5 size-4 shrink-0 rounded-full', on ? 'border-[5px] border-brand-600' : 'border-2 border-slate-400')} />
              <span>
                <span className="block text-sm font-bold">{o.title}</span>
                <span className="block text-xs text-slate-500">{o.text}</span>
              </span>
            </button>
          );
        })}
      </div>
    </Card>
  );
}
