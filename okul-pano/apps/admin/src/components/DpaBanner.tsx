import { DPA_PATH, DPA_VERSION, dpaAccepted, errorText } from '@okulpano/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useSchool, useSchoolPath } from '../lib/data.ts';
import { Lock } from './icons.tsx';
import { useToast } from './Toast.tsx';
import { Button } from './ui.tsx';

/**
 * Veri İşleme Sözleşmesi (tasarım A): okul adına onay yoksa ya da eski sürümdeyse yalnızca okul müdürüne sayfanın
 * üstünde şerit çıkar. Çalışmayı engellemez; onaylayınca kaybolur. Destek erişimiyle girene gösterilmez.
 */
export function DpaBanner() {
  const { school: access, schoolId } = useAuth();
  const school = useSchool();
  const path = useSchoolPath('dpa');
  const qc = useQueryClient();
  const toast = useToast();
  const accept = useMutation({
    mutationFn: () => api(path, { method: 'POST', body: { version: DPA_VERSION } }),
    onSuccess: () => {
      toast.success('Veri İşleme Sözleşmesi okul adına onaylandı');
      void qc.invalidateQueries({ queryKey: [schoolId, 'school'] });
    },
    onError: (e) => toast.error(errorText(e, 'Onaylanamadı')),
  });
  if (!school.data || access?.role !== 'owner' || access.support || dpaAccepted(school.data)) return null;
  const renewed = Boolean(school.data.dpaVersion);
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 bg-amber-100 px-4 py-2 text-center text-sm text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
      <Lock className="size-4 shrink-0" />
      <span>{renewed ? 'Veri İşleme Sözleşmesi güncellendi; onayınızı bekliyor.' : 'Veri İşleme Sözleşmesi onayınızı bekliyor.'}</span>
      <span className="flex gap-2">
        <a href={DPA_PATH} target="_blank" rel="noopener" className="inline-flex h-8 items-center rounded-lg px-3 font-semibold text-amber-900 underline dark:text-amber-200">
          Oku
        </a>
        <Button size="sm" loading={accept.isPending} onClick={() => accept.mutate()}>
          Onayla
        </Button>
      </span>
    </div>
  );
}
