import { errorText } from '@okulpano/shared';
import { businessSchema, formatPhone, PHONE_TEMPLATE_ANY, trCompare } from '@okulpano/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useToast } from '../../components/Toast.tsx';
import { PhoneField } from '../../components/PhoneInput.tsx';
import { Alert, Button, Field, Input, Modal, Select, Textarea } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { useList, useSchoolPath, type Teacher } from '../../lib/data.ts';
import { type Business, type Area } from './types.ts';
import { type Candidates } from './Businesses.tsx';

export function BusinessForm({
  editing,
  manager,
  areas,
  onClose,
  onOpenAreas,
}: {
  editing: Business | "new" | null;
  manager: boolean;
  areas: Area[];
  onClose: () => void;
  onOpenAreas: () => void;
}) {
  const { schoolId } = useAuth();
  const path = useSchoolPath("internship/businesses");
  const candPath = useSchoolPath("internship/coordinator-candidates");
  const candidates = useQuery({
    queryKey: [schoolId, "internship", "candidates"],
    queryFn: () => api<Candidates>(candPath),
    enabled: manager && Boolean(editing),
  });
  const allTeachers = useList<Teacher>("teachers");
  const qc = useQueryClient();
  const toast = useToast();
  const EMPTY_FORM = {
    name: "",
    areaId: "",
    field: "",
    contactName: "",
    trainerName: "",
    formSigner: "contact" as "contact" | "trainer",
    phone: "",
    email: "",
    address: "",
    notes: "",
    coordinatorTeacherId: "",
  };
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const isNew = editing === "new";
  // Öğretmen var olan işletmenin yalnızca bilgilerini düzenler (alan ve koordinatör idarede)
  const infoOnly = !manager && !isNew;
  useEffect(() => {
    if (!editing) return;
    const b = editing === "new" ? null : editing;
    setForm(
      b
        ? {
            name: b.name,
            areaId: b.areaId ?? "",
            field: b.field ?? "",
            contactName: b.contactName ?? "",
            trainerName: b.trainerName ?? "",
            formSigner: b.formSigner ?? "contact",
            phone: formatPhone(b.phone),
            email: b.email ?? "",
            address: b.address ?? "",
            notes: b.notes ?? "",
            coordinatorTeacherId: b.coordinatorTeacherId ?? "",
          }
        : EMPTY_FORM,
    );
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);
  const save = useMutation({
    mutationFn: () => {
      // Dokunulmamış eski numara (ör. dahili yazılmış) başka alanların kaydını engellemez
      const old = isNew ? null : (editing as Business).phone;
      const samePhone = old !== null && form.phone === formatPhone(old);
      const parsed = businessSchema.safeParse({
        ...form,
        phone: samePhone ? "" : form.phone,
        areaId: form.areaId || null,
        coordinatorTeacherId: form.coordinatorTeacherId || null,
      });
      if (!parsed.success)
        throw new Error(
          parsed.error.issues[0]?.message ?? "Bilgileri kontrol edin.",
        );
      const body = samePhone ? { ...parsed.data, phone: old } : parsed.data;
      if (isNew) return api(path, { method: "POST", body });
      const id = (editing as Business).id;
      if (infoOnly) {
        const {
          name,
          field,
          contactName,
          trainerName,
          formSigner,
          phone,
          email,
          address,
          notes,
        } = body;
        return api(`${path}/${id}/info`, {
          method: "PATCH",
          body: {
            name,
            field,
            contactName,
            trainerName,
            formSigner,
            phone,
            email,
            address,
            notes,
          },
        });
      }
      return api(`${path}/${id}`, { method: "PATCH", body });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [schoolId, "internship"] });
      toast.success(isNew ? "İşletme eklendi" : "İşletme güncellendi");
      onClose();
    },
    onError: (e) => setError(errorText(e, "Kaydedilemedi.")),
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  // Koordinatör adayları: meslek branşlı öğretmenler (alana göre gruplu); seçili alanın öğretmenleri önce
  const cand = candidates.data;
  const listAll = cand?.fallback;
  const groups = useMemo(() => {
    if (!cand) return [];
    const teachers = listAll
      ? (allTeachers.data ?? [])
          .filter((t) => t.isActive)
          .map((t) => ({
            id: t.id,
            fullName: t.fullName,
            branchName: t.branch,
            areaId: null as string | null,
          }))
      : cand.teachers;
    const by = new Map<string, typeof teachers>();
    for (const t of teachers) {
      const g = t.branchName ?? "Branşı girilmemiş";
      by.set(g, [...(by.get(g) ?? []), t]);
    }
    const selectedArea = areas.find((a) => a.id === form.areaId)?.name;
    return [...by.entries()]
      .map(([g, list]) => ({
        g,
        list: list.sort((a, b) => trCompare(a.fullName, b.fullName)),
      }))
      .sort(
        (a, b) =>
          Number(b.g === selectedArea) - Number(a.g === selectedArea) ||
          trCompare(a.g, b.g),
      );
  }, [cand, listAll, allTeachers.data, areas, form.areaId]);

  return (
    <Modal
      open={Boolean(editing)}
      onClose={onClose}
      title={isNew ? "İşletme ekle" : "İşletmeyi düzenle"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Vazgeç
          </Button>
          <Button
            loading={save.isPending}
            disabled={!form.name.trim()}
            onClick={() => save.mutate()}
          >
            Kaydet
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert tone="red">{error}</Alert>}
        <Field label="İşletme adı">
          {(id) => (
            <Input id={id} value={form.name} onChange={set("name")} autoFocus />
          )}
        </Field>
        {manager ? (
          <>
            <Field
              label="Alan"
              help="Okulun meslek alanları (öğretmen branşlarından)."
            >
              {(id) => (
                <Select id={id} value={form.areaId} onChange={set("areaId")}>
                  <option value="">Seçilmedi</option>
                  {areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field
              label="Koordinatör öğretmen"
              help="Bu işletmedeki öğrencilerin devamını işaretler (mobil uygulamada ziyaret kaydı)."
            >
              {(id) => (
                <>
                  <Select
                    id={id}
                    value={form.coordinatorTeacherId}
                    onChange={set("coordinatorTeacherId")}
                  >
                    <option value="">Seçilmedi</option>
                    {groups.map(({ g, list }) => (
                      <optgroup key={g} label={g}>
                        {list.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.fullName}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </Select>
                  {cand?.fallback ? (
                    <div className="mt-1.5 text-xs text-amber-700">
                      Meslek branşı girilmiş öğretmen yok; bütün öğretmenler
                      listelendi.{" "}
                      <button
                        type="button"
                        className="font-bold underline"
                        onClick={onOpenAreas}
                      >
                        Branşları girin
                      </button>
                    </div>
                  ) : null}
                </>
              )}
            </Field>
          </>
        ) : (
          isNew && (
            <Alert tone="blue">
              İşletmenin alanı öğretmen kadrosundaki branşınızdan gelir;
              koordinatörü siz olursunuz.
            </Alert>
          )
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="İşletme yetkilisi">
            {(id) => (
              <Input
                id={id}
                value={form.contactName}
                onChange={set("contactName")}
              />
            )}
          </Field>
          <Field label="Usta öğretici / eğitici personel">
            {(id) => (
              <Input
                id={id}
                value={form.trainerName}
                onChange={set("trainerName")}
              />
            )}
          </Field>
          <Field
            label="Formları işletme adına imzalayan"
            help="Devam çizelgesi ve rehberlik formlarında işletme imza yerine bu kişinin adı yazılır."
            className="sm:col-span-2"
          >
            {(id) => (
              <Select
                id={id}
                value={form.formSigner}
                onChange={(e) =>
                  setForm({ ...form, formSigner: e.target.value as "contact" | "trainer" })
                }
                className="max-w-sm"
              >
                <option value="contact">
                  İşletme yetkilisi{form.contactName ? ` (${form.contactName})` : ""}
                </option>
                <option value="trainer">
                  Usta öğretici{form.trainerName ? ` (${form.trainerName})` : ""}
                </option>
              </Select>
            )}
          </Field>
          <PhoneField
            label="Telefon"
            template={PHONE_TEMPLATE_ANY}
            value={form.phone}
            onChange={(phone) => setForm((f) => ({ ...f, phone }))}
          />
          <Field label="E-posta">
            {(id) => (
              <Input
                id={id}
                value={form.email}
                onChange={set("email")}
                inputMode="email"
              />
            )}
          </Field>
        </div>
        <Field label="Adres">
          {(id) => (
            <Textarea
              id={id}
              value={form.address}
              onChange={set("address")}
              rows={2}
            />
          )}
        </Field>
        <Field
          label="Notlar"
          help="Giriş saati, servis, iş güvenliği gibi koordinatörün bilmesi gerekenler."
        >
          {(id) => (
            <Textarea
              id={id}
              value={form.notes}
              onChange={set("notes")}
              rows={3}
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}
