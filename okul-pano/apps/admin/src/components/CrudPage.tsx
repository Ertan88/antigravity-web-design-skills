import type { Permission } from '@okulpano/shared';
import clsx from 'clsx';
import { ArrowDown, ArrowUp, Plus, Search } from './icons.tsx';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { ZodType } from 'zod';
import { useAuth } from '../lib/auth.tsx';
import { useList, useResource } from '../lib/data.ts';
import { useForm } from '../lib/form.ts';
import { Alert, Button, Card, DeleteButton, EditButton, EmptyState, IconButton, Modal, PageHeader, Spinner, Table, Td, Toggle } from './ui.tsx';

export interface Column<T> {
  header: string;
  /** `index`: satırın listedeki sırası (0'dan) */
  cell: (row: T, index: number) => ReactNode;
  className?: string;
}

export type FormApi<F extends Record<string, unknown>> = ReturnType<typeof useForm<F>>;

/** Özel pencere (ör. adım adım duyuru): CrudPage'in açık/kapalı durumu, formu ve kaydetme işlemi */
export interface ModalApi<T, F extends Record<string, unknown>> {
  open: boolean;
  close: () => void;
  editing: T | null;
  form: FormApi<F>;
  /** Doğrulayıp kaydeder; başarılıysa pencereyi kapatır ve true döner */
  submit: () => Promise<boolean>;
  saving: boolean;
}

export interface CrudPageProps<T extends { id: string }, F extends Record<string, unknown>> {
  resource: string;
  /** Bildirimlerde kullanılan tekil ad: "Duyuru eklendi" */
  label: string;
  title: string;
  description: ReactNode;
  permission: Permission;
  icon: ReactNode;
  emptyTitle: string;
  emptyText: string;
  addLabel: string;
  columns: Column<T>[];
  /** Listeyi süzmek/sıralamak için */
  select?: (rows: T[]) => T[];
  /** Kayıt var ama süzgece uyan yoksa gösterilen boş durum (ör. "Bugün doğum günü olan öğrenci yok") */
  filteredEmpty?: { title: string; text?: string };
  toolbar?: ReactNode;
  /** Boş form; ?yeni=<değer> kısayolundaki değer verilir (ör. "ay": ayın öğrencisi) */
  emptyForm: (preset?: string | null) => F;
  toForm: (row: T) => F;
  toPayload: (form: F) => unknown;
  schema: ZodType;
  renderForm: (form: FormApi<F>, editing: T | null) => ReactNode;
  activeToggle?: boolean;
  reorderable?: boolean;
  modalSize?: 'md' | 'lg' | 'xl';
  rowActions?: (row: T) => ReactNode;
  headerActions?: ReactNode;
  /**
   * "Ekle" ve sayfa düğmeleri (Excel vb.) başlıkta değil, listenin üstündeki araç çubuğunda durur;
   * çok düğmeli sayfalarda düzenli görünüm için. Sıra: ekle, sonra headerActions.
   */
  actionsInToolbar?: boolean;
  /** Başlığın altında sekmeler (ör. Nöbet yerleri / Müdür yardımcısı) */
  tabs?: ReactNode;
  /** Verilirse liste kartının yerine gösterilir ve "ekle" düğmesi gizlenir (başka sekme açıkken) */
  replaceContent?: ReactNode;
  /** Kayıttan sonra özel mesaj (yoksa "… eklendi / güncellendi") */
  savedMessage?: (saved: T, isNew: boolean) => string | null;
  /** Verilirse ortak düzenleme penceresi yerine bu pencere kullanılır (ör. adım adım duyuru) */
  renderModal?: (api: ModalApi<T, F>) => ReactNode;
  /** Dışarıdan yeni kayıt penceresini hazır değerlerle açar (ör. taslaktan devam); `key` her istekte değişir */
  openRequest?: { values: F; key: number } | null;
  /** Dışarıdan bir kaydın düzenleme penceresini açar (ör. haftalık tablodaki öğretmen); `key` her istekte değişir */
  editRequest?: { id: string; key: number } | null;
  /** Düzenleme penceresinin alt satırında solda (ör. Sil); `close` pencereyi kapatır */
  modalFooterStart?: (editing: T | null, close: () => void) => ReactNode;
  /** Satır değiştirilebilir mi (düzenle, sil, yayın anahtarı); false ise yerine `lockedReason` ipucu görünür */
  rowEditable?: (row: T) => boolean;
  lockedReason?: string;
  /** Satırın görünümü: soluk (süresi dolmuş) ve yayın anahtarının durumu */
  rowState?: (row: T) => { dim?: boolean; toggle?: { checked: boolean; disabled: string } };
}

