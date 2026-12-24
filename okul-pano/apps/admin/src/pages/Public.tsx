import { passwordProblem, phoneProblem, DPA_PATH, SCHOOL_TYPE_OPTIONS, errorText } from '@okulpano/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, MailCheck } from '../components/icons.tsx';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BrandMark, BrandName } from '../components/Brand.tsx';
import { PlaceSelect } from '../components/PlaceSelect.tsx';
import { PasswordRules } from '../components/PasswordRules.tsx';
import { PhoneField } from '../components/PhoneInput.tsx';
import { Alert, Button, Field, Input, PasswordInput, Select, Spinner } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { formatDateTime } from '../lib/format.ts';

interface SignupConfig {
  mode: 'open' | 'approval' | 'closed';
  trialDays: number;
  trialScreens: number;
  /** Verilerin saklandığı yer (SSS cevabında) */
  dataRegion?: string;
}

export const useSignupConfig = () => useQuery({ queryKey: ['signup-config'], queryFn: () => api<SignupConfig>('/api/signup/config'), staleTime: 300_000 });

/**
 * Giriş yapmadan açılan sayfaların ortak çerçevesi: üstte marka kutusu (mobil giriş ekranıyla aynı koyu turkuaz,
 * logo, slogan ve isteğe bağlı renkli etiketler), altında tek kart.
 */
function PublicShell({ children, wide = false, chips }: { children: ReactNode; wide?: boolean; chips?: { label: string; cls: string }[] }) {
  return (
    <div className="flex min-h-dvh flex-col items-center bg-slate-50 px-4 py-8 sm:py-12">
      <div className={`w-full ${wide ? 'max-w-xl' : 'max-w-md'} space-y-4`}>
        <header className="rounded-[28px] bg-petrol p-6 text-white sm:p-7">
          <Link to="/" className="inline-flex items-center gap-2.5" aria-label="Okulyayın girişine dön">
            <BrandMark className="size-10" />
            <BrandName className="text-[22px] font-extrabold tracking-tight text-white" accent="text-logo-gold" />
          </Link>
          <p className="mt-4 text-[26px] leading-[1.15] font-extrabold tracking-[-0.03em] sm:text-[30px]">
            Okulunuzun her anı,
            <span className="block text-white/60">tek ekranda.</span>
          </p>
          {chips && (
            <div className="mt-4 flex flex-wrap gap-1.5">
              {chips.map((c) => (
                <span key={c.label} className={`rounded-full px-3 py-1 text-xs font-extrabold ${c.cls}`}>
                  {c.label}
                </span>
              ))}
            </div>
          )}
        </header>
        <main className="rounded-3xl bg-surface p-6 ring-1 ring-slate-200 sm:p-8">{children}</main>
        <p className="text-center text-xs text-slate-500">© {new Date().getFullYear()} Okulyayın</p>
      </div>
    </div>
  );
}

/** Kayıt formunda numaralı bölüm başlığı */
function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-4">
      <legend className="mb-4 flex items-center gap-2.5">
        <span className="flex size-7 items-center justify-center rounded-full bg-ink text-xs font-extrabold text-surface">{n}</span>
        <span className="text-base font-extrabold tracking-tight">{title}</span>
      </legend>
      {children}
    </fieldset>
  );
}

function Done({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="space-y-4 text-center">
      <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100">{icon}</div>
      <h1 className="text-xl font-bold tracking-tight">{title}</h1>
      <div className="space-y-3 text-sm text-slate-600">{children}</div>
    </div>
  );
}

/**
 * Okul için deneme kaydı. E-posta doğrulanınca okul deneme paketiyle açılır; kayıt yapan okul müdürü olur ve
 * öğretmenleri panelden davet eder. Mobil uygulamada kayıt yoktur.
 */
