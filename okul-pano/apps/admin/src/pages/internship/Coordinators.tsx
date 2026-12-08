import { errorText } from '@okulpano/shared';
import { trCompare } from '@okulpano/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Search } from '../../components/icons.tsx';
import { useEffect, useState } from 'react';
import { useToast } from '../../components/Toast.tsx';
import { Alert, Badge, Button, Card, Input, Modal, Spinner } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { useSchoolPath } from '../../lib/data.ts';
import { type AreasData } from './types.ts';

/* ---------- İşletmeler ---------- */

export interface StudentOption {
  id: string;
  fullName: string;
  schoolNo: string;
  listNo: number | null;
  classId: string | null;
  className: string | null;
  businessId: string | null;
}
export interface StudentList {
  students: StudentOption[];
  classes: { id: string; name: string; withLesson: boolean }[];
  fallback: boolean;
}

export function useAreas() {
  const { schoolId } = useAuth();
  const path = useSchoolPath("internship/areas");
  return useQuery({
    queryKey: [schoolId, "internship", "areas"],
    queryFn: () => api<AreasData>(path),
  });
}

/**
 * Koordinatör öğretmenler (yönetim işaretler): yalnızca meslek alanı branşlı öğretmenler. İşaretlenen öğretmen
 * mesleki eğitimi görür, kendi işletmelerini ve öğrencilerini girer; işletmeye yalnızca işaretliler atanır.
 */
/**
 * Koordinatörler sekmesi (4A): alan alan seçilen koordinatör öğretmenler ve işletme sayıları. "Değiştir" aramalı, alana
 * göre gruplu pencereyi açar; seçim pencerede birlikte kaydedilir. Kültür dersi öğretmenleri listede yer almaz.
 */