/**
 * Basit içerik türleri için ortak liste + düzenleme sayfası. Kayan yazı, sınavlar, öğretmenler,
 * sınıflar, izinler, öğrenciler ve nöbet bu bileşenle aynı davranışı paylaşır.
 */
export function CrudPage<T extends { id: string; isActive?: boolean }, F extends Record<string, unknown>>(p: CrudPageProps<T, F>) {
  const { can } = useAuth();
  const editable = can(p.permission);
  const list = useList<T>(p.resource);
  const ops = useResource<T>(p.resource, p.label, p.savedMessage);
  const form = useForm<F>(p.emptyForm());
  const [editing, setEditing] = useState<T | null>(null);
  const [open, setOpen] = useState(false);

  const rows = p.select ? p.select(list.data ?? []) : (list.data ?? []);
  const [params, setParams] = useSearchParams();

  const openNew = (preset?: string | null) => {
    setEditing(null);
    form.reset(p.emptyForm(preset));
    setOpen(true);
  };

  // Genel bakıştaki "Duyuru ekle" gibi kısayollar: ?yeni=1 ile form doğrudan açılır
  useEffect(() => {
    if (params.get('yeni') && editable) {
      openNew(params.get('yeni'));
      setParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Bildirimden gelen ?duzenle=<id>: liste yüklenince o kaydın formu açılır
  const editId = params.get('duzenle');
  useEffect(() => {
    if (!editId || !list.data) return;
    const row = list.data.find((r) => r.id === editId);
    const next = new URLSearchParams(params);
    next.delete('duzenle');
    setParams(next, { replace: true });
    if (row && rowOk(row)) openEdit(row);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId, list.data]);
  useEffect(() => {
    if (!p.openRequest) return;
    setEditing(null);
    form.reset(p.openRequest.values);
    setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.openRequest?.key]);
  useEffect(() => {
    if (!p.editRequest) return;
    const row = list.data?.find((r) => r.id === p.editRequest?.id);
    if (row && rowOk(row)) openEdit(row);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.editRequest?.key]);
  const openEdit = (row: T) => {
    setEditing(row);
    form.reset(p.toForm(row));
    setOpen(true);
  };

  const submit = async (): Promise<boolean> => {
    const payload = form.validate(p.schema, p.toPayload(form.values));
    if (!payload) return false;
    try {
      if (editing) await ops.update.mutateAsync({ id: editing.id, body: payload });
      else await ops.create.mutateAsync(payload);
      setOpen(false);
      return true;
    } catch (err) {
      form.fail(err);
      return false;
    }
  };

  const move = (index: number, dir: -1 | 1) => {
    const ids = rows.map((r) => r.id);
    const target = index + dir;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    ops.reorder.mutate(ids);
  };

  const saving = ops.create.isPending || ops.update.isPending;

  const rowOk = (row: T) => editable && (p.rowEditable ? p.rowEditable(row) : true);
  const toggle = (row: T) => {
    const locked = !rowOk(row) && editable;
    const st = locked ? { checked: Boolean(row.isActive), disabled: p.lockedReason ?? 'Bu kaydı değiştiremezsiniz' } : p.rowState?.(row).toggle;
    return (
      <span title={st?.disabled}>
        <Toggle
          checked={st ? st.checked : Boolean(row.isActive)}
          disabled={!editable || Boolean(st?.disabled)}
          onChange={(v) => ops.patch.mutate({ id: row.id, body: { isActive: v } })}
        />
      </span>
    );
  };

  const actions = (row: T, i: number) => (
    <div className="flex items-center justify-end gap-1.5">
      {p.rowActions?.(row)}
      {editable && p.reorderable && (
        <>
          <IconButton label="Yukarı taşı" disabled={i === 0} onClick={() => move(i, -1)}>
            <ArrowUp className="size-4" />
          </IconButton>
          <IconButton label="Aşağı taşı" disabled={i === rows.length - 1} onClick={() => move(i, 1)}>
            <ArrowDown className="size-4" />
          </IconButton>
        </>
      )}
      {rowOk(row) ? (
        <>
          <EditButton onClick={() => openEdit(row)} />
          <DeleteButton onConfirm={() => ops.remove.mutate(row.id)} />
        </>
      ) : (
        editable &&
        p.lockedReason && (
          <span className="text-xs text-slate-400" title={p.lockedReason}>
            Yalnızca görüntüleme
          </span>
        )
      )}
    </div>
  );

  return (
    <>
      <PageHeader
        title={p.title}
        description={p.description}
        actions={
          p.actionsInToolbar ? undefined : (
            <>
              {p.headerActions}
              {editable && !p.replaceContent && (
                <Button icon={<Plus className="size-4" />} onClick={() => openNew()}>
                  {p.addLabel}
                </Button>
              )}
            </>
          )
        }
      />

      {p.tabs && <div className="mb-4">{p.tabs}</div>}

      {!editable && (
        <div className="mb-4">
          <Alert tone="blue">Bu bölümü görüntüleyebilirsiniz; değişiklik yapma yetkiniz yok.</Alert>
        </div>
      )}

      {p.replaceContent ?? (
      <Card>
        {p.actionsInToolbar && (
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50/70 px-5 py-3">
            {editable && (
              <Button size="sm" icon={<Plus className="size-4" />} onClick={() => openNew()}>
                {p.addLabel}
              </Button>
            )}
            {p.headerActions}
          </div>
        )}
        {p.toolbar && <div className="border-b border-slate-100 px-5 py-3">{p.toolbar}</div>}
        {list.isLoading ? (
          <Spinner />
        ) : list.isError ? (
          <div className="p-5">
            <Alert tone="red">{list.error.message}</Alert>
          </div>
        ) : rows.length === 0 && (list.data?.length ?? 0) > 0 && p.filteredEmpty ? (
          <EmptyState icon={<Search className="size-6" />} title={p.filteredEmpty.title} description={p.filteredEmpty.text} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={p.icon}
            title={p.emptyTitle}
            description={p.emptyText}
            action={
              editable && (
                <Button icon={<Plus className="size-4" />} onClick={() => openNew()}>
                  {p.addLabel}
                </Button>
              )
            }
          />
        ) : (
          <>
            {/* Masaüstü: tablo */}
            <div className="hidden md:block">
              <Table head={[...p.columns.map((c) => c.header), ...(p.activeToggle ? ['Yayında'] : []), '']}>
                {rows.map((row, i) => (
                  <tr key={row.id} className={p.rowState?.(row).dim ? 'opacity-55 hover:opacity-80' : 'hover:bg-slate-50/60'}>
                    {p.columns.map((c, ci) => (
                      <Td key={ci} className={c.className}>
                        {c.cell(row, i)}
                      </Td>
                    ))}
                    {p.activeToggle && <Td>{toggle(row)}</Td>}
                    <Td className="w-px whitespace-nowrap text-right">{actions(row, i)}</Td>
                  </tr>
                ))}
              </Table>
            </div>
            {/* Telefon: kart listesi */}
            <ul className="divide-y divide-slate-100 md:hidden">
              {rows.map((row, i) => {
                const [main, ...rest] = p.columns;
                return (
                  <li key={row.id} className={clsx("space-y-3 px-4 py-4", p.rowState?.(row).dim && "opacity-55")}>
                    {main && <div>{main.cell(row, i)}</div>}
                    {rest.length > 0 && (
                      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                        {rest.map((c, ci) => (
                          <Fragment key={ci}>
                            <dt className="text-xs font-medium text-slate-400 uppercase">{c.header}</dt>
                            <dd className="min-w-0">{c.cell(row, i)}</dd>
                          </Fragment>
                        ))}
                      </dl>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      {p.activeToggle ? toggle(row) : <span />}
                      {actions(row, i)}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>
      )}

      {p.renderModal ? (
        p.renderModal({ open, close: () => setOpen(false), editing, form, submit, saving })
      ) : (
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? `${p.label} düzenle` : p.addLabel}
        size={p.modalSize}
        footer={
          <>
            {p.modalFooterStart && <div className="mr-auto">{p.modalFooterStart(editing, () => setOpen(false))}</div>}
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Vazgeç
            </Button>
            <Button loading={saving} onClick={() => void submit()}>
              Kaydet
            </Button>
          </>
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {form.errors._form && <Alert tone="red">{form.errors._form}</Alert>}
          {p.renderForm(form, editing)}
          <button type="submit" className="hidden" />
        </form>
      </Modal>
      )}
    </>
  );
}
