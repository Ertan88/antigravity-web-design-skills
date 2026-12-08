import { classLabel } from '../../lib/classLabel.ts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, HeartHandshake } from '../../components/icons.tsx';
import { useState } from 'react';
import { useToast } from '../../components/Toast.tsx';
import { Button, Card, EmptyState, Field, Modal, PageHeader, Segmented, Spinner, Textarea } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { useSchoolPath } from '../../lib/data.ts';
import { formatDateTime } from '../../lib/format.ts';
import { thisMonth, Avatar } from './shared.tsx';
import { StudentCard } from './StudentCard.tsx';

/* ---------- Rehberlik Uyarıları ---------- */

export interface ConductAlert {
  id: string;
  minusCount: number;
  windowDays: number;
  summary: string;
  createdAt: string;
  resolvedAt: string | null;
  resolvedByName: string | null;
  note: string | null;
  student: {
    id: string;
    schoolNo: string;
    fullName: string;
    className: string | null;
  };
}

export function ConductAlerts() {
  const { schoolId } = useAuth();
  const path = useSchoolPath('conduct');
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState<'open' | 'resolved'>('open');
  const [resolving, setResolving] = useState<ConductAlert | null>(null);
  const [note, setNote] = useState('');
  const [card, setCard] = useState<{ id: string; month: string } | null>(null);
  const list = useQuery({
    queryKey: [schoolId, 'conduct', 'alerts', status],
    queryFn: () => api<{ open: number; alerts: ConductAlert[] }>(`${path}/alerts?status=${status}`),
  });
  const resolve = useMutation({
    mutationFn: () =>
      api(`${path}/alerts/${resolving!.id}/resolve`, {
        method: 'POST',
        body: { note: note.trim() || null },
      }),
    onSuccess: () => {
      setResolving(null);
      toast.success('Görüşüldü olarak işaretlendi');
      void qc.invalidateQueries({ queryKey: [schoolId, 'conduct', 'alerts'] });
    },
    onError: (e) => toast.error(e.message),
  });
  const open = list.data?.open ?? 0;

  return (
    <>
      <PageHeader
        title="Rehberlik Uyarıları"
        description="Kısa sürede okulun belirlediği sayıda eksi alan öğrenciler. Uyarılar sessizdir: öğrenci, veli ve öğretmenler görmez; yalnızca rehber öğretmen ve idare görür."
      />
      <div className="mb-4">
        <Segmented
          value={status}
          onChange={setStatus}
          options={[
            { value: 'open', label: `Bekleyen${open ? ` · ${open}` : ''}` },
            { value: 'resolved', label: 'Görüşüldü' },
          ]}
        />
      </div>
      <Card className="p-2 sm:p-3">
        {list.isLoading ? (
          <Spinner />
        ) : !list.data?.alerts.length ? (
          <EmptyState
            icon={<HeartHandshake className="size-6" />}
            title={status === 'open' ? 'Bekleyen uyarı yok' : 'Henüz görüşülen uyarı yok'}
            description={status === 'open' ? 'Eşiği aşan öğrenci olunca burada görünür ve rehber öğretmene bildirim gider.' : undefined}
          />
        ) : (
          <ul className="divide-y divide-slate-100">
            {list.data.alerts.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-4 px-3 py-4">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  onClick={() =>
                    setCard({
                      id: a.student.id,
                      month: a.createdAt.slice(0, 7),
                    })
                  }
                >
                  <Avatar name={a.student.fullName} />
                  <span className="min-w-0">
                    <span className="block font-extrabold text-ink">
                      {a.student.fullName}
                      <span className="font-semibold text-slate-500">
                        {a.student.className ? ` · ${classLabel(a.student.className)}` : ''} · No {a.student.schoolNo}
                      </span>
                    </span>
                    <span className="block text-sm text-slate-500">
                      Son {a.windowDays} günde {a.minusCount} eksi · {a.summary}
                    </span>
                    {a.resolvedAt && (
                      <span className="mt-1 block text-sm text-slate-600">
                        <Check className="mr-1 inline size-3.5 text-emerald-600" />
                        {a.resolvedByName ?? 'Kullanıcı'} · {formatDateTime(a.resolvedAt)}
                        {a.note ? ` · “${a.note}”` : ''}
                      </span>
                    )}
                  </span>
                </button>
                <span className="text-xs whitespace-nowrap text-slate-400">{formatDateTime(a.createdAt)}</span>
                {!a.resolvedAt && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setNote('');
                      setResolving(a);
                    }}
                  >
                    Görüşüldü
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Modal
        open={Boolean(resolving)}
        onClose={() => setResolving(null)}
        title={resolving ? `${resolving.student.fullName} · görüşüldü` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setResolving(null)}>
              Vazgeç
            </Button>
            <Button loading={resolve.isPending} onClick={() => resolve.mutate()}>
              Kaydet
            </Button>
          </>
        }
      >
        <Field label="Görüşme notu (isteğe bağlı)" help="Yalnızca rehber öğretmen ve idare görür.">
          {(id) => <Textarea id={id} rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ör. Öğrenciyle görüşüldü, veli bilgilendirildi." />}
        </Field>
      </Modal>
      <StudentCard studentId={card?.id ?? null} month={card?.month ?? thisMonth()} criteria={[]} onClose={() => setCard(null)} readOnly />
    </>
  );
}