export function Signup() {
  const config = useSignupConfig();
  const [form, setForm] = useState({ institutionCode: '', schoolName: '', schoolType: '', city: '', district: '', ownerName: '', email: '', phone: '', password: '' });
  const [kvkk, setKvkk] = useState(false);
  const [dpa, setDpa] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [requestedPlan, setRequestedPlan] = useState<'' | 'basic' | 'pro'>('');
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ emailed: boolean } | null>(null);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const badPhone = phoneProblem(form.phone);
    if (badPhone) return setError(badPhone);
    setBusy(true);
    setError(null);
    try {
      setSent(await api<{ emailed: boolean }>('/api/signup', { method: 'POST', body: { ...form, kvkk, dpa, marketing, website, requestedPlan: requestedPlan || null } }));
    } catch (err) {
      setError(errorText(err, 'Kayıt yapılamadı.'));
    } finally {
      setBusy(false);
    }
  };

  if (config.isLoading) return <PublicShell><Spinner /></PublicShell>;
  if (config.data?.mode === 'closed') {
    return (
      <PublicShell>
        <Done icon={<MailCheck className="size-7" />} title="Şu an yeni kayıt alınmıyor">
          <p>Okulunuz için Okulyayın kullanmak istiyorsanız bizimle iletişime geçin.</p>
          <Link to="/" className="font-semibold text-brand-600">Girişe dön</Link>
        </Done>
      </PublicShell>
    );
  }
  if (sent) {
    return (
      <PublicShell>
        <Done icon={<MailCheck className="size-7" />} title={sent.emailed ? 'E-postanızı kontrol edin' : 'Başvurunuz alındı'}>
          {sent.emailed ? (
            <p>
              <strong>{form.email}</strong> adresine bir doğrulama bağlantısı gönderdik. Bağlantıyı açınca okulunuz hazır olur. Gelen kutusunda yoksa
              istenmeyen e-postalara bakın; bağlantı 48 saat geçerlidir.
            </p>
          ) : (
            <p>Başvurunuzu aldık. Okulunuz hesabı açılınca {form.email} adresinden kayıtta belirlediğiniz şifreyle giriş yapabilirsiniz.</p>
          )}
          <Link to="/" className="font-semibold text-brand-600">Girişe dön</Link>
        </Done>
      </PublicShell>
    );
  }

  const days = config.data?.trialDays ?? 30;
  const screens = config.data?.trialScreens ?? 2;
  return (
    <PublicShell
      wide
      chips={[
        { label: `${days} gün ücretsiz`, cls: 'bg-fixed-sun text-fixed-sun-ink' },
        { label: `${screens} panoya kadar`, cls: 'bg-fixed-mint text-fixed-mint-ink' },
        { label: 'Kart bilgisi yok', cls: 'bg-fixed-sky text-fixed-sky-ink' },
      ]}
    >
      <form onSubmit={submit} className="space-y-7">
        <div>
          <h1 className="text-[26px] leading-tight font-extrabold tracking-[-0.03em]">Okulunuz için ücretsiz deneyin</h1>
          <p className="mt-1 text-sm text-slate-500">Deneme bitince aboneliği siz başlatırsınız; o zamana kadar hiçbir ücret alınmaz.</p>
        </div>
        {error && <Alert tone="red">{error}</Alert>}

        <Step n={1} title="Okul">
          <Field label="Kurum kodu" help="MEBBİS'teki 6 haneli kurum kodunuz.">
            {(id) => (
              <Input
                id={id}
                required
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                value={form.institutionCode}
                onChange={(e) => setForm((f) => ({ ...f, institutionCode: e.target.value.replace(/\D/g, '') }))}
                autoComplete="off"
              />
            )}
          </Field>
          <Field label="Okulun tam adı" help="Panolarda bu ad görünür; sonra değiştirebilirsiniz.">
            {(id) => <Input id={id} required minLength={3} maxLength={120} value={form.schoolName} onChange={set('schoolName')} autoComplete="organization" />}
          </Field>
          <Field label="Okul türü">
            {(id) => (
              <Select id={id} required value={form.schoolType} onChange={set('schoolType')}>
                <option value="" disabled>
                  Seçin
                </option>
                {SCHOOL_TYPE_OPTIONS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
                <option value="Diğer">Diğer</option>
              </Select>
            )}
          </Field>
          <PlaceSelect required province={form.city} district={form.district} onChange={(city, district) => setForm((f) => ({ ...f, city, district }))} />
          <Field label="İlgilendiğiniz paket" help="Deneme süresince bütün özellikler açıktır. Paketi deneme bitince birlikte belirleriz.">
            {(id) => (
              <Select id={id} value={requestedPlan} onChange={(e) => setRequestedPlan(e.target.value as '' | 'basic' | 'pro')}>
                <option value="">Henüz karar vermedim</option>
                <option value="basic">Temel</option>
                <option value="pro">Profesyonel</option>
              </Select>
            )}
          </Field>
        </Step>

        <Step n={2} title="Yetkili · okul müdürü hesabı">
          <Field label="Ad soyad">{(id) => <Input id={id} required minLength={3} maxLength={80} value={form.ownerName} onChange={set('ownerName')} autoComplete="name" />}</Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="E-posta">{(id) => <Input id={id} type="email" required value={form.email} onChange={set('email')} autoComplete="email" />}</Field>
            <PhoneField label="Telefon" required value={form.phone} onChange={(phone) => setForm((f) => ({ ...f, phone }))} />
          </div>
          <Field label="Şifre" help="Mobil uygulamaya da bu şifreyle girersiniz.">
            {(id) => <PasswordInput id={id} required minLength={8} value={form.password} onChange={set('password')} autoComplete="new-password" />}
          </Field>
          <PasswordRules password={form.password} context={[form.ownerName, form.email, form.schoolName]} />
        </Step>

        {/* Bot tuzağı: ekran okuyucudan ve klavyeden gizli */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-0 overflow-hidden">
          <label>
            Web sitesi
            <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
          </label>
        </div>

        <div className="space-y-3 rounded-2xl bg-slate-50 p-4 text-sm ring-1 ring-slate-200">
          <label className="flex items-start gap-2.5">
            <input type="checkbox" required className="mt-0.5 size-4 accent-brand-600" checked={kvkk} onChange={(e) => setKvkk(e.target.checked)} />
            <span className="text-slate-600">
              Kayıt için verdiğim ad, e-posta ve telefon bilgilerinin hesabın açılması ve deneme süresi iletişimi için işlenmesine ilişkin{' '}
              <a href="/kvkk" target="_blank" rel="noopener" className="font-semibold text-brand-700 underline">
                aydınlatma metnini
              </a>{' '}
              okudum. <span className="text-slate-400">(zorunlu)</span>
            </span>
          </label>
          <label className="flex items-start gap-2.5">
            <input type="checkbox" required className="mt-0.5 size-4 accent-brand-600" checked={dpa} onChange={(e) => setDpa(e.target.checked)} />
            <span className="text-slate-600">
              Okulun sisteme gireceği öğretmen ve öğrenci verilerinin işlenmesine ilişkin{' '}
              <a href={DPA_PATH} target="_blank" rel="noopener" className="font-semibold text-brand-700 underline">
                Veri İşleme Sözleşmesini
              </a>{' '}
              okudum, okul adına kabul ediyorum. <span className="text-slate-400">(zorunlu)</span>
            </span>
          </label>
          <label className="flex items-start gap-2.5">
            <input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} />
            <span className="text-slate-600">Yenilikler ve kampanyalar hakkında e-posta almak istiyorum. (isteğe bağlı)</span>
          </label>
        </div>

        <Button type="submit" loading={busy} className="h-12 w-full text-base">
          Ücretsiz denemeyi başlat
        </Button>
        <p className="text-center text-sm text-slate-500">
          Hesabınız var mı?{' '}
          <Link to="/" className="font-semibold text-brand-600">
            Giriş yapın
          </Link>
        </p>
      </form>
    </PublicShell>
  );
}

