import clsx from 'clsx';
import { appView, schoolFullName } from '@okulpano/shared';
import { Building2, CalendarRange, Download, LayoutDashboard, Inbox, Lifebuoy2, ChevronDown, Lock, Mail, ChevronRight, ChevronsUpDown, LogOut, Menu, Moon, MonitorSmartphone, Presentation, School, Sun, X } from './icons.tsx';
import { LockedFeature } from './LockedFeature.tsx';
import { Suspense, useEffect, useRef, useState } from 'react';
import { InitialPassword } from './InitialPassword.tsx';
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth.tsx';
import { useInternshipAccess, useList, useSchool, type ClassGroup } from '../lib/data.ts';
import { setClassNames } from '../lib/classLabel.ts';
import { openCount, useCoverDay } from '../pages/covers/Covers.tsx';
import { featureOfPath, findNav, NAV, usePageNav, type NavItem } from '../lib/nav.ts';
import { isPhoneWidth, openAppView, panelChosenOnPhone } from '../lib/appView.ts';
import { useTheme } from '../lib/theme.ts';
import { AccountSwitchButton } from './AccountSwitch.tsx';
import { BrandMark, BrandName } from './Brand.tsx';
import { EmergencyBanner, EmergencyButton } from './Emergency.tsx';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { WelcomeDialog } from './Onboarding.tsx';
import { TrialBanner } from './TrialBanner.tsx';
import { DpaBanner } from './DpaBanner.tsx';
import { NotificationBell } from './Notifications.tsx';
import { Select, Spinner } from './ui.tsx';

function SchoolSwitcher() {
  const { me, school, setSchoolId } = useAuth();
  if (!me || me.schools.length === 0) return null;
  const body = (
    <>
      <SchoolBadge name={school?.name ?? ''} logo={school?.logoUrl ?? null} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold text-ink">{school ? schoolFullName(school.name, school.schoolType) : 'Okul seçin'}</div>
        <div className="text-xs text-slate-500">{me.schools.length > 1 ? `${me.schools.length} okul` : school ? (school.support ? 'Destek erişimi' : roleLabel(school)) : ''}</div>
      </div>
    </>
  );
  if (me.schools.length === 1) {
    return <div className="flex items-center gap-3 rounded-2xl bg-surface p-2.5 ring-1 ring-slate-200">{body}</div>;
  }
  return (
    <label className="relative flex items-center gap-3 rounded-2xl bg-surface p-2.5 ring-1 ring-slate-200 transition hover:ring-slate-300 focus-within:ring-ink">
      {body}
      <ChevronsUpDown className="size-4 text-slate-400" />
      <Select
        plain
        aria-label="Okul seç"
        className="absolute inset-0 opacity-0"
        value={school?.id ?? ''}
        onChange={(e) => setSchoolId(e.target.value)}
      >
        {me.schools.map((s) => (
          <option key={s.id} value={s.id}>
            {s.support ? `${schoolFullName(s.name, s.schoolType)} (destek erişimi)` : schoolFullName(s.name, s.schoolType)}
          </option>
        ))}
      </Select>
    </label>
  );
}

function SchoolBadge({ name, logo }: { name: string; logo: string | null }) {
  if (logo) return <img src={logo} alt="" className="size-10 shrink-0 rounded-xl bg-surface object-contain p-0.5" />;
  return (
    <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-tile-sun text-sm font-extrabold text-tile-sun-ink">
      {name.trim().charAt(0).toLocaleUpperCase('tr-TR') || <School className="size-4" />}
    </div>
  );
}

/** Öğretmen kaydı bağlıysa kadrodaki ünvan (Müdür Yardımcısı, Uzman Öğretmen…), değilse rol */
const roleLabel = (s: { role: string; teacherId?: string | null; teacherTitle?: string | null }) =>
  s.teacherTitle || (({ owner: 'Okul müdürü', admin: 'Yönetici', editor: s.teacherId ? 'Öğretmen' : 'Editör' }) as Record<string, string>)[s.role] || s.role;

const initials = (name: string | undefined) =>
  (name ?? '')
    .split(' ')
    .map((p) => p.charAt(0))
    .slice(0, 2)
    .join('')
    .toLocaleUpperCase('tr-TR');

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  clsx(
    'group relative flex items-center gap-3 rounded-full px-3.5 py-2 text-[13.5px] font-semibold transition-all',
    isActive ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-200/60 hover:text-ink',
  );

