import { PASSWORD_LEVELS, passwordLevel, passwordRules, type PasswordRule } from '@okulpano/shared';
import clsx from 'clsx';
import { Check, X } from './icons.tsx';

const BAR = ['', 'bg-red-600 dark:bg-red-500', 'bg-amber-500', 'bg-emerald-500', 'bg-emerald-600 dark:bg-emerald-400'];

/** Yeni şifre kutularının altında: kural listesi ve güç çubuğu. `context`: kişinin adı, e-postası, okul adı */
export function PasswordRules({ password, context, extra = [] }: { password: string; context?: (string | null | undefined)[]; extra?: { label: string; ok: boolean | null }[] }) {
  const level = passwordLevel(password, context);
  const list: (Omit<PasswordRule, 'ok'> & { ok: boolean | null })[] = [...passwordRules(password, context), ...extra];
  return (
    <div>
      <div className="flex gap-1.5" role="img" aria-label={level ? `Şifre gücü: ${PASSWORD_LEVELS[level]}` : 'Şifre gücü'}>
        {[1, 2, 3, 4].map((n) => (
          <span key={n} className={clsx('h-1.5 flex-1 rounded-full transition-colors', n <= level ? BAR[level] : 'bg-slate-200 dark:bg-white/15')} />
        ))}
      </div>
      <ul className="mt-2.5 space-y-1 text-xs font-semibold" aria-label="Şifre kuralları">
        {list.map((r) => (
          <li key={r.label} className={clsx('flex items-center gap-1', r.ok ? 'text-emerald-700 dark:text-emerald-400' : r.bad ? 'text-red-600 dark:text-red-400' : 'text-slate-500')}>
            {r.ok ? (
              <Check className="size-3.5" aria-hidden="true" />
            ) : r.bad ? (
              <X className="size-3.5" aria-hidden="true" />
            ) : (
              <span className="mx-1 size-1.5 rounded-full bg-current" aria-hidden="true" />
            )}
            {r.label}
            <span className="sr-only">{r.ok ? ' (tamam)' : ''}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
