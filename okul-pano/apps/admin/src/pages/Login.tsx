import { errorText } from '@okulpano/shared';
import { BellRing, GraduationCap, Megaphone, Presentation, ShieldCheck } from '../components/icons.tsx';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { BrandMark, BrandName } from '../components/Brand.tsx';
import { Alert, Button, Field, Input, PasswordInput } from '../components/ui.tsx';
import { useAuth } from '../lib/auth.tsx';
import { useSignupConfig } from './Public.tsx';

import panoImg from '../assets/giris/pano.webp';
import phoneDark from '../assets/giris/telefon-koyu.webp';
import phoneLight from '../assets/giris/telefon-acik.webp';

/**
 * Giriş ekranının sol yarısı (C): okulun panosu, öğretmenin telefonu ve akıllı tahta.
 * Görseller gerçek ekranlardan örnek verilerle alınır; görünüm değişince scripts/giris-gorselleri.mjs yeniden çalıştırılır.
 */
const FEATURES = [
  { icon: Megaphone, title: 'Duyurular', text: 'Onaylı, zamanlanmış', cls: 'bg-fixed-sun text-fixed-sun-ink' },
  { icon: BellRing, title: 'Zil saatleri', text: 'Bayram ve arife dahil', cls: 'bg-fixed-sky text-fixed-sky-ink' },
  { icon: ShieldCheck, title: 'Nöbet', text: 'İzinliye yerine görevli', cls: 'bg-fixed-mint text-fixed-mint-ink' },
  { icon: GraduationCap, title: 'Sınav sayacı', text: 'Gün gün geri sayım', cls: 'bg-fixed-lilac text-fixed-lilac-ink' },
];

function Showcase() {
  return (
    // Ölçüler tasarımdaki 522×380 kutuya göre oransal. Sahne kutusuna (genişlik ve kalan yükseklik) sığan en büyük boyutta
    // çizilir: geniş ve yüksek ekranda büyür, alçak ekranda sayfa aşağı taşmaz
    <div className="relative aspect-[522/380] w-[min(100cqw,calc(100cqh*522/380))]">
      <div className="absolute top-0 left-0 w-[82.4%] rounded-xl bg-device-bezel p-[1.35%] shadow-2xl shadow-black/40">
        <img src={panoImg} alt="Örnek okul panosu" loading="lazy" decoding="async" width={1600} height={900} className="block aspect-video w-full rounded-[5px]" />
      </div>
      <div className="absolute top-[67%] left-[31.6%] h-[2.4%] w-[19%] rounded-b-md bg-device-bezel" aria-hidden="true" />
      <div className="absolute top-[10.5%] left-[71.3%] w-[28.7%] rounded-[24px] bg-device-bezel p-[1.15%] shadow-2xl shadow-black/45">
        <img src={phoneLight} alt="Öğretmen uygulamasında Bugün ekranı (örnek)" loading="lazy" decoding="async" width={660} height={1344} className="block aspect-[412/839] w-full rounded-[19px] dark:hidden" />
        <img src={phoneDark} alt="Öğretmen uygulamasında Bugün ekranı (örnek)" loading="lazy" decoding="async" width={660} height={1344} className="hidden aspect-[412/839] w-full rounded-[19px] dark:block" />
      </div>
      <div className="absolute top-[76.8%] left-[3.8%] flex w-[44%] items-center gap-2.5 rounded-2xl bg-white/10 p-3 ring-1 2xl:gap-3 2xl:p-4 ring-white/16 ring-inset">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-fixed-lilac text-fixed-lilac-ink 2xl:size-12">
          <Presentation className="size-5 2xl:size-6" />
        </span>
        <div className="min-w-0">
          <div className="text-sm font-extrabold 2xl:text-base">Akıllı tahta</div>
          <div className="text-xs text-white/70 2xl:text-sm">Karekodla açılır</div>
        </div>
      </div>
    </div>
  );
}

