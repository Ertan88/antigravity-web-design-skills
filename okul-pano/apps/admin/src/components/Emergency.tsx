import { confirm } from './confirm.tsx';
import { EMERGENCY_INFO, EMERGENCY_TYPES, emergencyReachText, type EmergencyReach, type EmergencyType } from '@okulpano/shared';
// Siren tarayıcıya özgü (AudioContext): sunucu tarafı paketlere girmesin diye ayrı giriş noktasından
import { startWailSiren } from '@okulpano/shared/siren';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { CloudLightning, Flame, Lock, LogOut, OctagonAlert, PlayCircle, Siren, TriangleAlert, type LucideIcon } from './icons.tsx';
import { useState } from 'react';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { timeAgo } from '../lib/format.ts';
import { useToast } from './Toast.tsx';
import { Button, Field, Input, Modal, Toggle } from './ui.tsx';

interface ActiveEmergency {
  type: EmergencyType;
  message: string | null;
  sound: boolean;
  startedAt: string;
  startedBy: string | null;
}

const ICONS: Record<EmergencyType, LucideIcon> = {
  earthquake: CloudLightning,
  fire: Flame,
  evacuation: LogOut,
  lockdown: Lock,
  custom: OctagonAlert,
};

/** Panodaki sirenin aynısı, 4,5 sn (bir tam dalga): bu bilgisayarın hoparlörünü / ses ayarını denemek için */
function playSirenSample() {
  const ctx = new AudioContext();
  const stop = startWailSiren(ctx, 0.25);
  setTimeout(() => {
    stop();
    setTimeout(() => void ctx.close(), 400);
  }, 4500);
}

/** Okulun etkin acil durumu; paneldeki herkes görür, sık yoklanır */
function useEmergency() {
  const { schoolId } = useAuth();
  return useQuery({
    queryKey: [schoolId, 'emergency'],
    queryFn: () => api<ActiveEmergency | null>(`/api/schools/${schoolId}/emergency`),
    enabled: Boolean(schoolId),
    refetchInterval: 10_000,
  });
}

function useEmergencyMutations() {
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const refresh = () => void qc.invalidateQueries({ queryKey: [schoolId, 'emergency'] });
  const start = useMutation({
    mutationFn: (body: { type: EmergencyType; message: string | null; sound: boolean }) => api<{ reach?: EmergencyReach }>(`/api/schools/${schoolId}/emergency`, { method: 'POST', body }),
    onSuccess: (r) => {
      refresh();
      // Yalnızca gerçekte olan (KURALLAR 3.8): bağlı olmayan panolar ve tahtalar ayrı sayılır
      const t = r.reach ? emergencyReachText(r.reach) : null;
      if (t?.tone === 'success') toast.success(t.text);
      else if (t) toast.warning(t.text);
      else toast.success('Acil durum başlatıldı');
    },
    onError: (e) => toast.error(e.message),
  });
  const stop = useMutation({
    mutationFn: () => api(`/api/schools/${schoolId}/emergency`, { method: 'DELETE' }),
    onSuccess: () => {
      refresh();
      toast.success('Acil durum bitirildi; bağlı panolar ve tahtalar normal görünümüne döner.');
    },
    onError: (e) => toast.error(e.message),
  });
  return { start, stop };
}

