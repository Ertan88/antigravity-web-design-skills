/*
 * Sol menü. Üstte günlük işler, ince ayırıcının altında yönetim ve ayarlar. Bölüme tıklayınca sayfaları altında açılır
 * (aynı anda tek bölüm); alt sayfalar ince dikey çizgiyle bağlı, içeriden başlar ve simgesizdir. Arama, menüdeki
 * sayfaları süzer (Ctrl+K). Bilgisayarda menü simge şeridine daraltılabilir; seçim bu tarayıcıda kalır.
 */
import { schoolFullName } from '@okulpano/shared';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Fragment, useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useInternshipAccess, useSchool } from '../lib/data.ts';
import { inNavItem, NAV, type NavItem } from '../lib/nav.ts';
import { openCount, useCoverDay } from '../pages/covers/Covers.tsx';
import { AccountSwitchButton } from './AccountSwitch.tsx';
import { BrandMark, BrandName } from './Brand.tsx';
import { Building2, CalendarRange, ChevronRight, ChevronsUpDown, Download, Inbox, LayoutDashboard, Lifebuoy2, Lock, LogOut, Mail, MonitorSmartphone, Presentation, School, Search, SidebarClose, SidebarOpen, UserCog } from './icons.tsx';
import { Select } from './ui.tsx';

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
  s.teacherTitle || (({ owner: 'Okul müdürü', admin: 'Müdür yardımcısı', editor: s.teacherId ? 'Öğretmen' : 'Editör' }) as Record<string, string>)[s.role] || s.role;

const initials = (name: string | undefined) =>
  (name ?? '')
    .split(' ')
    .map((p) => p.charAt(0))
    .slice(0, 2)
    .join('')
    .toLocaleUpperCase('tr-TR');

/** Platform yöneticisinin sayfaları */
const PLATFORM_NAV: NavItem[] = [
  { to: '/platform', label: 'Abonelikler', icon: Building2 },
  { to: '/tatil-takvimi', label: 'MEB çalışma takvimi', icon: CalendarRange },
  { to: '/platform/destek', label: 'Destek talepleri', icon: Lifebuoy2 },
  { to: '/platform/iletisim', label: 'İletişim talepleri', icon: Inbox },
  { to: '/platform/tahta-programlari', label: 'Tahta programları', icon: Presentation },
  { to: '/platform/e-posta', label: 'E-posta ayarları', icon: Mail },
];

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

const RAIL_KEY = 'okulpano.menu-dar';

/** Menü daraltılmış mı (bu tarayıcıda hatırlanır) */
export function useRail(): [boolean, (v: boolean) => void] {
  const [rail, set] = useState(() => {
    try {
      return localStorage.getItem(RAIL_KEY) === '1';
    } catch {
      return false;
    }
  });
  return [
    rail,
    (v) => {
      set(v);
      try {
        localStorage.setItem(RAIL_KEY, v ? '1' : '0');
      } catch {
        // Depolama kapalıysa yalnızca bu açılışta geçerli olur
      }
    },
  ];
}

