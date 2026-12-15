import { Check } from './icons.tsx';
import { useState, type FormEvent } from 'react';
import { api } from '../lib/api.ts';
import { forgetLoginPassword, loginPasswordHint, useAuth } from '../lib/auth.tsx';
import { BrandMark, BrandName } from './Brand.tsx';
import { Alert, Button, Field, PasswordInput } from './ui.tsx';

/** Şifre kuralları (sunucudaki initialPasswordSchema ile aynı) */
function rules(password: string, temp: string | null) {
  return [
    { label: 'En az 8 karakter', ok: password.length >= 8 },
    { label: 'Rakam var', ok: /\d/.test(password) },
    // Geçici şifre bilinmiyorsa (sayfa yenilendi) bu madde kaydederken sunucuda denetlenir
    { label: 'Geçici şifreden farklı', ok: temp === null ? null : password.length > 0 && password !== temp },
  ];
}

/**
 * Geçici şifreyle (idarenin verdiği ya da sıfırladığı şifreyle) giriş yapan kişi, panel açılmadan önce yalnızca
 * kendisinin bildiği bir şifre belirler. Belirlenince diğer cihazlardaki oturumlar kapanır.
 */
export function InitialPassword() {
  const { me, adoptAccessToken, logout } = useAuth();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const temp = loginPasswordHint();
  const list = rules(password, temp);
  const mismatch = repeat.length > 0 && repeat !== password;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (list.some((r) => r.ok === false)) return setError('Şifre aşağıdaki kurallara uymuyor.');
    if (password !== repeat) return setError('İki şifre aynı değil.');
    setBusy(true);
    try {
      const res = await api<{ accessToken: string }>('/api/me/initial-password', { method: 'POST', body: { newPassword: password } });
      forgetLoginPassword();
      await adoptAccessToken(res.accessToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Şifre kaydedilemedi.');
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-slate-50 px-6 py-12">
      <form onSubmit={submit} className="w-full max-w-sm space-y-5 rounded-3xl bg-surface p-7 shadow-sm ring-1 ring-slate-200/70 dark:ring-white/10">
        <div className="flex items-center gap-2.5">
          <BrandMark className="size-9" />
          <BrandName className="text-lg font-extrabold tracking-tight text-ink" />
        </div>
        <div>
          <h1 className="text-2xl leading-tight font-extrabold tracking-[-0.02em]">Kendi şifrenizi belirleyin</h1>
          <p className="mt-1.5 text-sm text-slate-500">
            Hesabınız geçici şifreyle açıldı. Devam etmek için yalnızca sizin bildiğiniz bir şifre belirleyin.
          </p>
          {me && <p className="mt-2 text-xs font-semibold text-slate-500">{me.user.email}</p>}
        </div>
        {error && <Alert tone="red">{error}</Alert>}
        {/* Tarayıcının şifre yöneticisi yeni şifreyi doğru hesaba kaydetsin */}
        <input type="email" autoComplete="username" value={me?.user.email ?? ''} readOnly hidden />
        <Field label="Yeni şifre">
          {(id) => <PasswordInput id={id} autoFocus required autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
        <Field label="Yeni şifre (tekrar)" error={mismatch ? 'İki şifre aynı değil.' : undefined}>
          {(id) => <PasswordInput id={id} required autoComplete="new-password" value={repeat} invalid={mismatch} onChange={(e) => setRepeat(e.target.value)} />}
        </Field>
        <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs font-semibold" aria-label="Şifre kuralları">
          {list.map((r) => (
            <li key={r.label} className={`flex items-center gap-1 ${r.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}`}>
              {r.ok ? <Check className="size-3.5" aria-hidden="true" /> : <span className="mx-1 size-1.5 rounded-full bg-current" aria-hidden="true" />}
              {r.label}
              <span className="sr-only">{r.ok ? ' (tamam)' : ''}</span>
            </li>
          ))}
        </ul>
        <Button type="submit" loading={busy} className="w-full">
          Şifreyi kaydet ve devam et
        </Button>
        <div className="text-center">
          <button type="button" className="text-sm font-semibold text-slate-600 underline underline-offset-2 dark:text-slate-300" onClick={() => void logout()}>
            Çıkış yap
          </button>
        </div>
      </form>
    </div>
  );
}
