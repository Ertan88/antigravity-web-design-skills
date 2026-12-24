import { SettingsLink } from '../../components/SettingsLink.tsx';
import { CONDUCT_GROUPS, SCHOOL_LEVELS, conductCriterionSchema, type ConductGroup, type SchoolLevel } from '@okulpano/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ClipboardCheck, Download, Pencil, Plus } from '../../components/icons.tsx';
import { useState } from 'react';
import { useToast } from '../../components/Toast.tsx';
import {
  Alert,
  Button,
  Card,
  DeleteButton,
  EmptyState,
  Field,
  IconButton,
  Input,
  Modal,
  PageHeader,
  Segmented,
  Select,
  Spinner,
  Table,
  Td,
  Toggle,
} from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { useSchoolPath } from '../../lib/data.ts';
import { type Criterion, type ConductClass, signed, LEVEL_OPTIONS, NetPill } from './shared.tsx';

/* ---------- Gözlem Kriterleri ---------- */

export type CriterionForm = { group: ConductGroup; label: string; points: number; noteRequired: boolean };

export function ConductCriteria() {
  const { schoolId } = useAuth();
  const path = useSchoolPath('conduct');
  const qc = useQueryClient();
  const toast = useToast();
  const [level, setLevel] = useState<SchoolLevel | null>(null);
  const classes = useQuery({ queryKey: [schoolId, 'conduct', 'classes'], queryFn: () => api<ConductClass[]>(`${path}/classes`) });
  const lv = level ?? classes.data?.[0]?.level ?? 'high';
  const list = useQuery({ queryKey: [schoolId, 'conduct', 'criteria', lv], queryFn: () => api<Criterion[]>(`${path}/criteria?level=${lv}`) });
  const [editing, setEditing] = useState<Criterion | 'new' | null>(null);
  const [form, setForm] = useState<CriterionForm>({ group: 'academic', label: '', points: 1, noteRequired: false });
  const [error, setError] = useState<string | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: [schoolId, 'conduct'] });

  const template = useMutation({
    mutationFn: () => api<{ added: number }>(`${path}/criteria/template`, { method: 'POST', body: { level: lv } }),
    onSuccess: (r) => {
      toast.success(r.added ? `${r.added} kriter eklendi` : 'Hazır şablondaki kriterlerin hepsi zaten var');
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Partial<Criterion> }) => api(`${path}/criteria/${id}`, { method: 'PATCH', body }),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`${path}/criteria/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Kriter silindi; geçmiş kayıtlar korunur');
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const save = useMutation({
    mutationFn: (body: unknown) => (editing && editing !== 'new' ? api(`${path}/criteria/${editing.id}`, { method: 'PATCH', body }) : api(`${path}/criteria`, { method: 'POST', body })),
    onSuccess: () => {
      setEditing(null);
      refresh();
    },
    onError: (e) => setError(e.message),
  });
  const levelAttention = (classes.data ?? []).filter((c) => c.levelSet || c.nameLevel === false);
  const setClassLevel = useMutation({
    mutationFn: ({ id, level }: { id: string; level: SchoolLevel | null }) => api(`${path}/classes/${id}`, { method: 'PATCH', body: { level } }),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });
  const openForm = (c: Criterion | 'new') => {
    setError(null);
    setForm(c === 'new' ? { group: 'academic', label: '', points: 1, noteRequired: false } : { group: c.group, label: c.label, points: c.points, noteRequired: c.noteRequired });
    setEditing(c);
  };
  const submit = () => {
    const parsed = conductCriterionSchema.safeParse({ ...form, level: lv, isActive: editing && editing !== 'new' ? editing.isActive : true });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Geçersiz');
    save.mutate(parsed.data);
  };

  return (
    <>
      <PageHeader
        title="Gözlem Kriterleri"
        description="Öğretmenlerin artı ve eksi verirken seçtiği davranışlar. Her okul düzeyinin (ilkokul, ortaokul, lise) kendi listesi vardır; bir sınıf, düzeyindeki kriterleri görür."
        actions={
          <>
            <Button variant="secondary" icon={<Download className="size-4" />} loading={template.isPending} onClick={() => template.mutate()}>
              Hazır şablonu yükle
            </Button>
            <Button icon={<Plus className="size-4" />} onClick={() => openForm('new')}>
              Kriter ekle
            </Button>
          </>
        }
      />
      <div className="space-y-5">
        <Segmented value={lv} onChange={setLevel} options={LEVEL_OPTIONS} />
        <Card>
          {list.isLoading ? (
            <Spinner />
          ) : !list.data?.length ? (
            <EmptyState
              icon={<ClipboardCheck className="size-6" />}
              title={`${SCHOOL_LEVELS[lv]} için kriter yok`}
              description="Hazır şablonu yükleyip okulunuza göre düzenleyebilir ya da kendi kriterlerinizi ekleyebilirsiniz."
              action={
                <Button loading={template.isPending} onClick={() => template.mutate()}>
                  Hazır şablonu yükle
                </Button>
              }
            />
          ) : (
            <Table head={['Grup', 'Kriter', 'Puan', 'Not', 'Açık', '']}>
              {list.data.map((c) => (
                <tr key={c.id} className={clsx(!c.isActive && 'opacity-50')}>
                  <Td className="text-slate-500">{CONDUCT_GROUPS[c.group]}</Td>
                  <Td className="font-bold text-ink">{c.label}</Td>
                  <Td>
                    <NetPill n={c.points} />
                  </Td>
                  <Td className="text-slate-500">{c.noteRequired ? 'Zorunlu' : 'İsteğe bağlı'}</Td>
                  <Td>
                    <Toggle checked={c.isActive} onChange={(v) => patch.mutate({ id: c.id, body: { isActive: v } })} name={`${c.label} açık`} />
                  </Td>
                  <Td className="text-right whitespace-nowrap">
                    <IconButton label="Düzenle" onClick={() => openForm(c)}>
                      <Pencil className="size-4" />
                    </IconButton>
                    <DeleteButton what="Bu kriter" onConfirm={() => remove.mutate(c.id)} />
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <div className="grid gap-5 lg:grid-cols-2">
          {/* Düzey sınıf adından anlaşılır (9-A → Lise); kart yalnızca anlaşılamayan ya da elle değiştirilmiş sınıf varsa görünür */}
          {levelAttention.length > 0 && (
            <Card className="p-5">
              <div className="text-lg font-extrabold tracking-tight">Sınıf düzeyleri</div>
              <p className="mt-1 mb-3 text-sm text-slate-500">
                {levelAttention.some((c) => !c.nameLevel)
                  ? `${levelAttention.filter((c) => !c.nameLevel).length} sınıfın düzeyi adından anlaşılamadı (ör. Anasınıfı, Özel Eğitim). Bu sınıfların düzeyini seçin.`
                  : 'Bu sınıfların düzeyi elle değiştirildi. "Otomatik" seçilirse addan anlaşılan düzey kullanılır.'}
              </p>
              <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
                {levelAttention.map((c) => (
                  <div key={c.id} className="flex items-center gap-3 py-2">
                    <span className="w-24 font-bold">{c.name}</span>
                    <Select
                      value={c.levelSet ? c.level : ''}
                      onChange={(e) => setClassLevel.mutate({ id: c.id, level: (e.target.value || null) as SchoolLevel | null })}
                      className="w-56"
                      aria-label={`${c.name} düzeyi`}
                    >
                      <option value="">Otomatik ({SCHOOL_LEVELS[c.level]})</option>
                      {LEVEL_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                ))}
              </div>
            </Card>
          )}
          <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div className="min-w-0">
              <div className="font-extrabold text-ink">Saklama süresi ve rehberlik uyarısı</div>
              <p className="text-sm text-slate-500">Kayıtların öğretim yılı sonunda silinmesi ve kısa sürede çok eksi alan öğrenci uyarısı.</p>
            </div>
            <SettingsLink tab="ogrenci" label="Ayarları aç" />
          </Card>
        </div>
      </div>

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? `${SCHOOL_LEVELS[lv]} · yeni kriter` : 'Kriteri düzenle'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              Vazgeç
            </Button>
            <Button loading={save.isPending} onClick={submit}>
              Kaydet
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {error && <Alert tone="red">{error}</Alert>}
          <Field label="Kriter adı">{(id) => <Input id={id} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} maxLength={60} placeholder="Ör. Derse katılım" />}</Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Grup">
              {(id) => (
                <Select id={id} value={form.group} onChange={(e) => setForm({ ...form, group: e.target.value as ConductGroup })}>
                  {(Object.keys(CONDUCT_GROUPS) as ConductGroup[]).map((g) => (
                    <option key={g} value={g}>
                      {CONDUCT_GROUPS[g]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Puan" help="−5 ile +5 arası; eksi puanlar olumsuz davranış içindir.">
              {(id) => (
                <Select id={id} value={form.points} onChange={(e) => {
                  const points = Number(e.target.value);
                  setForm({ ...form, points, noteRequired: points < 0 ? true : form.noteRequired });
                }}>
                  {[5, 4, 3, 2, 1, -1, -2, -3, -4, -5].map((n) => (
                    <option key={n} value={n}>
                      {signed(n)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <Toggle checked={form.noteRequired} onChange={(v) => setForm({ ...form, noteRequired: v })} label="Not zorunlu" description="Öğretmen kaydederken kısa bir açıklama yazar (eksi puanlarda önerilir)." />
        </div>
      </Modal>
    </>
  );
}