const row = 'flex w-full items-center gap-3 rounded-xl px-3 text-left font-semibold transition';
const rowTone = (active: boolean) => (active ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-200/60 hover:text-ink');
const topRow = ({ isActive }: { isActive: boolean }) => clsx(row, 'min-h-9 py-1.5 text-[13.5px]', rowTone(isActive));
const subRow = ({ isActive }: { isActive: boolean }) => clsx(row, 'min-h-8 py-1 text-xs-plus', rowTone(isActive));

/** Satırın sağındaki işaretler: paket kilidi ve bekleyen iş sayısı */
function NavMarks({ locked, count, active }: { locked?: boolean; count: number; active?: boolean }) {
  return (
    <>
      {locked && <Lock aria-label="Profesyonel pakette" className={clsx('ml-auto size-3.5 shrink-0', active ? 'text-white/80' : 'text-slate-400')} />}
      {count > 0 && <span className="ml-auto rounded-full bg-slate-200 px-2 py-0.5 text-2xs font-extrabold text-ink tabular-nums">{count}</span>}
    </>
  );
}

const Caption = ({ children }: { children: ReactNode }) => <div className="px-3 pt-3 pb-1 text-2xs font-extrabold tracking-wider text-slate-500">{children}</div>;
const Divider = () => <div className="mx-3 mt-3 h-px bg-slate-200" />;

type Section = { title: string; icon: NavItem['icon']; zone?: 'admin'; items: NavItem[] };
/** Aramada büyük/küçük harf ve Türkçe karakter farkı aranmaz ("odev" → "ödev", "IZIN" → "izin") */
const plain = (s: string) =>
  s
    .toLocaleLowerCase('tr-TR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replaceAll('ı', 'i');
const exact = (to: string) => to === '/platform' || to === '/akilli-tahtalar';

export function Sidebar({ onNavigate, rail = false, onRail }: { onNavigate?: () => void; rail?: boolean; onRail?: (v: boolean) => void }) {
  const { me, can, logout, school: access } = useAuth();
  const school = useSchool();
  const settings = school.data?.settings;
  // Mesleki eğitim menüsü: kimin göreceğine sunucu karar verir (yönetim, işaretli koordinatör, alan şefi)
  const internship = useInternshipAccess(Boolean(settings?.internshipEnabled));
  // Menü rozetleri: atanmamış boş ders ve nöbet yeri sayısı (nöbet yetkisi olana)
  const coverDay = useCoverDay();
  // Açık tahta arızaları: yalnızca tahtaları yönetene ve özellik pakette varsa
  const canBoards = Boolean(access && (can('screens.manage') || access.boardManager) && school.data?.features?.boards);
  const boards = useQuery({ queryKey: [access?.id, 'boards'], queryFn: () => api<{ openFaults?: unknown[] }[]>(`/api/schools/${access!.id}/boards`), enabled: canBoards, staleTime: 60_000 });
  const badges = { coverOpen: openCount(coverDay.data), boardFaults: canBoards && Array.isArray(boards.data) ? boards.data.reduce((n, b) => n + (b.openFaults?.length ?? 0), 0) : 0 };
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
  const { pathname } = useLocation();
  const sections: Section[] = nav
    .filter((g) => g.title)
    .map((g) => ({
      title: g.title,
      icon: g.icon,
      zone: g.zone,
      items: g.items.filter((i) => (!i.permission || can(i.permission)) && (isLocked(i) && i.lockedWhen ? i.lockedWhen(settings, who) : !i.when || i.when(settings, who))),
    }))
    .filter((g) => g.items.length);
  // Destek erişimiyle okula bakan platform yöneticisi: Platform sayfaları da bir bölümdür
  if (me?.user.isSuperAdmin && !platformOnly) sections.push({ title: 'Platform', icon: Building2, zone: 'admin', items: PLATFORM_NAV });
  const current = sections.find((g) => g.items.some((i) => inNavItem(pathname, i.to)))?.title ?? null;
  // Açık bölüm; sayfa değişince o sayfanın bölümü açılır. Genel Bakış ve Hesabım'da son açılan bölüm kalır
  const [opened, setOpened] = useState<string | null>(current);
  // Daraltılmış menüde simgenin yanında çıkan ad ya da sayfa listesi
  const [fly, setFly] = useState<{ title: string; top: number; list: boolean } | null>(null);
  useEffect(() => {
    if (current) setOpened(current);
    setFly(null);
  }, [current, pathname]);
  const root = useRef<HTMLDivElement>(null);
  // Seçili sayfa menünün görünmeyen kısmında kalmasın (alttaki yönetim bölgesi, kısa ekran)
  useEffect(() => {
    root.current?.querySelector('nav a[aria-current=page]')?.scrollIntoView({ block: 'nearest' });
  }, [pathname, opened, sections.length]);
  const badgeOf = (items: NavItem[]) => items.reduce((n, i) => n + (i.badge ? badges[i.badge] : 0), 0);

  // Arama: menüdeki sayfaların adında, bölümünde ve anahtar sözcüklerinde
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const words = plain(query.trim()).split(/\s+/).filter(Boolean);
  const home: NavItem = { to: '/', label: 'Genel Bakış', icon: LayoutDashboard };
  const found = words.length
    ? [{ title: '', items: [home] }, ...sections, { title: '', items: [{ to: '/hesap', label: 'Hesabım', icon: UserCog, keywords: 'şifre güvenlik profil' }] as NavItem[] }]
        .flatMap((g) => g.items.map((item) => ({ item, group: g.title === item.label ? '' : g.title })))
        .filter(({ item, group }) => words.every((w) => plain(`${item.label} ${group} ${item.keywords ?? ''}`).includes(w)))
    : [];
  const go = (to: string) => {
    setQuery('');
    navigate(to);
    onNavigate?.();
  };
  const focusSearch = () => {
    onRail?.(false);
    requestAnimationFrame(() => input.current?.focus());
  };
  useEffect(() => {
    // Yalnızca bilgisayardaki menü dinler (telefondaki çekmece ayrı bir kopyadır)
    if (!onRail || platformOnly) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k' && root.current?.offsetParent !== null) {
        e.preventDefault();
        onRail(false);
        requestAnimationFrame(() => input.current?.focus());
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onRail, platformOnly]);
  useEffect(() => {
    if (!fly?.list) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !root.current?.contains(e.target as Node)) setFly(null);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [fly?.list]);

  const label = (g: Section, only: NavItem) => (g.items.length === 1 ? (only.soloLabel ?? only.label) : g.title);
  const subLinks = (g: Section) =>
    g.items.map((item) => (
      <NavLink key={item.to} to={item.to} end={exact(item.to)} onClick={onNavigate} className={subRow}>
        {({ isActive }) => (
          <>
            <span className={clsx('min-w-0 leading-tight', isLocked(item) && !isActive && 'opacity-60')}>{item.label}</span>
            <NavMarks locked={isLocked(item)} count={item.badge ? badges[item.badge] : 0} active={isActive} />
          </>
        )}
      </NavLink>
    ));

  if (rail) {
    const places: Section[] = [{ title: 'Genel Bakış', icon: LayoutDashboard, items: [home] }, ...(platformOnly ? PLATFORM_NAV.map((i) => ({ title: i.label, icon: i.icon, items: [i] })) : sections)];
    const tip = (title: string) => ({
      onMouseEnter: (e: SyntheticEvent<HTMLElement>) => !fly?.list && setFly({ title, top: e.currentTarget.getBoundingClientRect().top, list: false }),
      onMouseLeave: () => !fly?.list && setFly(null),
    });
    const tile = (active: boolean) => clsx('relative grid size-10 shrink-0 place-items-center rounded-xl transition', rowTone(active));
    const open = fly?.list ? places.find((g) => g.title === fly.title) : undefined;
    return (
      <div ref={root} className="flex h-full flex-col items-center border-r border-slate-200 bg-slate-50 dark:bg-night-base">
        <BrandMark className="mt-5 size-9 shrink-0 drop-shadow-sm" />
        <button type="button" aria-label="Menüyü genişlet" onClick={() => onRail?.(false)} className={clsx(tile(false), 'mt-3')} {...tip('Menüyü genişlet')}>
          <SidebarOpen className="size-[19px]" />
        </button>
        {!platformOnly && (
          <button type="button" aria-label="Sayfa ara" onClick={focusSearch} className={clsx(tile(false), 'mb-2')} {...tip('Sayfa ara (Ctrl + K)')}>
            <Search className="size-[19px]" />
          </button>
        )}
        <nav aria-label="Menü" className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto pb-3 [scrollbar-width:none]" onScroll={() => setFly(null)}>
          {places.map((g, i) => {
            const only = g.items.length === 1 ? g.items[0]! : null;
            const name = label(g, g.items[0]!);
            const inner = (
              <>
                <g.icon className="size-[19px]" />
                {badgeOf(g.items) > 0 && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-rose-600" />}
              </>
            );
            return (
              <Fragment key={g.title}>
                {g.zone === 'admin' && places[i - 1]?.zone !== 'admin' && <div className="my-1.5 h-px w-8 shrink-0 bg-slate-200" />}
                {only ? (
                  <NavLink to={only.to} end={only.to === '/' || exact(only.to)} aria-label={name} className={({ isActive }) => tile(isActive)} {...tip(name)}>
                    {inner}
                  </NavLink>
                ) : (
                  <button
                    type="button"
                    aria-label={name}
                    aria-expanded={open === g}
                    className={tile(current === g.title)}
                    {...tip(name)}
                    onClick={(e) => setFly(open === g ? null : { title: g.title, top: e.currentTarget.getBoundingClientRect().top, list: true })}
                  >
                    {inner}
                  </button>
                )}
              </Fragment>
            );
          })}
        </nav>
        <div className="flex w-full justify-center border-t border-slate-200 py-3">
          <NavLink to="/hesap" aria-label="Hesabım" className="grid size-10 place-items-center rounded-full bg-tile-sky text-xs font-extrabold text-tile-sky-ink" {...tip('Hesabım')}>
            {initials(me?.user.fullName)}
          </NavLink>
        </div>
        {fly && !fly.list && (
          <div aria-hidden className="pointer-events-none fixed left-[70px] z-40 rounded-xl border border-slate-200 bg-elevated px-3 py-1.5 text-sm font-semibold whitespace-nowrap text-ink shadow-lg dark:border-white/15" style={{ top: fly.top + 3 }}>
            {fly.title}
          </div>
        )}
        {fly && open && (
          <div className="fixed left-[70px] z-40 w-60 rounded-2xl border border-slate-200 bg-elevated p-2 shadow-2xl dark:border-white/15" style={{ top: `clamp(0.5rem, ${fly.top}px, calc(100dvh - ${open.items.length * 2.125 + 3.5}rem))` }}>
            <div className="px-3 pt-1 pb-1.5 text-sm font-extrabold text-ink">{open.title}</div>
            <div className="grid gap-0.5">{subLinks(open)}</div>
          </div>
        )}
      </div>
    );
  }

  const section = (g: Section) => {
    const only = g.items.length === 1 ? g.items[0]! : null;
    if (only) {
      return (
        <NavLink key={g.title} to={only.to} onClick={onNavigate} className={topRow}>
          {({ isActive }) => (
            <>
              <g.icon className="size-[18px] shrink-0" />
              <span className={clsx('min-w-0', isLocked(only) && !isActive && 'opacity-60')}>{label(g, only)}</span>
              <NavMarks locked={isLocked(only)} count={badgeOf(g.items)} active={isActive} />
            </>
          )}
        </NavLink>
      );
    }
    const isOpen = opened === g.title;
    const id = `${onNavigate ? 'm' : ''}nav-${sections.findIndex((s) => s.title === g.title)}`;
    const count = isOpen ? 0 : badgeOf(g.items);
    return (
      <div key={g.title}>
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={id}
          onClick={() => setOpened(isOpen ? null : g.title)}
          className={clsx(row, 'min-h-9 py-1.5 text-[13.5px] hover:bg-slate-200/60 hover:text-ink', isOpen || current === g.title ? 'text-ink' : 'text-slate-600')}
        >
          <g.icon className="size-[18px] shrink-0" />
          <span className="min-w-0 flex-1">{g.title}</span>
          {count > 0 ? <NavMarks count={count} /> : <ChevronRight className={clsx('size-4 shrink-0 text-slate-400 transition-transform', isOpen && 'rotate-90')} />}
        </button>
        <div id={id} hidden={!isOpen} className="mt-0.5 mb-2 ml-5 space-y-0.5 border-l border-slate-300 pl-2.5">
          {subLinks(g)}
        </div>
      </div>
    );
  };
  const daily = sections.filter((g) => g.zone !== 'admin');
  const admin = sections.filter((g) => g.zone === 'admin');

  return (
    <div ref={root} className="relative flex h-full flex-col overflow-hidden border-r border-slate-200 bg-slate-50 text-slate-600 dark:bg-night-base">
      <div className="relative flex items-center gap-2.5 px-5 pt-5 pb-4">
        <BrandMark className="size-9 shrink-0 drop-shadow-sm" />
        <div className="leading-tight">
          <BrandName className="block text-[17px] font-extrabold tracking-tight text-ink" />
          <div className="text-2xs font-medium text-slate-500">Yönetim Paneli</div>
        </div>
        {onRail && (
          <button type="button" aria-label="Menüyü daralt" title="Menüyü daralt" onClick={() => onRail(true)} className="-mr-2 ml-auto grid size-9 place-items-center rounded-xl text-slate-400 transition hover:bg-slate-200/60 hover:text-ink">
            <SidebarClose className="size-[19px]" />
          </button>
        )}
      </div>
      <div className="relative px-3 pb-3">
        <SchoolSwitcher />
      </div>
      {/* Telefonda açılan menü: uygulamayı indirme şeridi, altında tam liste */}
      {onNavigate && (
        <div className="px-3 pb-3">
          <PhoneShortcuts />
        </div>
      )}
      {platformOnly ? (
        <nav aria-label="Menü" className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-4 [scrollbar-width:thin]">
          {[home, ...PLATFORM_NAV].map((item) => (
            <NavLink key={item.to} to={item.to} end={item.to === '/' || exact(item.to)} onClick={onNavigate} className={topRow}>
              <item.icon className="size-[18px]" /> {item.label}
            </NavLink>
          ))}
        </nav>
      ) : (
        <>
          <div className="px-3 pb-3">
            <label className="flex h-10 items-center gap-2.5 rounded-xl bg-surface px-3 ring-1 ring-slate-200 focus-within:ring-2 focus-within:ring-ink">
              <Search className="size-4 shrink-0 text-slate-400" />
              <input
                ref={input}
                type="search"
                aria-label="Menüde sayfa ara"
                placeholder="Sayfa ara…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && found[0]) go(found[0].item.to);
                  if (e.key === 'Escape') {
                    setQuery('');
                    input.current?.blur();
                  }
                }}
                className="min-w-0 flex-1 border-0 bg-transparent p-0 text-sm text-ink placeholder:text-slate-500 focus:ring-0 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
              />
              {onRail && !query && <kbd className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 font-sans text-2xs font-bold text-slate-500 ring-1 ring-slate-200">Ctrl K</kbd>}
            </label>
          </div>
          <nav aria-label="Menü" className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-3 pb-4 [scrollbar-width:thin]">
            {words.length > 0 ? (
              <>
                {found.map(({ item, group }) => (
                  <button key={item.to} type="button" onClick={() => go(item.to)} className={clsx(row, 'min-h-11 py-1.5 text-[13.5px]', rowTone(false))}>
                    <item.icon className="size-[18px] shrink-0" />
                    <span className="min-w-0 flex-1 leading-tight">
                      {item.label}
                      {group && <span className="block text-2xs font-medium text-slate-500">{group}</span>}
                    </span>
                    <NavMarks locked={isLocked(item)} count={0} />
                  </button>
                ))}
                {!found.length && <p className="px-3 py-4 text-sm text-slate-500">Bu adla bir sayfa yok.</p>}
              </>
            ) : (
              <>
                <NavLink to="/" end onClick={onNavigate} className={topRow}>
                  <LayoutDashboard className="size-[18px] shrink-0" /> Genel Bakış
                </NavLink>
                {daily.length > 0 && <Caption>GÜNLÜK İŞLER</Caption>}
                {daily.map(section)}
                {admin.length > 0 && (
                  <>
                    <Divider />
                    <Caption>YÖNETİM VE AYARLAR</Caption>
                    {admin.map(section)}
                  </>
                )}
              </>
            )}
          </nav>
        </>
      )}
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
