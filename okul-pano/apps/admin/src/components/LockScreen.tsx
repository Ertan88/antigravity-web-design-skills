import { initials } from '@okulpano/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../lib/auth.tsx';
import { Button, PasswordInput } from './ui.tsx';

/**
 * Hareketsizlik kilidi. Altındaki sayfa kapatılmaz (yazılanlar kaybolmaz); yalnızca gizlenir ve klavyeyle, ekran
 * okuyucuyla da ulaşılamaz. Ayrı bir kapta çizilir: kilit ekranındaki tuşlar (ör. Esc) alttaki pencereyi kapatmaz.
 */
export function LockScreen({ name }: { name: string }) {
  const { me, unlock, logout } = useAuth();
  const [host] = useState(() => document.createElement('div'));
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const stop = (e: Event) => e.stopPropagation();
    // Odak kilit ekranının dışındaysa (ör. boş alana tıklandı) tuşlar alttaki sayfaya hiç ulaşmaz
    const block = (e: KeyboardEvent) => {
      if (!host.contains(e.target as Node)) e.stopImmediatePropagation();
    };
    host.addEventListener('keydown', stop);
    window.addEventListener('keydown', block, true);
    document.body.appendChild(host);
    const hidden = [...document.body.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el !== host && !el.inert);
    for (const el of hidden) {
      el.inert = true;
      el.style.visibility = 'hidden';
    }
    host.querySelector<HTMLInputElement>('input[type=password]')?.focus();
    return () => {
      for (const el of hidden) {
        el.inert = false;
        el.style.visibility = '';
      }
      host.removeEventListener('keydown', stop);
      window.removeEventListener('keydown', block, true);
      host.remove();
    };
  }, [host]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await unlock(password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ekran açılamadı.');
      setPassword('');
      setBusy(false);
    }
  };

  return createPortal(
    <div role="dialog" aria-modal="true" aria-labelledby="lock-name" className="fixed inset-0 z-[1000] flex items-center justify-center overflow-y-auto bg-canvas p-5">
      <form onSubmit={submit} className="w-full max-w-sm rounded-3xl bg-elevated p-7 text-center shadow-sm ring-1 ring-slate-200/70 dark:ring-white/12">
        <span aria-hidden="true" className="mx-auto mb-3 flex size-14 items-center justify-center rounded-full bg-tile-sky text-base font-extrabold text-tile-sky-ink">
          {initials(name)}
        </span>
        <h1 id="lock-name" className="text-lg font-extrabold">
          {name}
        </h1>
        <p className="mt-1 text-sm text-slate-500">30 dakikadır işlem yapılmadığı için ekran kilitlendi.</p>
        {/* Tarayıcı kayıtlı şifreyi doğru hesaba göre doldursun */}
        <input type="email" autoComplete="username" value={me?.user.email ?? ''} readOnly hidden />
        <div className="mt-5 text-left">
          <PasswordInput
            aria-label="Şifreniz"
            placeholder="Şifreniz"
            required
            autoComplete="current-password"
            value={password}
            invalid={Boolean(error)}
            onChange={(e) => setPassword(e.target.value)}
          />
          {error && (
            <p role="alert" className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
        </div>
        <Button type="submit" loading={busy} className="mt-3 w-full">
          Devam et
        </Button>
        <button type="button" className="mt-4 text-sm font-semibold text-slate-600 underline underline-offset-2" onClick={() => void logout()}>
          Başka hesapla giriş yap
        </button>
      </form>
    </div>,
    host,
  );
}
