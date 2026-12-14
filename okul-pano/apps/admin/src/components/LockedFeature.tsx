import { FEATURE_TEXT, FEATURES, type Feature } from '@okulpano/shared';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth.tsx';
import { Lock } from './icons.tsx';
import { Button, Card } from './ui.tsx';

/**
 * Okulun paketinde olmayan özellik (tasarım B): sayfa yerine kısa tanıtım kartı. "Paket hakkında bilgi al" yalnızca
 * okul müdüründe (Platforma Yaz'a gider). Kayıtlar silinmez; paket dönünce her şey yerinde olur.
 */
export function LockedFeature({ feature, compact = false }: { feature: Feature; compact?: boolean }) {
  const { school } = useAuth();
  const navigate = useNavigate();
  return (
    <Card className={compact ? 'p-5' : 'mx-auto mt-6 max-w-lg p-6'}>
      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
          <Lock className="size-5" />
        </span>
        <div>
          <div className="text-xs font-bold text-amber-700 dark:text-amber-300">Profesyonel pakette</div>
          <h2 className="text-base font-extrabold">{FEATURES[feature]}</h2>
        </div>
      </div>
      <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">{FEATURE_TEXT[feature]}</p>
      <p className="mt-2 text-xs text-slate-500">Okulunuzun paketinde bu özellik yok. Daha önce girilen kayıtlar silinmedi; paket değişince yerinde olur.</p>
      {school?.role === 'owner' && (
        <div className="mt-4">
          <Button onClick={() => navigate('/platforma-yaz')}>Paket hakkında bilgi al</Button>
        </div>
      )}
    </Card>
  );
}