export function Login() {
  const { login, loginWithCode } = useAuth();
  const signup = useSignupConfig();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // İki adımlı doğrulama (1C): şifreden sonra kod adımı
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  // Ortak okul bilgisayarında hatırlanmasın diye kutu boş gelir
  const [remember, setRemember] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mfaToken) {
        await loginWithCode(mfaToken, { ...(useRecovery ? { recoveryCode: code.trim() } : { code: code.replace(/\s/g, '') }), remember });
        return;
      }
      const res = await login(email.trim(), password);
      if (res.mfaToken) {
        setMfaToken(res.mfaToken);
        setCode('');
      }
    } catch (err) {
      const msg = errorText(err, 'Giriş yapılamadı.');
      // Kod adımının süresi (5 dk) dolduysa şifre adımına dönülür
      if (mfaToken && /yeniden giriş/i.test(msg)) setMfaToken(null);
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const restart = () => {
    setMfaToken(null);
    setCode('');
    setUseRecovery(false);
    setError(null);
  };

  return (
    <div className="grid min-h-dvh lg:grid-cols-2 xl:grid-cols-[3fr_2fr]">
      {/* Sol taraf iki temada da proje rengindedir (petrol); yazılar beyaz, vurgu logo sarısı */}
      <div className="relative hidden flex-col justify-between gap-8 overflow-hidden bg-petrol p-12 text-white lg:sticky lg:top-0 lg:flex lg:h-dvh">
        <div aria-hidden="true" className="pointer-events-none absolute top-[15%] -right-48 size-[520px] rounded-full bg-[radial-gradient(#1a8a94,transparent_70%)] opacity-70" />
        <div className="relative flex items-center gap-2.5">
          <BrandMark className="size-10" />
          <BrandName className="text-xl font-extrabold tracking-tight" accent="text-logo-gold" />
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col justify-center">
          <h2 className="max-w-lg shrink-0 text-[44px] leading-[1.05] font-extrabold tracking-[-0.04em] xl:text-[50px] 2xl:max-w-2xl 2xl:text-[58px]">
            Okulunuzun her anı,
            <span className="block text-logo-gold">tek ekranda.</span>
          </h2>
          {/* Geniş ekranda (B) sahne solda kalan alanı doldurur, özellikler sağda dikey liste olur; daha dar ekranda
              sahne genişliği korunsun diye özellikler altta iki sütundur */}
          <div className="mt-8 flex min-h-0 flex-1 flex-col gap-4 min-[1680px]:max-h-[640px] min-[1680px]:flex-row min-[1680px]:items-center min-[1680px]:gap-8">
            <div className="flex min-h-40 w-full flex-1 items-center [container-type:size] max-xl:max-h-[400px] xl:max-[1679px]:max-h-[440px] min-[1680px]:h-full min-[1680px]:min-w-0">
              <Showcase />
            </div>
            <div className="grid max-w-[600px] shrink-0 grid-cols-2 gap-x-5 gap-y-3 min-[1680px]:flex min-[1680px]:w-[210px] min-[1680px]:flex-col min-[1680px]:gap-6">
              {FEATURES.map((f) => (
                <div key={f.title} className="flex items-center gap-2.5 min-[1680px]:gap-3">
                  <span className={`flex size-9 shrink-0 items-center justify-center rounded-xl min-[1680px]:size-11 ${f.cls}`}>
                    <f.icon className="size-[18px] min-[1680px]:size-[22px]" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-extrabold min-[1680px]:text-base">{f.title}</div>
                    <div className="text-xs text-white/70 min-[1680px]:text-sm">{f.text}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="relative text-xs font-medium text-white/60">© {new Date().getFullYear()} Okulyayın</div>
      </div>

      <div className="flex flex-col items-center justify-center bg-surface px-6 py-12">
        <form onSubmit={submit} className="w-full max-w-sm space-y-5">
          <div className="lg:hidden">
            <div className="mb-6 flex items-center gap-2.5">
              <BrandMark className="size-11" />
              <BrandName className="text-2xl font-extrabold tracking-tight text-ink" />
            </div>
          </div>
          {mfaToken ? (
            <>
              <div>
                <h1 className="text-[30px] leading-tight font-extrabold tracking-[-0.03em]">{useRecovery ? 'Yedek kod' : 'Doğrulama kodu'}</h1>
                <p className="mt-1 text-sm text-slate-500">
                  {useRecovery ? 'Kurulumda aldığınız yedek kodlardan birini girin. Her biri bir kez çalışır.' : 'Doğrulayıcı uygulamadaki 6 haneli kodu girin.'}
                </p>
              </div>
              {error && <Alert tone="red">{error}</Alert>}
              <Field label={useRecovery ? 'Yedek kod' : 'Kod'}>
                {(id) => (
                  <Input
                    id={id}
                    autoFocus
                    required
                    autoComplete="one-time-code"
                    inputMode={useRecovery ? 'text' : 'numeric'}
                    maxLength={useRecovery ? 12 : 7}
                    value={code}
                    onChange={(e) => setCode(useRecovery ? e.target.value.toUpperCase() : e.target.value.replace(/[^\d ]/g, ''))}
                    placeholder={useRecovery ? 'ör. 7KQ2-M9XA' : '123456'}
                    className={useRecovery ? 'font-mono tracking-wider' : 'text-center font-mono text-2xl tracking-[0.4em]'}
                  />
                )}
              </Field>
              <label className="flex items-center gap-2 text-sm font-semibold text-ink">
                <input type="checkbox" className="size-4 accent-brand-600" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                Bu cihazı 30 gün hatırla
              </label>
              <p className="-mt-3 text-xs text-slate-500">Ortak kullanılan bilgisayarda işaretlemeyin.</p>
              <Button type="submit" loading={busy} className="w-full">
                Giriş yap
              </Button>
              <div className="flex justify-between text-sm">
                <button type="button" className="font-semibold text-slate-600 underline underline-offset-2 dark:text-slate-300" onClick={() => { setUseRecovery((v) => !v); setCode(''); setError(null); }}>
                  {useRecovery ? 'Doğrulayıcı kodu kullan' : 'Yedek kod kullan'}
                </button>
                <button type="button" className="font-semibold text-slate-600 underline underline-offset-2 dark:text-slate-300" onClick={restart}>
                  Geri dön
                </button>
              </div>
            </>
          ) : (
          <>
          <div>
            <h1 className="text-[30px] leading-tight font-extrabold tracking-[-0.03em]">Panele giriş</h1>
            <p className="mt-1 text-sm text-slate-500">Okulunuzun size verdiği hesapla giriş yapın.</p>
          </div>
          {error && <Alert tone="red">{error}</Alert>}
          <Field label="E-posta">
            {(id) => (
              <Input
                id={id}
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ornek@okul.k12.tr"
              />
            )}
          </Field>
          <Field label="Şifre">
            {(id) => (
              <PasswordInput
                id={id}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            )}
          </Field>
          <Button type="submit" loading={busy} className="w-full">
            Giriş yap
          </Button>
          </>
          )}
          {!mfaToken && signup.data && signup.data.mode !== 'closed' && (
            <p className="border-t border-slate-200/70 pt-5 text-center text-sm text-slate-500">
              Okulunuz Okulyayın kullanmıyor mu?{' '}
              <Link to="/kayit" className="font-bold text-ink underline underline-offset-2">
                {signup.data.trialDays} gün ücretsiz deneyin
              </Link>
            </p>
          )}
        </form>
        {/* Tanıtım sayfası kapalıyken yasal sayfalara buradan ulaşılır (KVKK, mağaza gizlilik adresi) */}
        <nav aria-label="Yasal bağlantılar" className="mt-6 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-slate-500">
          <a href="/kvkk" className="underline-offset-2 hover:underline">KVKK aydınlatma metni</a>
          <a href="/gizlilik" className="underline-offset-2 hover:underline">Gizlilik</a>
          <a href="/kullanim-kosullari" className="underline-offset-2 hover:underline">Kullanım koşulları</a>
          <a href="/iletisim" className="underline-offset-2 hover:underline">İletişim</a>
        </nav>
      </div>
    </div>
  );
}
