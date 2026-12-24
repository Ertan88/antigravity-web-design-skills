import { errorText } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Pencil } from '../../components/icons.tsx';
import { useToast } from '../../components/Toast.tsx';
import { Alert, Button, DeleteButton, IconButton, Input, Modal } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { useSchoolPath } from '../../lib/data.ts';
import { monthLabel } from './calendar.tsx';

type Areas = { from: string; areas: { name: string; count: number }[] };

/** Nöbet yeri ve kat adı karşılaştırması (sunucudakiyle aynı): büyük/küçük harf ve boşluklar önemsiz */
const key = (s: string) => s.toLocaleUpperCase('tr').replace(/\s+/g, '');

/**
 * Nöbet yerleri: geçerli aydan başlayarak bütün yerler ve kaç nöbette geçtikleri. Kalemle yerin adı değiştirilir;
 * aynı adlı kattaki sınıf tahtaları ve kat planı da yeni adı alır (sunucu: duties/areas/rename). Çöp kutusu yeri bu
 * aralıktaki bütün nöbetleriyle siler (duties/areas/remove); toplu iş olduğu için basılı tutularak onaylanır.
 */
export function AreasModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const path = useSchoolPath('duties');
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: [schoolId, 'duties', 'areas'], queryFn: () => api<Areas>(`${path}/areas`), enabled: open && Boolean(schoolId) });
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const areas = list.data?.areas ?? [];
  const to = name.trim().replace(/\s+/g, ' ');
  const merge = editing && key(to) !== key(editing) ? areas.find((a) => key(a.name) === key(to)) : undefined;
  const start = (n: string) => {
    setEditing(n);
    setName(n);
    setError(null);
  };
  const close = () => {
    setEditing(null);
    setError(null);
    onClose();
  };
  const save = async () => {
    if (!editing || !to || to === editing) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ duties: number; boards: number; name: string; merged: boolean }>(`${path}/areas/rename`, { method: 'POST', body: { from: editing, to } });
      await Promise.all([qc.invalidateQueries({ queryKey: [schoolId, 'duties'] }), qc.invalidateQueries({ queryKey: [schoolId, 'boards'] })]);
      const boards = r.boards ? ` ${r.boards} sınıf tahtasının katı da değişti.` : '';
      toast.success(r.merged ? `“${editing}” nöbetleri “${r.name}” yerine taşındı (${r.duties} nöbet).${boards}` : `“${editing}” adı “${r.name}” oldu (${r.duties} nöbet).${boards}`);
      setEditing(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (a: Areas['areas'][number]) => {
    try {
      const r = await api<{ removed: number }>(`${path}/areas/remove`, { method: 'POST', body: { name: a.name, count: a.count } });
      toast.success(`“${a.name}” silindi (${r.removed} nöbet).`);
    } catch (e) {
      toast.error(errorText(e));
    }
    await qc.invalidateQueries({ queryKey: [schoolId, 'duties'] });
  };
  return (
    <Modal
      open={open}
      onClose={close}
      title="Nöbet yerleri"
      description={list.data ? `${monthLabel(list.data.from)} ve sonraki aylar. Ad değişince aynı adlı kattaki sınıf tahtaları ve kat planı da yeni adı alır.` : undefined}
      footer={
        <Button variant="secondary" onClick={close}>
          Kapat
        </Button>
      }
    >
      {list.isLoading ? (
        <p className="text-sm text-slate-500">Yükleniyor…</p>
      ) : !areas.length ? (
        <p className="text-sm text-slate-500">Bu ay ve sonrasında nöbet yeri yok.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {areas.map((a) =>
            editing === a.name ? (
              <li key={a.name} className="grid gap-2 py-2.5">
                <Input aria-label={`${a.name} için yeni ad`} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus onKeyDown={(e) => e.key === 'Enter' && void save()} />
                {merge && <Alert>{`“${merge.name}” adında bir nöbet yeri zaten var. Kaydedince iki yer birleşir.`}</Alert>}
                {error && <Alert tone="red">{error}</Alert>}
                <div className="flex justify-end gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setEditing(null)}>
                    Vazgeç
                  </Button>
                  <Button size="sm" onClick={save} loading={busy} disabled={!to || to === a.name}>
                    Kaydet
                  </Button>
                </div>
              </li>
            ) : (
              <li key={a.name} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{a.name}</span>
                <span className="shrink-0 text-xs text-slate-500">{a.count} nöbet</span>
                <IconButton label={`${a.name} adını değiştir`} onClick={() => start(a.name)} disabled={Boolean(editing)}>
                  <Pencil className="size-4" />
                </IconButton>
                <DeleteButton
                  label={`${a.name} nöbet yerini sil`}
                  what={`“${a.name}”`}
                  message={`${monthLabel(list.data!.from)} ve sonraki aylarda bu yere yazılmış ${a.count} nöbet de silinir. Geçmiş aylar değişmez. Bu işlem geri alınamaz.`}
                  hold
                  disabled={Boolean(editing)}
                  onConfirm={() => void remove(a)}
                />
              </li>
            ),
          )}
        </ul>
      )}
    </Modal>
  );
}
