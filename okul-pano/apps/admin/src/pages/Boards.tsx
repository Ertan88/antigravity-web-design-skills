import { errorText, type SchoolSettings } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useMemo, useState } from 'react';
import { confirm } from '../components/confirm.tsx';
import { Copy, KeyRound, Lock, LockOpen, Plus, Presentation, RefreshCw } from '../components/icons.tsx';
import { useToast } from '../components/Toast.tsx';
import { Alert, Badge, Button, Card, DeleteButton, EmptyState, Field, Input, Modal, PageHeader, Segmented, Select, Spinner, Toggle } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useList, useSchool, useSchoolPath, type ClassGroup, type School } from '../lib/data.ts';
import { formatDateTime, timeAgo } from '../lib/format.ts';

/*
 * Akıllı tahtalar (Pardus ETAP tahta kilidi): eşleştirme, derslik ve kat, teneffüste açık istisnası, güncelleme
 * kanalı, anlık durum, uzaktan aç / kilitle, kayıtlar (idare, 30 gün). Kurallar ve kurulum: docs/tahta-kilidi.md,
 * docs/tahta-kurulum.md.
 */

interface Board {
  id: string;
  name: string;
  classGroupId: string | null;
  className: string | null;
  floor: string | null;
  breakExempt: boolean;
  channel: 'stable' | 'beta';
  paired: boolean;
  online: boolean;
  lastSeenAt: string | null;
  agentVersion: string | null;
  health: Record<string, unknown> | null;
  unlocked: { until: string; by: string | null } | null;
  exam: { title: string | null; until: string; by: string | null } | null;
}

interface BoardEvent {
  id: string;
  boardId: string;
  action: string;
  via: string | null;
  note: string | null;
  at: string;
  userName: string | null;
}

const INSTALL = 'wget -O /tmp/okulyayin-tahta.deb https://github.com/Ertan88/antigravity-web-design-skills/releases/download/okul-pano-tahta/okulyayin-tahta.deb && sudo apt install -y /tmp/okulyayin-tahta.deb';

const ACTION: Record<string, string> = {
  unlock: 'Açtı',
  lock: 'Kilitledi',
  extend: '5 dk uzattı',
  'offline-unlock': 'İnternetsiz kodla açıldı',
  tamper: 'Kurcalama',
  'auto-lock': 'Zil ile kilitlendi',
  'exam-start': 'Sınav sayacını başlattı',
  'exam-stop': 'Sınavı bitirdi',
  file: 'Dosya gönderdi',
};
const VIA: Record<string, string> = { lesson: 'dersin öğretmeni', cover: 'görevlendirilen', duty: 'nöbetçi', admin: 'idare', shared: 'ortak derslik', teacher: 'öğretmen, karekodla' };

const hhmm = (iso: string) => new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

