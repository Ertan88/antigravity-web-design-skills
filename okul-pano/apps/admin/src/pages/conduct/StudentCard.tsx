import { confirm } from '../../components/confirm.tsx';
import { classLabel } from '../../lib/classLabel.ts';
import { CONDUCT_GROUPS, type ConductGroup } from '@okulpano/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useState } from 'react';
import { useToast } from '../../components/Toast.tsx';
import { Button, DeleteButton, Input, Modal, Select, Spinner } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { useSchoolPath } from '../../lib/data.ts';
import { formatDateTime } from '../../lib/format.ts';
import { type Criterion, type StudentStatus, type StudentCardData, monthLabel, signed, NetPill, DayStrip, PastNote } from './shared.tsx';

/* ---------- Öğrenci kartı (panel) ---------- */

/** Mobildeki gibi Akademik, Davranış, Sosyal başlıkları altında; boş grup yazılmaz */
export function GroupedRows<T extends { group: ConductGroup }>({ items, render }: { items: T[]; render: (item: T) => React.ReactNode }) {
  return (
    <div className="space-y-3">
      {(Object.keys(CONDUCT_GROUPS) as ConductGroup[])
        .map((g) => ({ g, list: items.filter((i) => i.group === g) }))
        .filter((x) => x.list.length)
        .map(({ g, list }) => (
          <div key={g}>
            <div className="mb-1.5 text-2xs font-extrabold tracking-wider text-slate-500">{CONDUCT_GROUPS[g].toLocaleUpperCase("tr-TR")}</div>
            <div className="flex flex-wrap gap-1.5">{list.map(render)}</div>
          </div>
        ))}
    </div>
  );
}