/** E-postadaki doğrulama bağlantısı: okulu açar */
export function VerifySignup() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [state, setState] = useState<{ ok: boolean; message?: string; schoolName?: string; pendingApproval?: boolean } | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    api<{ schoolName: string; pendingApproval: boolean }>('/api/signup/verify', { method: 'POST', body: { token } })
      .then((r) => setState({ ok: true, ...r }))
      .catch((err: Error) => setState({ ok: false, message: err.message }));
  }, [token]);

  return (
    <PublicShell>
      {!state ? (
        <Spinner />
      ) : state.ok ? (
        <Done icon={<CheckCircle2 className="size-7" />} title={state.pendingApproval ? 'E-postanız doğrulandı' : 'Okulunuz hazır'}>
          {state.pendingApproval ? (
            <p>{state.schoolName} için başvurunuz onaya gönderildi. Hesabınız açılınca e-posta ile haber vereceğiz.</p>
          ) : (
            <p>{state.schoolName} için deneme süreniz başladı. Kayıtta belirlediğiniz e-posta ve şifreyle giriş yapın.</p>
          )}
          <Link to="/" className="inline-flex items-center gap-1 font-semibold text-brand-600">
            Giriş yap <ArrowRight className="size-4" />
          </Link>
        </Done>
      ) : (
        <div className="space-y-4">
          <Alert tone="red">{state.message ?? 'Bağlantı geçersiz.'}</Alert>
          <Link to="/kayit" className="font-semibold text-brand-600">
            Yeniden kayıt ol
          </Link>
        </div>
      )}
    </PublicShell>
  );
}