/** Kenar menüde katlanan grupların adları (tarayıcıda saklanır) */
const COLLAPSE_KEY = 'okulpano.navCollapsed';
const SCROLL_KEY = 'okulpano.navScroll';

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { me, can, logout, school: access } = useAuth();
  const school = useSchool();
  const settings = school.data?.settings;
  // Mesleki eğitim menüsü: kimin göreceğine sunucu karar verir (yönetim, işaretli koordinatör, alan şefi)
  const internship = useInternshipAccess(Boolean(settings?.internshipEnabled));
  // Menü rozetleri: atanmamış boş ders ve nöbet yeri sayısı (nöbet yetkisi olana)
  const coverDay = useCoverDay();
  const badges = { coverOpen: openCount(coverDay.data) };
  const who = {
    userId: me?.user.id ?? null,
    teacherId: access?.teacherId ?? null,
    role: access?.role ?? null,
    internship: internship.data ?? null,
    can,
  };
  // Platform yöneticisi okul üyesi değildir (KVKK): okul seçili değilken okul menüsü (Genel Bakış, Sınav Takvimi,
  // Okul Sorunları…) gösterilmez, yalnızca Platform menüsü görünür. Destek erişimiyle bir okul açınca okul menüsü gelir.
  const platformOnly = Boolean(me?.user.isSuperAdmin && !access);
  const nav = platformOnly ? [] : NAV;
  // Paket: okulun paketinde olmayan özellik menüde kilitli görünür (tasarım B)
  const isLocked = (i: NavItem) => Boolean(i.feature && school.data?.features && !school.data.features[i.feature]);
  const current = findNav(useLocation().pathname)?.item.to;
  const [collapsed, setCollapsed] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(COLLAPSE_KEY) ?? '[]') as string[];
    } catch {
      return [];
    }
  });
  const toggleGroup = (title: string) =>
    setCollapsed((c) => {
      const next = c.includes(title) ? c.filter((t) => t !== title) : [...c, title];
      try {
        localStorage.setItem(COLLAPSE_KEY, JSON.stringify(next));
      } catch {
        /* tarayıcı depolaması kapalıysa yalnızca bu oturumda geçerli */
      }
      return next;
    });
  // Menünün kaydırma yeri (9): sayfa yenilenince menü en başa dönmez, kaldığı yerden açılır. Menü öğeleri yetki ve
  // modül bilgisi geldikçe uzar; kaydedilen yer, menü o yüksekliğe ulaşınca (en geç birkaç saniye içinde) geri konur.
  const navRef = useRef<HTMLElement>(null);
  const restored = useRef(false);
  useEffect(() => {
    const el = navRef.current;
    if (!el || restored.current) return;
    let saved = 0;
    try {
      saved = Number(sessionStorage.getItem(SCROLL_KEY)) || 0;
    } catch {
      /* tarayıcı depolaması kapalı */
    }
    if (!saved) {
      restored.current = true;
      return;
    }
    el.scrollTop = saved;
    if (Math.abs(el.scrollTop - saved) < 2) {
      restored.current = true;
      // Kaldığı yer açık sayfayı göstermiyorsa (başka sayfaya bağlantıyla gelince) açık sayfa görünür yere gelir
      el.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
    }
  });
  useEffect(() => {
    const t = setTimeout(() => (restored.current = true), 4000);
    return () => clearTimeout(t);
  }, []);
  // Açık sayfa menüde görünmüyorsa görünür yere kaydırılır (ör. başka sekmeden bağlantıyla gelince)
  useEffect(() => {
    if (!restored.current) return;
    navRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [current]);
  const saveScroll = (e: React.UIEvent<HTMLElement>) => {
    if (!restored.current) return;
    try {
      sessionStorage.setItem(SCROLL_KEY, String(Math.round(e.currentTarget.scrollTop)));
    } catch {
      /* tarayıcı depolaması kapalı */
    }
  };
  return (
    <div className="relative flex h-full flex-col overflow-hidden border-r border-slate-200 bg-slate-50 text-slate-600 dark:bg-night-base">

      <div className="relative flex items-center gap-2.5 px-5 pt-5 pb-4">
        <BrandMark className="size-9 shrink-0 drop-shadow-sm" />
        <div className="leading-tight">
          <BrandName className="block text-[17px] font-extrabold tracking-tight text-ink" />
          <div className="text-2xs font-medium text-slate-500">Yönetim Paneli</div>
        </div>
      </div>
      <div className="relative px-3 pb-4">
        <SchoolSwitcher />
      </div>
      <nav ref={navRef} onScroll={saveScroll} className="relative flex-1 space-y-3 overflow-y-auto px-3 pb-4 [scrollbar-width:thin]">
        {/* Telefonda açılan menü: uygulamayı indirme şeridi, altında tam liste */}
        {onNavigate && <PhoneShortcuts />}
        {nav.map((group) => {
          const items = group.items.filter((i) => (!i.permission || can(i.permission)) && (isLocked(i) && i.lockedWhen ? i.lockedWhen(settings, who) : !i.when || i.when(settings, who)));
          if (!items.length) return null;
          const links = (
            <div id={`nav-${group.title}`} className="space-y-0.5">
              {items.map((item) => (
                <NavLink key={item.to} to={item.to} end={item.to === '/'} onClick={onNavigate} className={navLinkClass}>
                  {({ isActive }) => (
                    <>
                      <item.icon className={clsx('size-[18px] shrink-0 transition-colors', isActive ? 'text-white' : 'text-slate-400 group-hover:text-slate-600')} />
                      <span className={clsx('truncate', isLocked(item) && !isActive && 'opacity-60')}>{item.label}</span>
                      {isLocked(item) && <Lock aria-label="Profesyonel pakette" className={clsx('ml-auto size-3.5 shrink-0', isActive ? 'text-white/80' : 'text-slate-400')} />}
                      {item.badge && badges[item.badge] > 0 && (
                        <span className="ml-auto rounded-full bg-rose-600 px-1.5 py-px text-2xs font-extrabold text-white tabular-nums">{badges[item.badge]}</span>
                      )}
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          );
          if (!group.title) return <div key="root">{links}</div>;
          // Açık sayfanın grubu her zaman açık kalır; diğerleri kullanıcının seçimine göre katlanır
          const active = items.some((i) => i.to === current);
          const open = active || !collapsed.includes(group.title);
          return (
            <div key={group.title}>
              <button
                type="button"
                aria-expanded={open}
                aria-controls={`nav-${group.title}`}
                disabled={active}
                onClick={() => toggleGroup(group.title)}
                className="flex w-full items-center gap-1.5 rounded-full px-3.5 pb-1.5 text-left text-xs font-bold text-slate-400 transition hover:text-slate-600 disabled:cursor-default disabled:hover:text-slate-400"
              >
                <span className="flex-1">{group.title}</span>
                {!open && <span className="rounded-full bg-slate-200/70 px-1.5 text-[10.5px] font-bold text-slate-500">{items.length}</span>}
                <ChevronDown className={clsx('size-3.5 transition-transform', !open && '-rotate-90', active && 'opacity-0')} />
              </button>
              {open && links}
            </div>
          );
        })}
        {me?.user.isSuperAdmin && (
          <div>
            {!platformOnly && <div className="px-3.5 pb-1.5 text-xs font-bold text-slate-400">Platform</div>}
            {platformOnly && (
              <NavLink to="/" end onClick={onNavigate} className={navLinkClass}>
                <LayoutDashboard className="size-[18px]" /> Genel Bakış
              </NavLink>
            )}
            <NavLink to="/platform" end onClick={onNavigate} className={navLinkClass}>
              <Building2 className="size-[18px]" /> Abonelikler
            </NavLink>
            <NavLink to="/tatil-takvimi" onClick={onNavigate} className={navLinkClass}>
              <CalendarRange className="size-[18px]" /> MEB çalışma takvimi
            </NavLink>
            <NavLink to="/platform/destek" onClick={onNavigate} className={navLinkClass}>
              <Lifebuoy2 className="size-[18px]" /> Destek talepleri
            </NavLink>
            <NavLink to="/platform/iletisim" onClick={onNavigate} className={navLinkClass}>
              <Inbox className="size-[18px]" /> İletişim talepleri
            </NavLink>
            <NavLink to="/platform/tahta-programlari" onClick={onNavigate} className={navLinkClass}>
              <Presentation className="size-[18px]" /> Tahta programları
            </NavLink>
            <NavLink to="/platform/e-posta" onClick={onNavigate} className={navLinkClass}>
              <Mail className="size-[18px]" /> E-posta ayarları
            </NavLink>
          </div>
        )}
      </nav>
      <div className="relative border-t border-slate-200 p-3">
        <AccountSwitchButton />
        <div className="flex items-center gap-1">
          <NavLink to="/hesap" onClick={onNavigate} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-2xl px-2 py-2 transition hover:bg-slate-200/60">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-tile-sky text-xs font-extrabold text-tile-sky-ink">
              {initials(me?.user.fullName)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-ink">{me?.user.fullName}</div>
              <div className="truncate text-xs text-slate-500">{me?.user.email}</div>
            </div>
          </NavLink>
          <button
            type="button"
            title="Çıkış yap"
            aria-label="Çıkış yap"
            onClick={() => void logout()}
            className="flex size-9 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-200/60 hover:text-ink"
          >
            <LogOut className="size-[18px]" />
          </button>
        </div>
      </div>
    </div>
  );
}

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
          <EmergencyButton />
          <NotificationBell />
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}

export function Layout() {
  const [open, setOpen] = useState(false);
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
    <div className="relative min-h-dvh lg:pl-72">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-72 lg:block">
        <Sidebar />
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
    </div>
  );
}

/**
 * Telefondaki menünün başı: uygulamayı indirme şeridi. (Uygulamanın tarayıcı sürümünü açan düğme ve kısayol kartları
 * kaldırıldı: panelde menünün tamamı zaten altta; tarayıcı sürümü geniş ekranda ortalanmış telefon görünümü veriyordu.)
 */
function PhoneShortcuts() {
  return (
    <div className="flex items-center gap-2 rounded-2xl bg-petrol p-3 text-white">
      <MonitorSmartphone className="size-5 shrink-0" />
      <span className="flex-1 text-sm font-extrabold">Telefonda uygulamada daha kolay</span>
      <a href="/indir" className="flex items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-xs font-extrabold text-petrol">
        <Download className="size-3.5" />
        İndir
      </a>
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