/** Ana sayfanın üst çubuğundaki kırmızı düğme: acil durum başlatma penceresi (diğer sayfalarda yoktur, KURALLAR 3.3) */
export function EmergencyButton() {
  const { can, schoolId } = useAuth();
  const active = useEmergency();
  const { start } = useEmergencyMutations();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<EmergencyType>('earthquake');
  const [message, setMessage] = useState('');
  const [sound, setSound] = useState(true);
  if (!schoolId || !can('emergency.manage') || active.data) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Acil durum"
        className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-red-600 px-3 text-sm font-bold text-white shadow-[0_1px_2px_rgba(220,38,38,0.4)] transition hover:bg-alarm-deep"
      >
        <Siren className="size-4" />
        <span className="hidden sm:inline">Acil durum</span>
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Acil durum uyarısı"
        description="Bütün panolar anında tam ekran kırmızı uyarıya geçer; siz bitirene kadar öyle kalır."
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Vazgeç
            </Button>
            <Button
              variant="danger"
              icon={<Siren className="size-4" />}
              loading={start.isPending}
              onClick={() =>
                start.mutate(
                  { type, message: message.trim() || null, sound },
                  {
                    onSuccess: () => {
                      setOpen(false);
                      setMessage('');
                    },
                  },
                )
              }
            >
              Bütün panolarda başlat
            </Button>
          </>
        }
      >
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {EMERGENCY_TYPES.map((x) => {
              const Icon = ICONS[x];
              return (
                <button
                  key={x}
                  type="button"
                  onClick={() => setType(x)}
                  className={clsx(
                    'flex flex-col items-center gap-2 rounded-xl p-3 text-sm font-semibold ring-1 transition',
                    type === x ? 'bg-red-50 text-red-700 ring-2 ring-red-500' : 'text-slate-600 ring-slate-200 hover:ring-slate-300',
                  )}
                >
                  <Icon className="size-6" />
                  {EMERGENCY_INFO[x].label}
                </button>
              );
            })}
          </div>
          <div className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600 ring-1 ring-slate-200">
            <div className="mb-1 font-bold text-red-700">{EMERGENCY_INFO[type].title}</div>
            {EMERGENCY_INFO[type].instructions.join(' · ')}
          </div>
          <Field label="Ek mesaj (isteğe bağlı)" help="ör. Toplanma alanı: arka bahçe">
            {(id) => <Input id={id} value={message} maxLength={200} onChange={(e) => setMessage(e.target.value)} />}
          </Field>
          <Toggle
            checked={sound}
            onChange={setSound}
            label="Sesli uyarı (siren)"
            description="Panoya bağlı hoparlörden siren çalar. Kiosk komutuyla açılan panolarda doğrudan çalar; normal tarayıcı sekmesinde ekrana bir kez dokunmak gerekebilir. Paneldeki küçük önizleme sessizdir."
          />
          <button type="button" onClick={playSirenSample} className="inline-flex items-center gap-1.5 text-sm font-semibold text-red-700 hover:text-red-800">
            <PlayCircle className="size-4" /> Sireni dinle (5 sn)
          </button>
        </div>
      </Modal>
    </>
  );
}

/** Acil durum yayındayken panelin en üstünde kırmızı bant */
export function EmergencyBanner() {
  const { can } = useAuth();
  const active = useEmergency();
  const { stop } = useEmergencyMutations();
  const e = active.data;
  if (!e) return null;
  return (
    <div className="bg-red-600 text-white">
      <div className="mx-auto flex w-full max-w-[1680px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 sm:px-6 lg:px-8">
        <span className="inline-flex items-center gap-2 font-bold">
          <TriangleAlert className="size-5 animate-pulse" />
          ACİL DURUM YAYINDA: {EMERGENCY_INFO[e.type].title}
        </span>
        <span className="text-sm text-red-100">
          {e.message && <>“{e.message}” · </>}
          {e.startedBy ?? 'Okul idaresi'} · {timeAgo(e.startedAt)} başlattı{e.sound ? ' · siren açık' : ''}
        </span>
        {can('emergency.manage') && (
          <button
            type="button"
            disabled={stop.isPending}
            onClick={async () => {
              // Mobildeki gibi: acil durumu bitirmek için basılı tutmak gerekir (KURALLAR 3.5)
              const ok = await confirm({
                title: 'Acil durum bitirilsin mi?',
                message: 'Panolardaki acil durum ekranı kapanır, normal yayın döner.',
                tone: 'warning',
                hold: true,
                holdLabel: 'Bitirmek için basılı tutun',
              });
              if (ok) stop.mutate();
            }}
            className="ml-auto rounded-lg bg-white px-3 py-1.5 text-sm font-bold text-alarm-deep shadow transition hover:bg-red-50 disabled:opacity-60"
          >
            Acil durumu bitir
          </button>
        )}
      </div>
    </div>
  );
}
