import clsx from 'clsx';
import { appView } from '@okulpano/shared';
import { ChevronRight, Menu, Moon, Sun, X } from './icons.tsx';
import { LockedFeature } from './LockedFeature.tsx';
import { Suspense, useEffect, useState } from 'react';
import { InitialPassword } from './InitialPassword.tsx';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth.tsx';
import { useList, useSchool, type ClassGroup } from '../lib/data.ts';
import { setClassNames } from '../lib/classLabel.ts';
import { featureOfPath, usePageNav } from '../lib/nav.ts';
import { isPhoneWidth, openAppView, panelChosenOnPhone } from '../lib/appView.ts';
import { useTheme } from '../lib/theme.ts';
import { BrandName } from './Brand.tsx';
import { EmergencyBanner, EmergencyButton } from './Emergency.tsx';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { WelcomeDialog } from './Onboarding.tsx';
import { Sidebar, useRail } from './Sidebar.tsx';
import { TrialBanner } from './TrialBanner.tsx';
import { PlanEndNotice } from './PlanEndNotice.tsx';
import { DpaBanner } from './DpaBanner.tsx';
import { OwnerChangeBanner } from './OwnerChangeBanner.tsx';
import { NotificationBell } from './Notifications.tsx';
import { Spinner } from './ui.tsx';

function ThemeToggle() {
  const { theme, toggle } = useTheme();
  const dark = theme === 'dark';
  return (
    <button
      type="button"
      onClick={toggle}
      role="switch"
      aria-checked={dark}
      aria-label={dark ? 'Açık temaya geç' : 'Koyu temaya geç'}
      title={dark ? 'Açık tema' : 'Koyu tema'}
      className="relative flex h-9 w-[4.5rem] items-center rounded-full bg-slate-100 p-1 ring-1 ring-slate-200 transition hover:ring-slate-300"
    >
      <span
        className={clsx(
          'absolute top-1 flex size-7 items-center justify-center rounded-full bg-surface shadow-[0_1px_3px_rgba(15,23,42,0.2)] transition-all duration-300',
          dark ? 'left-[2.375rem]' : 'left-1',
        )}
      />
      <Sun className={clsx('relative z-10 ml-1.5 size-4 transition-colors', dark ? 'text-slate-400' : 'text-amber-500')} />
      <Moon className={clsx('relative z-10 ml-auto mr-1.5 size-4 transition-colors', dark ? 'text-sky-300' : 'text-slate-400')} />
    </button>
  );
}

function TopBar({ onMenu }: { onMenu: () => void }) {
  const { pathname } = useLocation();
  const nav = usePageNav(pathname);
  return (
    <header className="border-b border-slate-200/70 bg-slate-50/80 backdrop-blur-xl dark:bg-night-base/80">
      <div className="mx-auto flex h-14 w-full max-w-[1680px] items-center gap-3 px-4 sm:px-6 lg:h-16 lg:px-8">
        <button type="button" aria-label="Menüyü aç" className="-ml-1 rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden" onClick={onMenu}>
          <Menu className="size-5" />
        </button>
        <nav aria-label="Konum" className="flex min-w-0 items-center gap-1.5 text-sm">
          <BrandName className="font-extrabold tracking-tight text-ink lg:hidden" />
          {nav?.group && (
            <>
              <span className="hidden font-medium text-slate-400 lg:inline">{nav.group}</span>
              <ChevronRight className="hidden size-3.5 text-slate-300 lg:block" />
            </>
          )}
          <span className="hidden truncate font-semibold text-slate-800 lg:inline">{nav?.item.label ?? ''}</span>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          {pathname === '/' && <EmergencyButton />}
          <NotificationBell />
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}

export function Layout() {
  const [open, setOpen] = useState(false);
  const [rail, setRail] = useRail();
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => setOpen(false), [location.pathname]);
  // Öğretmen görünümündeki kişi telefonda uygulamanın web sürümüne (/app) geçer (kural mobil uygulamayla ortak: appView).
  // Bilgisayarda herkes panelde kalır: öğretmenin Genel Bakış'ı (Bugünüm), gözlem, kadro ve ders programı paneldedir.
  const { me, school } = useAuth();
  // Sınıf adı kuralı: okulun ana programı sınıflardan çıkar (classLabel)
  const classList = useList<ClassGroup>('classes');
  useEffect(() => {
    if (classList.data) setClassNames(classList.data.map((c) => c.name));
  }, [classList.data]);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!me || !school || school.support || me.user.isSuperAdmin) return;
    if (appView(school) !== 'teacher' || panelChosenOnPhone()) return;
    if (!isPhoneWidth()) return;
    setLeaving(true);
    void openAppView(me.user.id, school.id).then((ok) => {
      if (!ok) setLeaving(false);
    });
  }, [me, school]);
  // Geçici şifreyle giren kişi önce kendi şifresini belirler (panel ondan sonra açılır)
  if (me?.user.mustChangePassword) return <InitialPassword />;
  // Platform yöneticisi iki adımlı doğrulamayı açana kadar yalnızca Hesabım › Güvenlik açılır (sunucu da diğer uçları kapatır)
  if (me?.user.mfaRequired && !me.user.mfaEnabled && location.pathname !== '/hesap') return <Navigate to="/hesap?sekme=guvenlik" replace />;
  if (leaving) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
        <Spinner />
        <p className="text-sm font-semibold text-slate-500">Uygulama görünümü açılıyor…</p>
      </div>
    );
  }

  return (
    <div className={clsx('relative min-h-dvh', rail ? 'lg:pl-[76px]' : 'lg:pl-72')}>
      <aside className={clsx('fixed inset-y-0 left-0 z-30 hidden lg:block', rail ? 'w-[76px]' : 'w-72')}>
        <Sidebar rail={rail} onRail={setRail} />
      </aside>

      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm dark:bg-black/65" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85vw] shadow-2xl dark:border-r dark:border-white/15">
            <button
              type="button"
              aria-label="Menüyü kapat"
              className="absolute top-5 right-3 z-10 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-ink"
              onClick={() => setOpen(false)}
            >
              <X className="size-5" />
            </button>
            <Sidebar onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}

      {/* Acil durum bandı ve üst bar birlikte yapışık kalır */}
      <div className="sticky top-0 z-20">
        <EmergencyBanner />
        <TrialBanner />
        <OwnerChangeBanner />
        <DpaBanner />
        <TopBar onMenu={() => setOpen(true)} />
      </div>

      <main className="mx-auto w-full max-w-[1680px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        {/* Bozulan sayfa yalnızca kendi alanında hata kartı gösterir; menü ve üst bar yerinde kalır */}
        <ErrorBoundary resetKey={location.pathname} home={location.pathname === '/' ? undefined : () => navigate('/')}>
          <Suspense fallback={<Spinner />}>
            <FeatureOutlet />
          </Suspense>
        </ErrorBoundary>
      </main>
      <WelcomeDialog />
      <PlanEndNotice />
    </div>
  );
}

/** Sayfa okulun paketinde yoksa sayfa yerine tanıtım kartı (sunucu da o yolları kapatır) */
function FeatureOutlet() {
  const location = useLocation();
  const school = useSchool();
  const feature = featureOfPath(location.pathname);
  if (feature && school.data?.features && !school.data.features[feature]) return <LockedFeature feature={feature} />;
  return <Outlet />;
}