function status(b: Board): { label: string; cls: string } {
  // Panelin renk tokenları koyu temada kendiliğinden ters döner (index.css); ayrıca dark: rengi verilmez
  if (!b.paired) return { label: 'Eşleşme bekliyor', cls: 'bg-slate-100 text-slate-600' };
  if (b.exam) return { label: `Sınav · ${hhmm(b.exam.until)}'e kadar`, cls: 'bg-amber-50 text-amber-900 ring-1 ring-amber-200' };
  if (b.unlocked) return { label: `Açık · ${hhmm(b.unlocked.until)}'e kadar`, cls: 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200' };
  if (!b.online) return { label: 'Çevrimdışı', cls: 'bg-amber-50 text-amber-900 ring-1 ring-amber-200' };
  return { label: 'Kilitli', cls: 'bg-slate-100 text-slate-700 ring-1 ring-slate-200 dark:ring-white/10' };
}

function BoardForm({
  value,
  onChange,
  classes,
}: {
  value: { name: string; classGroupId: string; floor: string; breakExempt: boolean; channel: 'stable' | 'beta' };
  onChange: (v: typeof value) => void;
  classes: ClassGroup[];
}) {
  return (
    <div className="grid gap-4">
      <Field label="Tahtanın adı">{(id) => <Input id={id} value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} placeholder="ör. 9-A tahtası" maxLength={60} />}</Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Sınıf" help="Laboratuvar, atölye, kütüphane gibi ortak dersliklerde boş bırakın: ders saatinde öğretmenler açar.">
          {(id) => (
            <Select id={id} value={value.classGroupId} onChange={(e) => onChange({ ...value, classGroupId: e.target.value })}>
              <option value="">Ortak derslik</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Kat" help="Nöbet yeriyle aynı yazın (ör. 1. Kat): o katın nöbetçisi açar ve kilitler.">
          {(id) => <Input id={id} value={value.floor} onChange={(e) => onChange({ ...value, floor: e.target.value })} placeholder="1. Kat" maxLength={40} />}
        </Field>
      </div>
      <Toggle checked={value.breakExempt} onChange={(v) => onChange({ ...value, breakExempt: v })} label="Teneffüste açık kalabilir" description="Ör. kütüphane: ders günü boyunca açık kalır; ders dışında yine kilitlenir." />
      <div>
        <div className="mb-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200">Güncelleme kanalı</div>
        <Segmented
          value={value.channel}
          onChange={(v) => onChange({ ...value, channel: v })}
          options={[
            { value: 'stable', label: 'Kararlı' },
            { value: 'beta', label: 'Deneme' },
          ]}
        />
        <p className="mt-1.5 text-xs text-slate-500">Yeni sürüm önce deneme kanalındaki tahtalara gelir; sorun yoksa bütün tahtalara açılır.</p>
      </div>
    </div>
  );
}

const OPENERS: { value: SchoolSettings['boardOpeners']; title: string; text: string }[] = [
  { value: 'all', title: 'Bütün öğretmenler (karekodla)', text: 'Sınıftaki karekodu okutan her öğretmen açar. Uzaktan açma yalnızca dersin öğretmeni, nöbetçi ve idarede.' },
  { value: 'lesson', title: 'Yalnızca dersin öğretmeni', text: 'Ders programındaki ya da derse görevlendirilen öğretmen, katın nöbetçisi ve idare açar.' },
];

/** Ders saatinde kim açar (okul ayarı); teneffüs kuralını değiştirmez */
function RulesCard() {
  const school = useSchool();
  const path = useSchoolPath();
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const value = school.data?.settings.boardOpeners ?? 'all';
  const choose = async (v: SchoolSettings['boardOpeners']) => {
    if (v === value || busy) return;
    setBusy(true);
    try {
      const data = await api<School>(path, { method: 'PATCH', body: { settings: { boardOpeners: v } } });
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
      <h2 className="text-base font-bold">Ders saatinde kim açar?</h2>
      <p className="mt-0.5 text-xs text-slate-500">Teneffüste ve ders dışında tahtayı yalnızca idare açar; bu ayar onu değiştirmez.</p>
      <div className="mt-3 space-y-2" role="radiogroup" aria-label="Ders saatinde kim açar">
        {OPENERS.map((o) => {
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
      <p className="mt-2 text-xs text-slate-500">Kimin, hangi tahtayı, ne zaman açtığı kayıtlarda görünür.</p>
    </Card>
  );
}

export function BoardsPage() {
  const { school, schoolId } = useAuth();
  const path = useSchoolPath('boards');
  const qc = useQueryClient();
  const toast = useToast();
  const isAdmin = school?.role === 'owner' || school?.role === 'admin';
  const boards = useQuery({ queryKey: [schoolId, 'boards'], queryFn: () => api<Board[]>(path), refetchInterval: 20_000 });
  const events = useQuery({ queryKey: [schoolId, 'boards', 'events'], queryFn: () => api<BoardEvent[]>(`${path}/events`), enabled: isAdmin });
  const classes = useList<ClassGroup>('classes');
  const [floor, setFloor] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Board | null>(null);
  const empty = { code: '', name: '', classGroupId: '', floor: '', breakExempt: false, channel: 'stable' as const };
  const [form, setForm] = useState<{ code: string; name: string; classGroupId: string; floor: string; breakExempt: boolean; channel: 'stable' | 'beta' }>(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const all = useMemo(() => boards.data ?? [], [boards.data]);
  const floors = useMemo(() => [...new Set(all.map((b) => b.floor).filter((f): f is string => Boolean(f)))].sort((a, b) => a.localeCompare(b, 'tr')), [all]);
  const rows = all.filter((b) => !floor || b.floor === floor);
  const nameOf = new Map(all.map((b) => [b.id, b.name]));
  const refresh = () => qc.invalidateQueries({ queryKey: [schoolId, 'boards'] });
  const counts = { locked: all.filter((b) => b.paired && !b.unlocked && b.online).length, open: all.filter((b) => b.unlocked).length, offline: all.filter((b) => b.paired && !b.online).length };

  const payload = () => ({ name: form.name.trim(), classGroupId: form.classGroupId || null, floor: form.floor.trim() || null, breakExempt: form.breakExempt, channel: form.channel });

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (editing) await api(`${path}/${editing.id}`, { method: 'PUT', body: payload() });
      else await api(`${path}/pair`, { method: 'POST', body: { ...payload(), code: form.code.trim().toUpperCase() } });
      toast.success(editing ? 'Tahta kaydedildi' : `"${form.name}" bağlandı; tahta birkaç saniye içinde kilit ekranına geçer`);
      await refresh();
      setAdding(false);
      setEditing(null);
    } catch (e) {
      setError(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(false);
    }
  };

  const act = async (b: Board, op: 'unlock' | 'lock' | 'reset') => {
    if (op === 'reset' && !(await confirm({ title: `"${b.name}" anahtarı yenilensin mi?`, message: 'Tahta bağlantısı kopar; tahtada yeni eşleştirme kodu çıkar ve yeniden eklenmesi gerekir.', tone: 'warning', confirmLabel: 'Anahtarı yenile', icon: KeyRound }))) return;
    try {
      const r = await api<{ ok: boolean; reason?: string }>(`${path}/${b.id}/${op}`, { method: 'POST', body: {} });
      if (op === 'unlock' && !r.ok) toast.error(r.reason ?? 'Açılmadı');
      else toast.success(op === 'unlock' ? 'Tahta açıldı' : op === 'lock' ? 'Tahta kilitlendi' : 'Anahtar yenilendi');
      await refresh();
      setEditing(null);
    } catch (e) {
      toast.error(errorText(e, 'Olmadı'));
    }
  };

  const update = async (b: Board | null) => {
    try {
      const r = await api<{ count: number; online: number }>(`${path}/update`, { method: 'POST', body: { boardId: b?.id ?? null } });
      toast.success(r.online ? `${r.online} tahta ilk uygun anda güncellenecek` : 'Tahta çevrimdışı; açılınca kendisi güncellenir');
    } catch (e) {
      toast.error(errorText(e, 'Olmadı'));
    }
  };

  const remove = async (b: Board) => {
    try {
      await api(`${path}/${b.id}`, { method: 'DELETE' });
      await refresh();
      setEditing(null);
    } catch (e) {
      toast.error(errorText(e, 'Silinemedi'));
    }
  };

  return (
    <div>
      <PageHeader
        title="Akıllı tahtalar"
        description="Pardus ETAP tahtalar teneffüste ve ders dışında kilitli kalır. Ders saatinde öğretmenler, katın nöbetçisi ve idare telefonla karekodu okutarak açar."
        actions={
          <Button
            icon={<Plus className="size-4" />}
            onClick={() => {
              setForm(empty);
              setError(null);
              setAdding(true);
            }}
          >
            Tahta ekle
          </Button>
        }
      />

      {boards.isLoading ? (
        <Spinner />
      ) : !all.length ? (
        <Card className="p-8">
          <EmptyState icon={<Presentation className="size-6" />} title="Henüz tahta yok" description="Tahtaya programı kurun; açılışta çıkan 6 haneli kodu Tahta ekle ile girin." />
        </Card>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Card className="p-5">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <Badge tone="slate">{counts.locked} kilitli</Badge>
              {counts.open > 0 && <Badge tone="green">{counts.open} açık</Badge>}
              {counts.offline > 0 && <Badge tone="amber">{counts.offline} çevrimdışı</Badge>}
              <div className="flex-1" />
              {floors.length > 0 && (
                <Segmented value={floor} onChange={setFloor} options={[{ value: '', label: 'Bütün okul' }, ...floors.map((f) => ({ value: f, label: f }))]} />
              )}
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {rows.map((b) => {
                const s = status(b);
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => {
                      setForm({ code: '', name: b.name, classGroupId: b.classGroupId ?? '', floor: b.floor ?? '', breakExempt: b.breakExempt, channel: b.channel });
                      setError(null);
                      setEditing(b);
                    }}
                    className={clsx('rounded-2xl p-4 text-left transition hover:brightness-95', s.cls)}
                  >
                    <div className="truncate text-base font-extrabold">{b.className ?? b.name}</div>
                    <div className="mt-0.5 text-xs font-bold">{s.label}</div>
                    <div className="mt-1 truncate text-[11px] opacity-70">{[b.floor, b.breakExempt ? 'teneffüste açık' : null, b.agentVersion ? `sürüm ${b.agentVersion}` : null].filter(Boolean).join(' · ')}</div>
                  </button>
                );
              })}
            </div>
          </Card>

          <div className="space-y-5">
            {isAdmin && <RulesCard />}
            {isAdmin && (
              <Card className="p-5">
                <h2 className="text-base font-bold">Son kayıtlar</h2>
                <p className="mt-0.5 text-xs text-slate-500">Tahtayı kim, ne zaman açtı ya da kilitledi. Yalnızca idare görür; 30 gün sonra silinir.</p>
                <ul className="mt-3 max-h-96 divide-y divide-slate-100 overflow-auto text-sm dark:divide-white/10">
                  {(events.data ?? []).slice(0, 60).map((e) => (
                    <li key={e.id} className="flex gap-3 py-2">
                      <span className="w-24 shrink-0 text-xs text-slate-500">{formatDateTime(e.at)}</span>
                      <span className="min-w-0 flex-1">
                        <b>{nameOf.get(e.boardId) ?? 'Tahta'}</b> · {ACTION[e.action] ?? e.action}
                        {e.userName ? ` · ${e.userName}` : ''}
                        {e.via ? ` (${VIA[e.via] ?? e.via})` : ''}
                        {e.note ? <span className="text-slate-500"> · {e.note}</span> : null}
                      </span>
                    </li>
                  ))}
                  {!events.data?.length && <li className="py-2 text-slate-500">Henüz kayıt yok.</li>}
                </ul>
              </Card>
            )}
            <Card className="p-5">
              <h2 className="text-base font-bold">Tahtaya kurulum</h2>
              <p className="mt-0.5 text-xs text-slate-500">Tahtada yönetici hesabıyla uçbirimi açın ve şu satırı yazın. Sonra BIOS ve açılış menüsü şifresi ile tahtanın kaynak kilidini kurun.</p>
              <div className="mt-3 flex items-start gap-2">
                <code className="min-w-0 flex-1 rounded-xl bg-slate-100 p-3 text-[11px] break-all dark:bg-white/5">{INSTALL}</code>
                <Button variant="secondary" size="sm" icon={<Copy className="size-4" />} aria-label="Kurulum komutunu kopyala" onClick={() => void navigator.clipboard?.writeText(INSTALL).then(() => toast.success('Kopyalandı'))} />
              </div>
              <div className="mt-4 border-t border-slate-100 pt-4 dark:border-white/10">
                <h3 className="text-sm font-bold">Güncelleme</h3>
                <p className="mt-0.5 text-xs text-slate-500">Tahtalar yeni sürümü kendileri alır: ders dışında, kilitliyken ya da 5 dakikadan uzun teneffüste. Kapalı tahta açılınca alır.</p>
                <Button variant="secondary" size="sm" className="mt-2" icon={<RefreshCw className="size-4" />} onClick={() => void update(null)}>
                  Bütün tahtaları şimdi güncelle
                </Button>
              </div>
            </Card>
          </div>
        </div>
      )}

      <Modal
        open={adding || Boolean(editing)}
        onClose={() => {
          setAdding(false);
          setEditing(null);
        }}
        title={editing ? editing.name : 'Tahta ekle'}
        description={editing ? [status(editing).label, editing.lastSeenAt ? `son görülme ${timeAgo(editing.lastSeenAt)}` : null, (editing.health?.os as string | undefined) ?? null].filter(Boolean).join(' · ') : 'Tahtada çıkan 6 haneli eşleştirme kodunu girin.'}
        footer={
          <>
            {editing && <DeleteButton what={`"${editing.name}" tahtası`} message="Tahtanın bağlantısı kesilir; yeniden eklenene kadar tahta kilitli kalır." onConfirm={() => void remove(editing)} />}
            <div className="flex-1" />
            <Button
              variant="secondary"
              onClick={() => {
                setAdding(false);
                setEditing(null);
              }}
            >
              Vazgeç
            </Button>
            <Button loading={busy} disabled={!form.name.trim() || (!editing && form.code.trim().length !== 6)} onClick={() => void save()}>
              {editing ? 'Kaydet' : 'Eşleştir'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {!editing && (
            <Field label="Eşleştirme kodu">
              {(id) => <Input id={id} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().slice(0, 6) })} placeholder="ör. 4J2SCM" className="font-mono tracking-[0.3em]" />}
            </Field>
          )}
          <BoardForm value={form} onChange={(v) => setForm({ ...form, ...v })} classes={classes.data ?? []} />
          {editing && editing.paired && (
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4 dark:border-white/10">
              {editing.unlocked ? (
                <Button variant="secondary" icon={<Lock className="size-4" />} onClick={() => void act(editing, 'lock')}>
                  Kilitle
                </Button>
              ) : (
                isAdmin && (
                  <Button variant="secondary" icon={<LockOpen className="size-4" />} onClick={() => void act(editing, 'unlock')}>
                    Uzaktan aç
                  </Button>
                )
              )}
              <Button variant="secondary" icon={<KeyRound className="size-4" />} onClick={() => void act(editing, 'reset')}>
                Anahtarı yenile
              </Button>
              <Button variant="secondary" icon={<RefreshCw className="size-4" />} onClick={() => void update(editing)}>
                Şimdi güncelle
              </Button>
            </div>
          )}
          {editing?.health && (
            <p className="text-xs text-slate-500">
              {[editing.health.diskFreeGb != null ? `boş disk ${String(editing.health.diskFreeGb)} GB` : null, editing.health.clockOffsetSec != null ? `saat farkı ${String(editing.health.clockOffsetSec)} sn` : null, editing.health.uiAlive === false ? 'kilit ekranı yanıt vermiyor' : null]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
          {error && <Alert tone="red">{error}</Alert>}
        </div>
      </Modal>
    </div>
  );
}
