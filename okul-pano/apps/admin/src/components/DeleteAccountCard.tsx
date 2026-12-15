import { schoolFullName } from '@okulpano/shared';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useForm } from '../lib/form.ts';
import { HoldButton } from './confirm.tsx';
import { Check, Trash2, X } from './icons.tsx';
import { useToast } from './Toast.tsx';
import { Alert, Button, Card, Field, PasswordInput } from './ui.tsx';

const GOES = ['Giriş hesabınız (e-posta ve şifre)', 'Oturumlarınız, bildirimleriniz ve kayıtlı cihazlarınız', 'Duyuru taslaklarınız ve kişisel ayarlarınız'];
const STAYS = ['Okulun kayıtları (öğretmen kaydı, ders programı, nöbet, duyurular)', 'Okulun işlem geçmişi'];

/** Hesabım › Güvenlik: kişi kendi hesabını şifresiyle ve basılı tutarak siler. Müdür önce müdürlüğü devreder. */
export function DeleteAccountCard() {
  const { me, logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const form = useForm({ password: '' });
  const [busy, setBusy] = useState(false);
  if (!me || me.user.isSuperAdmin) return null;
  const owned = me.schools.filter((s) => s.role === 'owner' && !s.support);

  const remove = async () => {
    if (!form.values.password) return form.setErrors({ password: 'Şifrenizi girin' });
    setBusy(true);
    try {
      await api('/api/me', { method: 'DELETE', body: { password: form.values.password } });
      toast.success('Hesabınız silindi');
      await logout();
    } catch (err) {
      form.fail(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="max-w-2xl p-6">
      <div className="mb-4 flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-tile-rose text-tile-rose-ink">
          <Trash2 className="size-5" />
        </span>
        <div>
          <h2 className="font-semibold text-ink">Hesabı sil</h2>
          <p className="text-sm text-slate-500">Bu işlem geri alınamaz.</p>
        </div>
      </div>
      <ul className="mb-4 space-y-1.5 text-sm">
        {GOES.map((t) => (
          <li key={t} className="flex items-start gap-2 text-ink">
            <X className="mt-0.5 size-4 shrink-0 text-rose-600 dark:text-night-rose-solid" aria-hidden />
            <span>Silinir: {t}</span>
          </li>
        ))}
        {STAYS.map((t) => (
          <li key={t} className="flex items-start gap-2 text-ink">
            <Check className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
            <span>Okulda kalır: {t}</span>
          </li>
        ))}
      </ul>
      {owned.length ? (
        <div className="space-y-3">
          <Alert tone="amber">
            Önce müdürlüğü devredin: {owned.map((s) => schoolFullName(s.name, s.schoolType)).join(', ')}. Devirden sonra hesabınızı buradan silebilirsiniz.
          </Alert>
          <Button variant="secondary" onClick={() => navigate('/kullanicilar')}>
            Devret
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          {form.errors._form && <Alert tone="red">{form.errors._form}</Alert>}
          <input type="email" name="username" autoComplete="username" value={me.user.email} readOnly hidden />
          <Field label="Şifreniz" error={form.errors.password}>
            {(id) => <PasswordInput id={id} autoComplete="current-password" value={form.values.password} onChange={(e) => form.set('password', e.target.value)} />}
          </Field>
          <HoldButton label={busy ? 'Siliniyor…' : 'Basılı tutun: Hesabı sil'} tone="danger" disabled={busy || !form.values.password} onDone={() => void remove()} />
        </div>
      )}
    </Card>
  );
}