export function CoordinatorsPanel({ businessCounts }: { businessCounts: Map<string, number> }) {
  const { schoolId } = useAuth();
  const path = useSchoolPath("internship/coordinators");
  const q = useQuery({
    queryKey: [schoolId, "internship", "coordinators"],
    queryFn: () => api<{ teachers: CoordinatorTeacher[] }>(path),
  });
  const [open, setOpen] = useState(false);
  const list = q.data?.teachers ?? [];
  const on = list.filter((t) => t.designated);
  const groups = [
    ...on.reduce((m, t) => {
      const area = t.branchName || "Alan girilmemiş";
      return m.set(area, [...(m.get(area) ?? []), t]);
    }, new Map<string, CoordinatorTeacher[]>()),
  ]
    .map(([area, ts]) => [area, ts.sort((x, y) => trCompare(x.fullName, y.fullName))] as const)
    .sort((x, y) => trCompare(x[0], y[0]));
  return (
    <Card className="grid gap-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-extrabold tracking-tight">Koordinatör öğretmenler{q.data ? ` · ${on.length}` : ""}</h2>
          <p className="mt-1 text-sm text-slate-500">
            Yalnızca seçilen meslek öğretmenleri mesleki eğitimi görür; kendi işletmelerini ve öğrencilerini girebilir, işletmelere koordinatör olarak atanabilir.
          </p>
        </div>
        <Button size="sm" variant="secondary" icon={<Pencil className="size-4" />} disabled={!list.length} onClick={() => setOpen(true)}>
          Değiştir
        </Button>
      </div>
      {q.isLoading ? (
        <Spinner />
      ) : !list.length ? (
        <p className="text-sm text-slate-500">Meslek alanı branşlı öğretmen yok. Ayarlar sekmesinden meslek öğretmenlerinin branşını girin.</p>
      ) : !on.length ? (
        <p className="text-sm text-slate-500">Henüz koordinatör öğretmen seçilmedi.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {groups.map(([area, ts]) => (
            <div key={area} className="rounded-2xl p-4 ring-1 ring-slate-200 dark:ring-white/10">
              <div className="mb-2 text-xs font-bold tracking-wide text-slate-500">{area.toLocaleUpperCase("tr-TR")}</div>
              <ul className="grid gap-1.5">
                {ts.map((t) => {
                  const n = businessCounts.get(t.id) ?? 0;
                  return (
                    <li key={t.id} className="flex items-center justify-between gap-2 text-sm">
                      <span className="font-semibold text-ink">{t.fullName}</span>
                      <span className="shrink-0 text-xs font-semibold text-slate-500">{n ? `${n} işletme` : "İşletme yok"}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
      <CoordinatorsDialog open={open} onClose={() => setOpen(false)} teachers={list} businessCounts={businessCounts} path={path} />
    </Card>
  );
}

export type CoordinatorTeacher = { id: string; fullName: string; branchName: string | null; designated: boolean };

export function CoordinatorsDialog({
  open,
  onClose,
  teachers: list,
  businessCounts,
  path,
}: {
  open: boolean;
  onClose: () => void;
  teachers: CoordinatorTeacher[];
  businessCounts: Map<string, number>;
  path: string;
}) {
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  useEffect(() => {
    if (open) {
      setPicked(new Set(list.filter((t) => t.designated).map((t) => t.id)));
      setQ("");
    }
  }, [open, list]);
  const save = useMutation({
    mutationFn: () => api(path, { method: "PUT", body: { teacherIds: [...picked] } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [schoolId, "internship"] });
      toast.success("Koordinatör öğretmenler kaydedildi");
      onClose();
    },
    onError: (err) => toast.error(errorText(err, "Kaydedilemedi")),
  });
  const needle = q.trim().toLocaleLowerCase("tr-TR");
  const groups = [
    ...list.reduce((m, t) => {
      const area = t.branchName || "Alan girilmemiş";
      return m.set(area, [...(m.get(area) ?? []), t]);
    }, new Map<string, CoordinatorTeacher[]>()),
  ]
    .map(([area, ts]) => [area, ts.sort((a, b) => trCompare(a.fullName, b.fullName))] as const)
    .sort((a, b) => trCompare(a[0], b[0]));
  const shown = groups
    .map(([area, ts]) => [area, ts, needle ? ts.filter((t) => t.fullName.toLocaleLowerCase("tr-TR").includes(needle) || area.toLocaleLowerCase("tr-TR").includes(needle)) : ts] as const)
    .filter(([, , vis]) => vis.length);
  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Koordinatör öğretmenler"
      description="Yalnızca seçilen meslek öğretmenleri mesleki eğitimi görür; kendi işletmelerini ve öğrencilerini girebilir, işletmelere koordinatör olarak atanabilir."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Vazgeç
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            Kaydet
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Öğretmen ya da alan ara" aria-label="Öğretmen ara" className="pl-9" />
        </div>
        {!shown.length ? (
          <p className="text-sm text-slate-500">Aramaya uyan öğretmen yok.</p>
        ) : (
          <div className="grid max-h-[50vh] gap-4 overflow-y-auto pr-1">
            {shown.map(([area, ts, vis]) => (
              <div key={area}>
                <div className="mb-1 text-xs font-bold tracking-wide text-slate-500">
                  {area.toLocaleUpperCase("tr-TR")} · {ts.filter((t) => picked.has(t.id)).length}/{ts.length}
                </div>
                <div className="grid gap-0.5">
                  {vis.map((t) => {
                    const n = businessCounts.get(t.id) ?? 0;
                    return (
                      <label key={t.id} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-slate-50 dark:hover:bg-white/5">
                        <input type="checkbox" className="size-4 accent-brand-600" checked={picked.has(t.id)} onChange={() => toggle(t.id)} />
                        <span className="text-sm font-semibold text-ink">{t.fullName}</span>
                        {n > 0 && <Badge tone="blue">{n} işletme</Badge>}
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
        {list.some((t) => t.designated && !picked.has(t.id) && (businessCounts.get(t.id) ?? 0) > 0) && (
          <Alert>Çıkardığınız öğretmenin işletmeleri ona atanmış olarak kalır; işletmelerin koordinatörünü İşletmeler tablosundan değiştirebilirsiniz.</Alert>
        )}
      </div>
    </Modal>
  );
}