/** Davet bağlantısı: kişi şifresini belirler ve giriş yapar */
export function AcceptInvite() {
  const { login } = useAuth();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const invite = useQuery({
    queryKey: ['invite', token],
    queryFn: () => api<{ email: string; fullName: string; schoolName: string }>(`/api/invites/${encodeURIComponent(token)}`),
    retry: false,
  });
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passwordProblem(password, [invite.data?.fullName, invite.data?.email, invite.data?.schoolName])) return setError('Şifre aşağıdaki kurallara uymuyor.');
    if (password !== again) return setError('Şifreler aynı değil.');
    setBusy(true);
    setError(null);
    try {
      const { email } = await api<{ email: string }>('/api/invites/accept', { method: 'POST', body: { token, password } });
      window.history.replaceState(null, '', `${import.meta.env.BASE_URL}`);
      await login(email, password);
    } catch (err) {
      setError(errorText(err, 'Şifre kaydedilemedi.'));
      setBusy(false);
    }
  };

  return (
    <PublicShell>
      {invite.isLoading ? (
        <Spinner />
      ) : invite.error ? (
        <div className="space-y-4">
          <Alert tone="red">{invite.error instanceof Error ? invite.error.message : 'Davet bağlantısı geçersiz.'}</Alert>
          <Link to="/" className="font-semibold text-brand-600">
            Girişe dön
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-5">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Hoş geldiniz, {invite.data!.fullName}</h1>
            <p className="mt-1 text-sm text-slate-500">
              {invite.data!.schoolName} sizi Okulyayın'a davet etti. Şifrenizi belirleyin; panele ve mobil uygulamaya <strong>{invite.data!.email}</strong> ile girersiniz.
            </p>
          </div>
          {error && <Alert tone="red">{error}</Alert>}
          <Field label="Şifre">
            {(id) => <PasswordInput id={id} required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />}
          </Field>
          <Field label="Şifre (tekrar)">
            {(id) => <PasswordInput id={id} required minLength={8} value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" />}
          </Field>
          <PasswordRules password={password} context={[invite.data!.fullName, invite.data!.email, invite.data!.schoolName]} />
          <Button type="submit" loading={busy} className="w-full">
            Şifremi kaydet ve giriş yap
          </Button>
        </form>
      )}
    </PublicShell>
  );
}

type JoinInfo =
  | { kind: 'join'; email: string; fullName: string; schoolName: string; role: string }
  | { kind: 'owner-change'; schoolName: string; newOwner: string; effectiveAt: string; objected: boolean };

/**
 * E-postadaki bağlantı (/davet?token=…): var olan hesabı okula ekleme onayı ya da müdür değişikliğine itiraz. İkisi de
 * değilse (yeni hesabın daveti, şifre sıfırlama) alttaki sayfa açılır. Oturum açık olsa da çalışır.
 */
