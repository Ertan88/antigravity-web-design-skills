import { SettingsLink } from '../../components/SettingsLink.tsx';
import { classLabel } from '../../lib/classLabel.ts';
import { formatPhone, trCompare } from '@okulpano/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from "clsx";
import { Building2, Plus, Search, Users } from '../../components/icons.tsx';
import { useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useToast } from '../../components/Toast.tsx';
import {
  Alert,
  Badge,
  Button,
  Card,
  DeleteButton,
  EditButton,
  EmptyState,
  Input,
  Modal,
  PageHeader,
  Segmented,
  Select,
  Spinner,
  Table,
  Td,
} from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { useInternshipAccess, useSchoolPath } from '../../lib/data.ts';
import { VISIT_DAYS, VisitDayPicker } from '../InternshipForms.tsx';
import { InternStudentsPanel, useInterns } from './InternStudents.tsx';
import { type Business } from './types.ts';
import { useAreas, CoordinatorsPanel } from './Coordinators.tsx';
import { BusinessForm } from './BusinessForm.tsx';
import { AreasDialog } from './AreasDialog.tsx';
import { AssignStudents } from './AssignStudents.tsx';

export function Businesses() {
  const { schoolId } = useAuth();
  const access = useInternshipAccess();
  const manager = Boolean(access.data?.manage);
  const designated = Boolean(access.data?.teacher);
  // Alan şefi (2A): önce kendi işletmeleri (koordinatörü olduğu ya da eklediği), isterse alanının bütün işletmeleri
  const areaHead = !manager && Boolean(access.data?.areaHead);
  const [view, setView] = useState<"mine" | "area" | null>(null);
  const path = useSchoolPath("internship/businesses");
  const list = useQuery({
    queryKey: [schoolId, "internship", "businesses"],
    queryFn: () => api<Business[]>(path),
  });
  const areas = useAreas();
  const [editing, setEditing] = useState<Business | "new" | null>(null);
  const [assigning, setAssigning] = useState<Business | null>(null);
  const [viewing, setViewing] = useState<Business | null>(null);
  const [areasOpen, setAreasOpen] = useState(false);
  // Sekmeler: İşletmeler · Koordinatörler (yalnızca yönetim). Staj ayarları Genel Ayarlar › Mesleki eğitim'de; eski
  // ?ayarlar=1 bağlantısı oraya yönlenir
  const [settingsParams] = useSearchParams();
  // Sekmeler: İşletmeler · Öğrenciler (herkes) · Koordinatörler (yönetim); ?sekme=ogrenciler ile Öğrenciler açılır
  const [tab, setTab] = useState<"list" | "students" | "coord">(settingsParams.get("sekme") === "ogrenciler" ? "students" : "list");
  const interns = useInterns();
  const [addingStudents, setAddingStudents] = useState(false);
  const [area, setArea] = useState<string>("");
  const [coordinator, setCoordinator] = useState("");
  const [q, setQ] = useState("");
  const qc = useQueryClient();
  const toast = useToast();
  const remove = useMutation({
    mutationFn: (id: string) => api(`${path}/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [schoolId, "internship"] });
      toast.success("İşletme silindi");
    },
    onError: (e) => toast.error(e.message),
  });
  // Görev günü: idare ve işletmenin koordinatör öğretmeni seçer (haftada bir gün)
  const setDay = useMutation({
    mutationFn: ({ id, visitWeekday }: { id: string; visitWeekday: number | null }) =>
      api(`${path}/${id}/info`, { method: "PATCH", body: { visitWeekday } }),
    onMutate: ({ id, visitWeekday }) => {
      qc.setQueryData<Business[]>([schoolId, "internship", "businesses"], (old) =>
        old?.map((b) => (b.id === id ? { ...b, visitWeekday } : b)),
      );
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: [schoolId, "internship"] }),
    onError: (e) => toast.error(e.message),
  });

  const everything = list.data ?? [];
  // Kendi işletmesi olan alan şefi ve yönetimdeki kişi (müdür, koordinatör müdür yardımcısı aynı zamanda koordinatörse)
  // önce kendi işletmelerini görür
  const mineCount = everything.filter((b) => b.mine).length;
  const scopeView = (areaHead || manager) && mineCount ? (view ?? "mine") : "area";
  const all = scopeView === "mine" ? everything.filter((b) => b.mine) : everything;
  const businessCounts = everything.reduce(
    (m, b) => (b.coordinatorTeacherId ? m.set(b.coordinatorTeacherId, (m.get(b.coordinatorTeacherId) ?? 0) + 1) : m),
    new Map<string, number>(),
  );
  const coordinators = [
    ...new Map(
      all
        .filter((b) => b.coordinatorTeacherId)
        .map((b) => [b.coordinatorTeacherId!, b.coordinatorName ?? ""]),
    ).entries(),
  ].sort((a, b) => trCompare(a[1], b[1]));
  const needle = q.trim().toLocaleLowerCase("tr-TR");
  const shown = all.filter(
    (b) =>
      (!area || (area === "none" ? !b.areaId : b.areaId === area)) &&
      (!coordinator ||
        (coordinator === "none"
          ? !b.coordinatorTeacherId
          : b.coordinatorTeacherId === coordinator)) &&
      (!needle ||
        [b.name, b.field, b.contactName, b.address].some((x) =>
          x?.toLocaleLowerCase("tr-TR").includes(needle),
        )),
  );
  const areaChips = (areas.data?.areas ?? []).map((a) => ({
    id: a.id,
    name: a.name,
    n: all.filter((b) => b.areaId === a.id).length,
  }));
  const noArea = all.filter((b) => !b.areaId).length;

  if (settingsParams.get("ayarlar") === "1") return <Navigate to="/ayarlar?sekme=mesleki" replace />;
  return (
    <div>
      <PageHeader
        title="İşletmeler"
        description={
          manager
            ? "Öğrencilerin mesleki eğitim gördüğü işletmeler; okulun meslek alanlarına göre. Koordinatör öğretmen kendi işletmelerindeki öğrencilerin devamını işaretler."
            : areaHead
              ? "Kendi işletmeleriniz ve alanınızdaki işletmeler. Alanınızdaki diğer işletmeleri yalnızca görüntülersiniz."
              : designated
              ? "Koordinatörü olduğunuz işletmeler. Eklediğiniz işletmenin alanı branşınızdan gelir, koordinatörü siz olursunuz."
              : "Alanınızdaki işletmeler (alan şefi olarak yalnızca görüntülersiniz)."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {/* Staj ayarları Genel Ayarlar › Mesleki eğitim sekmesinde (tek yerde) */}
            {manager && <SettingsLink tab="mesleki" label="Staj ayarları" />}
            {tab === "students"
              ? interns.data?.canAdd && (
                  <Button icon={<Plus className="size-4" />} onClick={() => setAddingStudents(true)}>
                    Öğrenci ekle
                  </Button>
                )
              : (manager || designated) && (
                  <Button icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>
                    İşletme ekle
                  </Button>
                )}
          </div>
        }
      />
      <div className="mb-4">
        <Segmented<"list" | "students" | "coord">
          value={tab}
          onChange={setTab}
          options={[
            { value: "list", label: `İşletmeler · ${everything.length}` },
            { value: "students", label: `Öğrenciler${interns.data ? ` · ${interns.data.students.length}` : ""}` },
            ...(manager ? [{ value: "coord" as const, label: "Koordinatörler" }] : []),
          ]}
        />
      </div>
      {manager && tab === "coord" && <CoordinatorsPanel businessCounts={businessCounts} />}
      {tab === "students" && <InternStudentsPanel adding={addingStudents} onCloseAdding={() => setAddingStudents(false)} />}
      {tab === "list" && (
      <>

      {manager && areas.data && !areas.data.areas.length && (
        <div className="mb-4">
          <Alert>
            Okulda meslek alanı tanınmadı: öğretmenlerin branşı girilmemiş
            olabilir. Ayarlar sekmesindeki "Alanlar ve meslek öğretmenleri"
            bölümünden meslek öğretmenlerinin branşını girin.
          </Alert>
        </div>
      )}
      {manager && access.data?.why && (
        <p className="mb-3 text-sm text-slate-500">
          {access.data.why === "owner"
            ? "Okul müdürü olduğunuz için okulun bütün işletmelerini görürsünüz."
            : access.data.why === "vp"
              ? "Koordinatör müdür yardımcısı olduğunuz için okulun bütün işletmelerini görürsünüz."
              : "“Mesleki eğitimi yönetir” yetkiniz olduğu için okulun bütün işletmelerini görürsünüz (Kişiler ve Yetkiler)."}
        </p>
      )}
      {(areaHead || manager) && mineCount > 0 && (
        <div className="mb-3">
          <Segmented<"mine" | "area">
            value={scopeView}
            onChange={(v) => {
              setView(v);
              setArea("");
              setCoordinator("");
            }}
            options={[
              { value: "mine", label: `Benim işletmelerim · ${mineCount}` },
              { value: "area", label: `${manager ? "Bütün işletmeler" : "Alanımın işletmeleri"} · ${everything.length}` },
            ]}
          />
        </div>
      )}
      <Card className="overflow-hidden">
        {all.length > 0 && (
          <div className="flex flex-wrap gap-2 border-b border-slate-100 px-5 py-3">
            <div className="relative min-w-56 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="İşletme, yetkili, adres ara"
                className="pl-9"
              />
            </div>
            {(areaChips.length > 0 || noArea > 0) && (
              <Select value={area} onChange={(e) => setArea(e.target.value)} aria-label="Alan" className="w-60!">
                <option value="">Bütün alanlar · {all.length}</option>
                {areaChips.map((c) => (
                  <option key={c.id} value={c.id}>
                    {classLabel(c.name)} · {c.n}
                  </option>
                ))}
                {noArea > 0 && areaChips.length > 0 && <option value="none">Alanı seçilmemiş · {noArea}</option>}
              </Select>
            )}
            {manager && (
              <Select
                value={coordinator}
                onChange={(e) => setCoordinator(e.target.value)}
                aria-label="Koordinatör öğretmen"
                className="w-60!"
              >
                <option value="">Bütün koordinatörler</option>
                {coordinators.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
                <option value="none">Koordinatörü seçilmemiş</option>
              </Select>
            )}
          </div>
        )}
        {list.isLoading ? (
          <Spinner />
        ) : list.error ? (
          <div className="p-5">
            <Alert tone="red">{list.error.message}</Alert>
          </div>
        ) : !shown.length ? (
          <EmptyState
            icon={<Building2 className="size-6" />}
            title={all.length ? "Bu süzgeçte işletme yok" : "Henüz işletme yok"}
            description={
              all.length
                ? undefined
                : manager
                  ? "İşletme ekleyip alanını, koordinatör öğretmenini ve öğrencilerini seçin."
                  : "İşletme ekleyip öğrencilerinizi seçin."
            }
          />
        ) : (
          <Table head={["İşletme", "Koordinatör öğretmen", "Görev günü", "Öğrenci", ""]}>
            {shown.map((b) => (
              <tr key={b.id}>
                <Td>
                  {/* İşletme bilgileri adına tıklayınca açılır (görüntüleme; altta Düzenle) */}
                  <button
                    type="button"
                    onClick={() => setViewing(b)}
                    className="text-left font-bold hover:underline"
                  >
                    {b.name}
                  </button>
                </Td>
                <Td>
                  {b.coordinatorName ?? <Badge tone="amber">Seçilmedi</Badge>}
                </Td>
                <Td className="whitespace-nowrap">
                  <VisitDayPicker
                    value={b.visitWeekday}
                    editable={b.canEdit}
                    onChange={(v) => setDay.mutate({ id: b.id, visitWeekday: v })}
                  />
                </Td>
                <Td>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<Users className="size-3.5" />}
                    onClick={() => setAssigning(b)}
                    disabled={!b.canEdit}
                  >
                    {b.students} öğrenci
                  </Button>
                </Td>
                <Td className="text-right whitespace-nowrap">
                  {/* Düzenle ve sil yan yana, ortak satır düzeninde (CrudPage gibi aralıklı); adına tıklayınca bilgi penceresi açılır */}
                  <div className="flex items-center justify-end gap-1.5">
                    {b.canEdit && <EditButton onClick={() => setEditing(b)} />}
                    {b.canManage && <DeleteButton onConfirm={() => remove.mutate(b.id)} what={`${b.name} işletmesi`} />}
                  </div>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      </>
      )}
      <BusinessView
        business={viewing}
        onClose={() => setViewing(null)}
        onEdit={(b) => {
          setViewing(null);
          setEditing(b);
        }}
      />
      <BusinessForm
        editing={editing}
        manager={manager}
        areas={areas.data?.areas ?? []}
        onClose={() => setEditing(null)}
        onOpenAreas={() => setAreasOpen(true)}
      />
      <AssignStudents
        business={assigning}
        businesses={all}
        onClose={() => setAssigning(null)}
      />
      {manager && (
        <AreasDialog open={areasOpen} onClose={() => setAreasOpen(false)} />
      )}
    </div>
  );
}

/** İşletme bilgileri (görüntüleme); düzenleme yetkisi olan altta "Düzenle" ile forma geçer */
export function BusinessView({
  business: b,
  onClose,
  onEdit,
}: {
  business: Business | null;
  onClose: () => void;
  onEdit: (b: Business) => void;
}) {
  const rows: [string, string | null | undefined][] = b
    ? [
        ["Alan", b.areaName],
        ["Koordinatör öğretmen", b.coordinatorName],
        ["Görev günü", b.visitWeekday ? VISIT_DAYS[b.visitWeekday - 1] : null],
        ["Öğrenci", `${b.students} öğrenci`],
        ["İşletme yetkilisi", b.contactName],
        ["Usta öğretici / eğitici personel", b.trainerName],
        ["Formları imzalayan", b.formSigner === "trainer" ? `Usta öğretici${b.trainerName ? ` (${b.trainerName})` : ""}` : `İşletme yetkilisi${b.contactName ? ` (${b.contactName})` : ""}`],
        ["Telefon", formatPhone(b.phone)],
        ["E-posta", b.email],
        ["Adres", b.address],
        ["Notlar", b.notes],
      ]
    : [];
  return (
    <Modal
      open={Boolean(b)}
      onClose={onClose}
      title={b?.name ?? ""}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Kapat
          </Button>
          {b?.canEdit && <Button onClick={() => onEdit(b)}>Düzenle</Button>}
        </>
      }
    >
      <dl className="divide-y divide-slate-100 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="grid grid-cols-[180px_1fr] gap-3 py-2.5">
            <dt className="font-semibold text-slate-500">{k}</dt>
            <dd
              className={clsx(
                "whitespace-pre-line",
                v ? "text-ink" : "text-slate-400",
              )}
            >
              {k === "Telefon" && v ? (
                <a
                  href={`tel:${v.replace(/[^\d+]/g, "")}`}
                  className="font-semibold text-brand-700 hover:underline"
                >
                  {v}
                </a>
              ) : k === "E-posta" && v ? (
                <a
                  href={`mailto:${v}`}
                  className="font-semibold text-brand-700 hover:underline"
                >
                  {v}
                </a>
              ) : (
                (v ?? "Girilmemiş")
              )}
            </dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}

export interface Candidates {
  fallback: boolean;
  teachers: {
    id: string;
    fullName: string;
    areaId: string | null;
    branchName: string | null;
    vocational: boolean;
    coordinator: boolean;
  }[];
}