/** Seçilen öğrencilere (ya da bütün sınıfa) aynı kriterle birlikte puan verilir */
export function BulkGive({ names, studentIds, className, criteria, onClose, onDone }: { names: string[]; studentIds: string[]; className: string; criteria: Criterion[]; onClose: () => void; onDone: () => void }) {
  const { schoolId } = useAuth();
  const path = useSchoolPath('conduct');
  const qc = useQueryClient();
  const toast = useToast();
  const [pick, setPick] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [day, setDay] = useState<string | null>(null);
  const picked = criteria.find((c) => c.id === pick);
  const give = useMutation({
    mutationFn: () => api<{ count: number; label: string; points: number }>(`${path}/entries`, { method: 'POST', body: { studentIds, criterionId: pick, note: note || null, ...(day ? { date: day } : {}) } }),
    onSuccess: (r) => {
      toast.success(`${r.count} öğrenciye ${signed(r.points)} ${r.label}`);
      void qc.invalidateQueries({ queryKey: [schoolId, 'conduct'] });
      onDone();
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={`${studentIds.length} öğrenciye puan ver`}
      description={`${classLabel(className)} · ${names.slice(0, 6).join(', ')}${names.length > 6 ? ` ve ${names.length - 6} öğrenci daha` : ''}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Vazgeç
          </Button>
          <Button loading={give.isPending} disabled={!picked || (picked.noteRequired && !note.trim())} onClick={() => give.mutate()}>
            {picked ? `${studentIds.length} öğrenciye ${signed(picked.points)} ${picked.label}` : 'Kriter seçin'}
          </Button>
        </>
      }
    >
      <DayStrip value={day} onChange={setDay} />
      {criteria.length ? (
        <GroupedRows
          items={criteria}
          render={(c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setPick(pick === c.id ? null : c.id)}
              className={clsx(
                'rounded-full px-3 py-1.5 text-xs font-bold transition',
                c.points > 0 ? 'bg-tile-mint text-tile-mint-ink' : 'bg-tile-rose text-tile-rose-ink',
                pick === c.id && 'ring-2 ring-ink',
              )}
            >
              {signed(c.points)} {c.label}
            </button>
          )}
        />
      ) : (
        <p className="text-sm text-slate-500">Bu düzey için kriter yok (Gözlem Kriterleri).</p>
      )}
      <PastNote day={day} />
      <div className="mt-4">
        <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={picked?.noteRequired ? 'Not (zorunlu)' : 'Not (isteğe bağlı)'} maxLength={200} />
        {picked?.noteRequired && !note.trim() && <div className="mt-2 text-xs font-semibold text-rose-600">"{picked.label}" için kısa bir not yazın.</div>}
      </div>
    </Modal>
  );
}

export function StudentCard({ studentId, month, criteria, onClose, readOnly }: { studentId: string | null; month: string; criteria: Criterion[]; onClose: () => void; readOnly?: boolean }) {
  const { schoolId, can } = useAuth();
  const path = useSchoolPath('conduct');
  const qc = useQueryClient();
  const toast = useToast();
  const card = useQuery({
    queryKey: [schoolId, 'conduct', 'student', studentId, month],
    queryFn: () => api<StudentCardData>(`${path}/students/${studentId}?month=${month}`),
    enabled: Boolean(studentId),
  });
  const [pick, setPick] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [day, setDay] = useState<string | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: [schoolId, 'conduct'] });
  const give = useMutation({
    mutationFn: () => api<{ label: string; points: number }>(`${path}/entries`, { method: 'POST', body: { studentIds: [studentId], criterionId: pick, note: note || null, ...(day ? { date: day } : {}) } }),
    onSuccess: (r) => {
      toast.success(`${signed(r.points)} ${r.label}`);
      setPick(null);
      setNote('');
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`${path}/entries/${id}`, { method: 'DELETE' }),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });
  const d = card.data;
  const picked = criteria.find((c) => c.id === pick);
  // Kişinin kendi listesinden çıkarma (yalnızca kendisini etkiler) ve idarenin durum değişikliği (herkesi etkiler)
  const hide = useMutation({
    mutationFn: (on: boolean) => api(`${path}/students/${studentId}/hide`, { method: on ? 'POST' : 'DELETE' }),
    onSuccess: (_r, on) => {
      toast.success(on ? 'Listenizden çıkarıldı; yalnızca sizde soluk görünür' : 'Listenize geri alındı');
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const setStatus = useMutation({
    mutationFn: (status: StudentStatus) => api(`/api/schools/${schoolId}/students/${studentId}/status`, { method: 'PUT', body: { status } }),
    onSuccess: (_r, status) => {
      toast.success(status === 'left' ? 'Okuldan ayrıldı: bütün listelerden çıkarıldı' : status === 'absent' ? 'Sürekli devamsız: bütün kullanıcılarda pasif' : 'Öğrenci yeniden etkin');
      void qc.invalidateQueries({ queryKey: [schoolId] });
      if (status === 'left') onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  const passive = Boolean(d && (d.student.hidden || (d.student.status ?? 'active') !== 'active'));
  return (
    <Modal open={Boolean(studentId)} onClose={onClose} size="lg" title={d ? d.student.fullName : 'Öğrenci'} description={d ? `${d.student.className ? classLabel(d.student.className) : 'Sınıfsız'} · No ${d.student.schoolNo} · ${monthLabel(month)}` : undefined}>
      {!d ? (
        <Spinner />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-3xl bg-tile-dark p-4 text-white">
              <div className="text-xs font-bold opacity-70">Bu ay net</div>
              <div className="mt-2 text-4xl font-extrabold tracking-tight tabular-nums">{signed(d.totals.net)}</div>
              <div className="mt-1 text-xs font-semibold opacity-70">{d.totals.teachers} öğretmenden</div>
            </div>
            <div className="rounded-3xl bg-tile-mint p-4 text-tile-mint-ink">
              <div className="text-xs font-bold opacity-75">Artı</div>
              <div className="mt-2 text-4xl font-extrabold tracking-tight tabular-nums">{d.totals.plus}</div>
              <div className="mt-1 text-xs font-semibold">kayıt · +{d.totals.plusPoints} puan</div>
            </div>
            <div className="rounded-3xl bg-tile-rose p-4 text-tile-rose-ink">
              <div className="text-xs font-bold opacity-75">Eksi</div>
              <div className="mt-2 text-4xl font-extrabold tracking-tight tabular-nums">{d.totals.minus}</div>
              <div className="mt-1 text-xs font-semibold">kayıt · −{d.totals.minusPoints} puan</div>
            </div>
          </div>

          {d.byCriterion.length > 0 && (
            <div>
              <div className="mb-2 text-sm font-extrabold">Kriterlere göre</div>
              <GroupedRows
                items={d.byCriterion}
                render={(c) => (
                  <span key={`${c.label}${c.points}`} className={clsx('rounded-full px-3 py-1 text-xs font-bold', c.points > 0 ? 'bg-tile-mint text-tile-mint-ink' : 'bg-tile-rose text-tile-rose-ink')}>
                    {signed(c.points)} {c.label} · {c.count}×
                  </span>
                )}
              />
            </div>
          )}

          {!readOnly && (
            <div className="flex flex-wrap items-center gap-2 rounded-3xl p-4 ring-1 ring-slate-200">
              <div className="mr-auto text-sm">
                <div className="font-extrabold">Öğrencinin durumu</div>
                <div className="text-slate-500">
                  {d.student.status === 'absent'
                    ? 'İdare "Sürekli devamsız" olarak işaretledi: bütün kullanıcılarda soluk, gözlem girilmez.'
                    : d.student.status === 'left'
                      ? 'İdare "Okuldan ayrıldı" olarak işaretledi: listelerde görünmez.'
                      : d.student.hidden
                        ? 'Listenizden çıkardınız: yalnızca sizde soluk, gözlem girilmez.'
                        : 'Etkin'}
                  {(d.student.status ?? 'active') !== 'active' && !d.canSetStatus && ' Durumu yalnızca idare değiştirebilir.'}
                </div>
              </div>
              {/* İdarenin işaretlediği öğrencide "Listeme geri al" olmaz: durumu yalnızca idare değiştirir */}
              {(d.student.status ?? 'active') === 'active' && (
                <Button variant="secondary" size="sm" loading={hide.isPending} onClick={() => hide.mutate(!d.student.hidden)}>
                  {d.student.hidden ? 'Listeme geri al' : 'Listemden çıkar'}
                </Button>
              )}
              {d.canSetStatus && (
                <Select
                  value={d.student.status ?? 'active'}
                  onChange={async (e) => {
                    const next = e.target.value as StudentStatus;
                    // Önemli değişiklik (KURALLAR 3.5): "Okuldan ayrıldı" öğrenciyi bütün listelerden çıkarır, onay ister
                    if (
                      next === 'left' &&
                      !(await confirm({
                        title: 'Okuldan ayrıldı olarak işaretlensin mi?',
                        message: "Öğrenci bütün kullanıcıların listelerinden çıkar. Kayıtları silinmez; Öğrenci Listesi'nden geri alınabilir.",
                        confirmLabel: 'İşaretle',
                        tone: 'warning',
                      }))
                    )
                      return;
                    setStatus.mutate(next);
                  }}
                  className="w-48"
                  aria-label="Öğrencinin durumu (bütün kullanıcılar)"
                >
                  <option value="active">Etkin</option>
                  <option value="absent">Sürekli devamsız</option>
                  <option value="left">Okuldan ayrıldı</option>
                </Select>
              )}
            </div>
          )}

          {!readOnly && !passive && (
          <div className="rounded-3xl p-4 ring-1 ring-slate-200">
            <div className="mb-2 text-sm font-extrabold">Puan ver</div>
            <DayStrip value={day} onChange={setDay} />
            <GroupedRows
              items={criteria}
              render={(c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setPick(pick === c.id ? null : c.id)}
                  className={clsx(
                    'rounded-full px-3 py-1.5 text-xs font-bold transition',
                    c.points > 0 ? 'bg-tile-mint text-tile-mint-ink' : 'bg-tile-rose text-tile-rose-ink',
                    pick === c.id && 'ring-2 ring-ink',
                  )}
                >
                  {signed(c.points)} {c.label}
                </button>
              )}
            />
            {!criteria.length && <span className="text-sm text-slate-500">Bu düzey için kriter yok (Gözlem Kriterleri).</span>}
            <PastNote day={day} />
            {picked && (
              <div className="mt-3 flex gap-2">
                <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={picked.noteRequired ? 'Not (zorunlu)' : 'Not (isteğe bağlı)'} maxLength={200} />
                <Button loading={give.isPending} disabled={picked.noteRequired && !note.trim()} onClick={() => give.mutate()}>
                  Kaydet
                </Button>
              </div>
            )}
            {picked?.noteRequired && !note.trim() && <div className="mt-2 text-xs font-semibold text-rose-600">"{picked.label}" için kısa bir not yazın.</div>}
          </div>
          )}

          <div>
            <div className="mb-2 text-sm font-extrabold">Kayıtlar</div>
            {d.entries.length ? (
              <ul className="divide-y divide-slate-100 rounded-3xl ring-1 ring-slate-200">
                {d.entries.map((e) => (
                  <li key={e.id} className="flex items-center gap-3 px-4 py-3">
                    <NetPill n={e.points} />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold">{e.label}</div>
                      <div className="truncate text-xs text-slate-500">
                        {e.mine ? <b className="font-black text-slate-800 dark:text-slate-100">SİZ · </b> : e.userName ? `${e.userName} · ` : ''}
                        {CONDUCT_GROUPS[e.group]}
                        {e.note ? ` · “${e.note}”` : ''}
                      </div>
                    </div>
                    {e.createdAt && <span className="shrink-0 text-xs text-slate-400">{formatDateTime(e.createdAt)}</span>}
                    {(can('conduct.manage') || e.mine) && <DeleteButton what="Bu kayıt" onConfirm={() => remove.mutate(e.id)} />}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">Bu ay kayıt yok.</p>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
