import { errorText } from '@okulpano/shared';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Eye, FileText, Upload } from '../../components/icons.tsx';
import { useToast } from '../../components/Toast.tsx';
import { Alert, Button, Card, DeleteButton, EmptyState, MonthPicker, PageHeader, Spinner } from '../../components/ui.tsx';
import { api, fetchBlob } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { classLabel } from '../../lib/classLabel.ts';
import { useSchoolPath } from '../../lib/data.ts';
import { monthTitle, thisMonth } from './sheetShared.ts';

/*
 * İşletmede Devam › Dekontlar: ayda bir, öğrenci başına bir dekont (fotoğraf ya da PDF). Koordinatör öğretmen yükler,
 * koordinatör müdür yardımcısına bildirim gider. Yalnızca işletmenin koordinatörü ve koordinatör müdür yardımcısı
 * görür; dosyalar 30 gün sonra kendiliğinden silinir.
 */

interface Receipt {
  id: string;
  userName: string;
  mine: boolean;
  pdf: boolean;
  createdAt: string;
}
interface Row {
  id: string;
  fullName: string;
  className: string | null;
  businessId: string | null;
  businessName: string | null;
  receipt: Receipt | null;
}
interface Data {
  month: string;
  keepDays: number;
  vp: boolean;
  students: Row[];
}

const dayText = (iso: string) => new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long' }).format(new Date(iso));

export function InternshipReceipts() {
  const [params, setParams] = useSearchParams();
  const now = thisMonth();
  const ay = params.get('ay');
  const month = ay && /^\d{4}-\d{2}$/.test(ay) && ay <= now ? ay : now;
  const { schoolId } = useAuth();
  const base = useSchoolPath('internship/receipts');
  const q = useQuery({ queryKey: [schoolId, 'internship', 'receipts', month], queryFn: () => api<Data>(`${base}?month=${month}`), enabled: Boolean(schoolId) });
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState<Row | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const d = q.data;
  const groups = new Map<string, { name: string; list: Row[] }>();
  for (const s of d?.students ?? []) {
    const g = groups.get(s.businessId ?? '') ?? { name: s.businessName ?? 'İşletme', list: [] };
    g.list.push(s);
    groups.set(s.businessId ?? '', g);
  }
  const sorted = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  const done = d?.students.filter((s) => s.receipt).length ?? 0;
  const total = d?.students.length ?? 0;

  const send = async (row: Row, file: File) => {
    setBusy(row.id);
    try {
      const form = new FormData();
      form.append('file', file);
      await api(`${base}?studentId=${row.id}&month=${month}`, { method: 'POST', form });
      await q.refetch();
      toast.success(`${row.fullName}: dekont yüklendi.`);
    } catch (err) {
      toast.error(errorText(err, 'Dekont yüklenemedi'));
    } finally {
      setBusy(null);
    }
  };

  const view = async (row: Row) => {
    setBusy(row.id);
    try {
      const blob = await fetchBlob(`${base}/${row.receipt!.id}/file`);
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      toast.error(errorText(err, 'Dekont açılamadı'));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (row: Row) => {
    try {
      await api(`${base}/${row.receipt!.id}`, { method: 'DELETE' });
      await q.refetch();
    } catch (err) {
      toast.error(errorText(err, 'Silinemedi'));
    }
  };

  return (
    <div>
      <PageHeader
        title="Dekontlar"
        description={`İşletmelerin her ay verdiği dekontlar. Öğrenci başına ayda bir dekont yüklenir; koordinatör müdür yardımcısına bildirim gider. Dekontu yalnızca işletmenin koordinatör öğretmeni ve koordinatör müdür yardımcısı görür. Dosyalar ${d?.keepDays ?? 30} gün sonra kendiliğinden silinir.`}
        actions={<MonthPicker value={month} max={now} onChange={(m) => setParams({ ay: m }, { replace: true })} />}
      />
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f && target) void send(target, f);
        }}
      />
      {q.error && <Alert tone="red">{errorText(q.error, 'Dekontlar yüklenemedi')}</Alert>}
      {!d ? (
        q.isLoading && <Spinner />
      ) : !total ? (
        <Card>
          <EmptyState icon={<FileText className="size-7" />} title="Öğrenci yok" description="Koordinatörü olduğunuz işletmelerde öğrenci yok." />
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-2xl bg-surface px-5 py-3 ring-1 ring-slate-200">
            <span className={done === total ? 'text-2xl font-extrabold text-emerald-600' : 'text-2xl font-extrabold text-ink'}>
              {done} / {total}
            </span>
            <span className="text-sm text-slate-600">
              {done === total ? `${monthTitle(month)}: bütün dekontlar yüklendi.` : `${monthTitle(month)}: dekont yüklendi. ${total - done} öğrencinin dekontu bekleniyor.`}
            </span>
          </div>
          {sorted.map((g) => (
            <Card key={g.name} className="overflow-hidden">
              <div className="flex items-baseline gap-3 border-b border-slate-100 px-5 py-3">
                <h3 className="font-extrabold text-ink">{g.name}</h3>
                <span className="text-xs text-slate-500">
                  {g.list.filter((s) => s.receipt).length} / {g.list.length} yüklendi
                </span>
              </div>
              <ul className="divide-y divide-slate-100">
                {g.list.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-bold text-ink">
                        {s.fullName}
                        {s.className && <span className="font-medium text-slate-500"> · {classLabel(s.className)}</span>}
                      </div>
                      {s.receipt ? (
                        <div className="text-xs font-semibold text-emerald-600">
                          ✓ {s.receipt.mine ? 'Siz yüklediniz' : `${s.receipt.userName} yükledi`} · {dayText(s.receipt.createdAt)}
                          {s.receipt.pdf ? ' · PDF' : ''}
                        </div>
                      ) : (
                        <div className="text-xs font-semibold text-amber-600">Bekleniyor</div>
                      )}
                    </div>
                    {s.receipt && (
                      <Button size="sm" variant="secondary" icon={<Eye className="size-4" />} loading={busy === s.id} onClick={() => void view(s)}>
                        Gör
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant={s.receipt ? 'secondary' : 'primary'}
                      icon={<Upload className="size-4" />}
                      disabled={Boolean(busy)}
                      onClick={() => {
                        setTarget(s);
                        input.current?.click();
                      }}
                    >
                      {s.receipt ? 'Yeniden yükle' : 'Yükle'}
                    </Button>
                    {s.receipt && (s.receipt.mine || d.vp) && (
                      <DeleteButton what="Dekont" message={`${s.fullName} · ${monthTitle(month)} dekontu silinir.`} onConfirm={() => void remove(s)} />
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
