import { classLabel } from '../../lib/classLabel.ts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from "clsx";
import { Search } from '../../components/icons.tsx';
import { useEffect, useState } from 'react';
import { useToast } from '../../components/Toast.tsx';
import { Alert, Badge, Button, Input, Modal, Select, Spinner } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { useSchoolPath } from '../../lib/data.ts';
import { type Business } from './types.ts';
import { type StudentList } from './Coordinators.tsx';

export function AssignStudents({
  business,
  businesses,
  onClose,
}: {
  business: Business | null;
  businesses: Business[];
  onClose: () => void;
}) {
  const { schoolId } = useAuth();
  const path = useSchoolPath("internship");
  const qc = useQueryClient();
  const toast = useToast();
  const students = useQuery({
    queryKey: [schoolId, "internship", "students"],
    queryFn: () => api<StudentList>(`${path}/students`),
    enabled: Boolean(business),
  });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [classId, setClassId] = useState("");
  const [q, setQ] = useState("");
  const list = students.data?.students;
  useEffect(() => {
    if (business && list) {
      setPicked(
        new Set(
          list.filter((s) => s.businessId === business.id).map((s) => s.id),
        ),
      );
      const first = list.find((s) => s.businessId === business.id);
      setClassId(first?.classId ?? "");
      setQ("");
    }
  }, [business, list]);
  const names = new Map(businesses.map((b) => [b.id, b.name]));
  const needle = q.trim().toLocaleLowerCase("tr-TR");
  const shown = (list ?? []).filter(
    (s) =>
      (!classId || s.classId === classId) &&
      (!needle ||
        s.fullName.toLocaleLowerCase("tr-TR").includes(needle) ||
        s.schoolNo.includes(needle)),
  );
  const save = useMutation({
    mutationFn: () =>
      api(`${path}/businesses/${business!.id}/students`, {
        method: "PUT",
        body: { studentIds: [...picked] },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [schoolId, "internship"] });
      toast.success(`${business!.name}: ${picked.size} öğrenci`);
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  return (
    <Modal
      open={Boolean(business)}
      onClose={onClose}
      size="lg"
      title={business ? `${business.name} · öğrenciler` : ""}
      description="Ders programında işletmelerde mesleki (ya da beceri) eğitim dersi olan 12. sınıflar listelenir; Mesleki Eğitim Merkezinde bütün sınıflar. Başka işletmedeki bir öğrenci seçilirse o işletmeden bugünden itibaren çıkar."
      footer={
        <>
          <span className="mr-auto text-sm font-semibold text-slate-500">
            {picked.size} öğrenci seçili
          </span>
          <Button variant="secondary" onClick={onClose}>
            Vazgeç
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            Kaydet
          </Button>
        </>
      }
    >
      {students.data?.fallback && (
        <div className="mb-3">
          <Alert>
            Ders programında "İşletmelerde Mesleki Eğitim" ya da "İşletmelerde
            Beceri Eğitimi" dersi bulunamadı; 12. sınıflar (bulunamazsa bütün
            sınıflar) listelendi. Ders programını yükleyince yalnızca bu dersi
            olan 12. sınıflar listelenir.
          </Alert>
        </div>
      )}
      <div className="mb-3 flex flex-wrap gap-2">
        <Select
          value={classId}
          onChange={(e) => setClassId(e.target.value)}
          className="w-56!"
          aria-label="Sınıf"
        >
          <option value="">Bütün sınıflar</option>
          {(students.data?.classes ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.withLesson ? "" : " (programda işletme dersi yok)"}
            </option>
          ))}
        </Select>
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Ad ya da okul no"
            className="pl-9"
          />
        </div>
        <Button
          variant="secondary"
          size="sm"
          className="h-10"
          onClick={() =>
            setPicked(
              (p) =>
                new Set([
                  ...p,
                  ...shown
                    .filter((s) => s.businessId !== "other")
                    .map((s) => s.id),
                ]),
            )
          }
          disabled={!shown.length}
        >
          Listedekilerin hepsi
        </Button>
      </div>
      {students.isLoading ? (
        <Spinner />
      ) : (
        <div className="max-h-[55vh] divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
          {shown.map((s) => {
            const locked = s.businessId === "other";
            const elsewhere = locked
              ? "Başka işletmede"
              : s.businessId && s.businessId !== business?.id
                ? names.get(s.businessId)
                : null;
            return (
              <label
                key={s.id}
                className={clsx(
                  "flex items-center gap-3 px-3 py-2 text-sm",
                  locked ? "opacity-60" : "cursor-pointer hover:bg-slate-50",
                )}
              >
                <input
                  type="checkbox"
                  checked={picked.has(s.id)}
                  disabled={locked}
                  onChange={() => toggle(s.id)}
                  className="size-4 accent-ink"
                />
                <span className="w-10 text-xs font-bold text-slate-400">
                  {s.schoolNo}
                </span>
                <span className="w-20 text-xs font-semibold text-slate-500">
                  {classLabel(s.className)}
                </span>
                <span className="flex-1 font-semibold">{s.fullName}</span>
                {elsewhere && (
                  <Badge tone={picked.has(s.id) ? "amber" : "slate"}>
                    {elsewhere}
                  </Badge>
                )}
              </label>
            );
          })}
          {!shown.length && (
            <div className="p-4 text-center text-sm text-slate-500">
              Öğrenci bulunamadı.
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