export function InviteLink({ fallback }: { fallback: ReactNode }) {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const info = useQuery({ queryKey: ['join', token], queryFn: () => api<JoinInfo>(`/api/join/${encodeURIComponent(token)}`), retry: false, staleTime: Infinity });
  if (info.isLoading)
    return (
      <PublicShell>
        <Spinner />
      </PublicShell>
    );
  if (!info.data) return <>{fallback}</>;
  return <PublicShell>{info.data.kind === 'join' ? <JoinAnswer key={token} token={token} info={info.data} /> : <OwnerObjection token={token} info={info.data} />}</PublicShell>;
}

/** Sonuç yazısı ve panele dönüş */
function LinkDone({ title, text }: { title: string; text: string }) {
  const { me } = useAuth();
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
      <p className="text-sm text-slate-500">{text}</p>
      <Link to={me ? '/' : '/giris'} className="font-semibold text-brand-600">
        {me ? 'Panele dön' : 'Girişe dön'}
      </Link>
    </div>
  );
}

function JoinAnswer({ token, info }: { token: string; info: Extract<JoinInfo, { kind: 'join' }> }) {
  const { me, reloadMe } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null);
  const [done, setDone] = useState<'yes' | 'no' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const answer = async (accept: boolean) => {
    setBusy(accept ? 'yes' : 'no');
    setError(null);
    try {
      const res = await api<{ setPassword: string | null }>('/api/join/answer', { method: 'POST', body: { token, accept } });
      // Şifresini henüz kendisi belirlememiş kişi önce şifresini belirler
      if (res.setPassword) return void navigate(`/davet?token=${encodeURIComponent(res.setPassword)}`, { replace: true });
      if (accept && me?.user.email === info.email) await reloadMe();
      setDone(accept ? 'yes' : 'no');
    } catch (err) {
      setError(errorText(err, 'Yanıtınız kaydedilemedi.'));
    } finally {
      setBusy(null);
    }
  };

  if (done === 'yes') return <LinkDone title="Okula eklendiniz" text={`${info.schoolName} artık hesabınızda. ${info.email} ve mevcut şifrenizle girersiniz.`} />;
  if (done === 'no') return <LinkDone title="İstek reddedildi" text={`${info.schoolName} okuluna eklenmediniz. Hesabınızda hiçbir şey değişmedi.`} />;
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Merhaba, {info.fullName}</h1>
        <p className="mt-1 text-sm text-slate-500">
          {info.schoolName} sizi <strong>{info.role}</strong> olarak eklemek istiyor. Onaylarsanız okul, <strong>{info.email}</strong> hesabınıza eklenir; şifreniz ve diğer okullarınız değişmez.
        </p>
      </div>
      {error && <Alert tone="red">{error}</Alert>}
      <div className="grid gap-2 sm:grid-cols-2">
        <Button variant="secondary" loading={busy === 'no'} disabled={busy !== null} onClick={() => void answer(false)}>
          Reddet
        </Button>
        <Button loading={busy === 'yes'} disabled={busy !== null} onClick={() => void answer(true)}>
          Onayla
        </Button>
      </div>
    </div>
  );
}

function OwnerObjection({ token, info }: { token: string; info: Extract<JoinInfo, { kind: 'owner-change' }> }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(info.objected);
  const [error, setError] = useState<string | null>(null);
  if (done) return <LinkDone title="İtirazınız kaydedildi" text={`${info.schoolName} müdürü değişmedi. Platform yöneticisine bildirildi.`} />;
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Okul müdürü değişikliği</h1>
        <p className="mt-1 text-sm text-slate-500">
          Platform yöneticisi {info.schoolName} müdürünü <strong>{info.newOwner}</strong> olarak değiştirmek istiyor. İtiraz etmezseniz değişiklik {formatDateTime(info.effectiveAt)} tarihinde geçerli olur.
        </p>
      </div>
      {error && <Alert tone="red">{error}</Alert>}
      <Button
        className="w-full"
        loading={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await api('/api/join/object', { method: 'POST', body: { token } });
            setDone(true);
          } catch (err) {
            setError(errorText(err, 'İtirazınız kaydedilemedi.'));
          } finally {
            setBusy(false);
          }
        }}
      >
        İtiraz et
      </Button>
    </div>
  );
}
