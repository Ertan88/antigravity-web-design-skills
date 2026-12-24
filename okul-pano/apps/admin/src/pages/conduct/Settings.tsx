import { Stepper } from '../../components/numberControls.tsx';
import { type SchoolSettings } from '@okulpano/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useState } from 'react';
import { useToast } from '../../components/Toast.tsx';
import { Card, Toggle } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { useSchool, type School } from '../../lib/data.ts';

/** Okul ayarlarının adresi (useSchoolPath hook olduğu için mutasyon içinde kullanılamaz) */
const schoolRoot = (schoolId: string | null) => `/api/schools/${schoolId}`;

/* ---------- Gözlem ayarları: rehberlik uyarısı ve dönemler ---------- */

export function ConductSettingsCards({ settings, onSave }: { settings: SchoolSettings | undefined; onSave: (s: Partial<SchoolSettings>) => void }) {
  const rule = settings?.conductAlert ?? { enabled: true, days: 7, minus: 3 };
  const [days, setDays] = useState(String(rule.days));
  const [minus, setMinus] = useState(String(rule.minus));
  return (
    <>
      <Card className="p-5">
        <div className="text-lg font-extrabold tracking-tight">Rehberlik uyarısı</div>
        <p className="mt-1 mb-4 text-sm text-slate-500">
          Rehber öğretmene sessizce haber verilir; okulda rehber öğretmen yoksa idareye gider. Aynı öğrenci için uyarı, görüşüldü işaretlenene kadar tekrar açılmaz.
        </p>
        <Toggle checked={rule.enabled} onChange={(v) => onSave({ conductAlert: { ...rule, enabled: v } })} label="Uyarı açık" />
        <div className={clsx('mt-4 flex flex-wrap items-center gap-2 text-sm font-semibold', !rule.enabled && 'opacity-50')}>
          Bir öğrenci
          <Stepper
            min={1}
            max={60}
            value={Number(days)}
            onChange={(n) => setDays(String(n))}
            onCommit={(n) => n !== '' && n !== rule.days && onSave({ conductAlert: { ...rule, days: n } })}
            aria-label="Gün"
            disabled={!rule.enabled}
          />
          gün içinde
          <Stepper
            min={1}
            max={20}
            value={Number(minus)}
            onChange={(n) => setMinus(String(n))}
            onCommit={(n) => n !== '' && n !== rule.minus && onSave({ conductAlert: { ...rule, minus: n } })}
            aria-label="Eksi sayısı"
            disabled={!rule.enabled}
          />
          eksi alırsa haber ver.
        </div>
      </Card>
    </>
  );
}

/**
 * Gözlem kayıtlarının saklama süresi (KVKK) ve rehberlik uyarısı: Genel Ayarlar › Öğrenci işlemleri sekmesinde.
 * Her değişiklik hemen kaydedilir.
 */
export function ConductDataSettings() {
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const school = useSchool();
  const retention = school.data?.settings.conductRetention ?? 'year';
  const save = useMutation({
    mutationFn: (settings: Partial<SchoolSettings>) => api<School>(schoolRoot(schoolId), { method: 'PATCH', body: { settings } }),
    onSuccess: (data) => {
      qc.setQueryData([schoolId, 'school'], data);
      toast.success('Kaydedildi');
    },
    onError: (e) => toast.error(e.message),
  });
  if (!school.data) return null;
  return (
    <div className="grid gap-4">
          <Card className="p-5">
            <div className="text-lg font-extrabold tracking-tight">Saklama süresi (KVKK)</div>
            <p className="mt-1 mb-4 text-sm text-slate-500">
              Gözlem kayıtları yalnızca öğretmenler, rehber öğretmenler ve idare tarafından görülür; veliler ve pano görmez. Kayıtların gereğinden uzun saklanmaması önerilir.
            </p>
            <Toggle
              checked={retention === 'year'}
              onChange={(v) => save.mutate({ conductRetention: v ? 'year' : 'keep' })}
              label="Öğretim yılı sonunda kayıtları sil"
              description="Yeni öğretim yılı başlayınca (1 Eylül) önceki yılın gözlem kayıtları ve rehberlik uyarıları kendiliğinden silinir. Ayın öğrencisi seçimleri kalır."
            />
          </Card>
      <ConductSettingsCards settings={school.data.settings} onSave={(x) => save.mutate(x)} />
    </div>
  );
}
