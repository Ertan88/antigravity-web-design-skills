import { errorText } from '@okulpano/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useSchoolPath } from '../lib/data.ts';
import { formatDateTime } from '../lib/format.ts';
import { confirm } from './confirm.tsx';
import { useToast } from './Toast.tsx';
import { Button } from './ui.tsx';

/** Platformun istediği müdür değişikliği: süresi dolana kadar yalnızca okul müdürüne şerit çıkar, itiraz edebilir */
export function OwnerChangeBanner() {
  const { school, schoolId } = useAuth();
  const path = useSchoolPath('owner-change');
  const qc = useQueryClient();
  const toast = useToast();
  const isOwner = school?.role === 'owner' && !school.support;
  const key = [schoolId, 'owner-change'];
  const q = useQuery({ queryKey: key, queryFn: () => api<{ change: { newOwner: string; effectiveAt: string } | null }>(path), enabled: isOwner });
  const object = useMutation({
    mutationFn: () => api(`${path}/object`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('İtirazınız kaydedildi; müdür değişmeyecek');
      void qc.invalidateQueries({ queryKey: key });
    },
    onError: (e) => toast.error(errorText(e, 'İtiraz kaydedilemedi')),
  });
  const change = q.data?.change;
  if (!isOwner || !change) return null;
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 bg-amber-100 px-4 py-2 text-center text-sm text-amber-900">
      <span>
        Platform yöneticisi okul müdürünü {change.newOwner} olarak değiştirmek istiyor. İtiraz etmezseniz {formatDateTime(change.effectiveAt)} tarihinde geçerli olur.
      </span>
      <Button
        size="sm"
        loading={object.isPending}
        onClick={async () => {
          if (await confirm({ title: 'Değişikliğe itiraz edilsin mi?', message: 'Okul müdürü siz kalırsınız. Platform yöneticisine bildirilir.', confirmLabel: 'İtiraz et' })) object.mutate();
        }}
      >
        İtiraz et
      </Button>
    </div>
  );
}
