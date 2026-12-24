/*
 * Sol menü. Üstte günlük işler, ince ayırıcının altında yönetim ve ayarlar. Bölüme tıklayınca sayfaları altında açılır
 * (aynı anda tek bölüm); alt sayfalar ince dikey çizgiyle bağlı, içeriden başlar ve simgesizdir. Ayar sayfalarının
 * bölümleri de menüdedir. Alttaki arama menüdeki sayfaları ve ayarları süzer (Ctrl+K). Bilgisayarda menü simge
 * şeridine daraltılabilir (seçim bu tarayıcıda kalır); o zaman bölümler sayfanın üstüne, yandan tam boy açılır.
 */
import { schoolFullName } from '@okulpano/shared';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Fragment, useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useInternshipAccess, useSchool } from '../lib/data.ts';
import { inNavItem, NAV, type NavItem } from '../lib/nav.ts';
import { openCount, useCoverDay } from '../pages/covers/Covers.tsx';
import { AccountSwitchButton } from './AccountSwitch.tsx';
import { BrandMark, BrandName } from './Brand.tsx';
import { Building2, CalendarRange, ChevronRight, ChevronsUpDown, Download, Inbox, LayoutDashboard, Lifebuoy2, Lock, LogOut, Mail, MonitorSmartphone, Presentation, School, Search, SidebarClose, SidebarOpen, UserCog, X } from './icons.tsx';
import { Select } from './ui.tsx';

function SchoolSwitcher() {
  const { me, school, setSchoolId } = useAuth();
  if (!me || me.schools.length === 0) return null;
  const note = school?.support ? 'Destek erişimi' : me.schools.length > 1 ? `${me.schools.length} okul` : '';
  const body = (
    <>
      <SchoolBadge name={school?.name ?? ''} logo={school?.logoUrl ?? null} />
      <div className="min-w-0 flex-1">
        <div className="line-clamp-3 text-sm leading-snug font-bold text-ink">{school ? schoolFullName(school.name, school.schoolType) : 'Okul seçin'}</div>
        {/* Tek okulu olanda ikinci satır yok; unvan altta, kullanıcının adının altında */}
        {note && <div className="text-xs text-slate-500">{note}</div>}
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
const topRow = (on: boolean) => clsx(row, 'min-h-9 py-1.5 text-[13.5px]', rowTone(on));
const subRow = (on: boolean) => clsx(row, 'min-h-8 py-1 text-xs-plus', rowTone(on));
const tree = 'mt-0.5 mb-2 ml-5 space-y-0.5 border-l border-slate-300 pl-2.5';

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

/** Menüde çizilen satır: adresi, seçili mi, işaretleri ve varsa altındaki bölümler */
interface Row {
  to: string;
  label: string;
  icon: NavItem['icon'];
  keywords: string;
  on: boolean;
  locked: boolean;
  count: number;
  sub?: Row[];
}
/** `direct`: tek sayfalı bölüm, başlığı doğrudan bağlantıdır */
type Section = { title: string; icon: NavItem['icon']; zone?: 'admin'; rows: Row[]; direct: boolean };
/** Aramada büyük/küçük harf ve Türkçe karakter farkı aranmaz ("odev" → "ödev", "IZIN" → "izin") */
const plain = (s: string) =>
  s
    .toLocaleLowerCase('tr-TR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replaceAll('ı', 'i');
const exact = (to: string) => to === '/platform' || to === '/akilli-tahtalar';

/** Yandan açılan panelde arama */
const SEARCH = 'arama';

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
  const { pathname, search } = useLocation();
  const toRow = (item: NavItem): Row => {
    const here = item.to === '/' || exact(item.to) ? pathname === item.to : inNavItem(pathname, item.to);
    const subs = item.sub?.items.filter((x) => !x.when || x.when(settings, who)) ?? [];
    const asked = new URLSearchParams(search).get(item.sub?.param ?? '');
    const active = subs.find((x) => x.key === asked)?.key ?? subs[0]?.key;
    return {
      to: item.to,
      label: item.label,
      icon: item.icon,
      keywords: item.keywords ?? '',
      on: here || pathname === item.also,
      locked: isLocked(item),
      count: item.badge ? badges[item.badge] : 0,
      sub: subs.length
        ? subs.map((x) => ({ to: `${item.to}?${item.sub!.param}=${x.key}`, label: x.label, icon: item.icon, keywords: x.keywords, on: here && x.key === active, locked: false, count: 0 }))
        : undefined,
    };
  };
  const sections: Section[] = nav
    .filter((g) => g.title)
    .map((g) => ({
      group: g,
      items: g.items.filter((i) => !i.hidden && (!i.permission || can(i.permission)) && (isLocked(i) && i.lockedWhen ? i.lockedWhen(settings, who) : !i.when || i.when(settings, who))),
    }))
    .filter((g) => g.items.length)
    .map(({ group: g, items }) => {
      const rows = items.map(toRow);
      const base = { title: g.title, icon: g.icon, zone: g.zone };
      if (rows.length > 1) return { ...base, rows, direct: false };
      // Tek sayfalı bölüm: sayfanın kendi bölümleri varsa (Genel Ayarlar) onlar açılır, yoksa başlık bağlantıdır
      if (rows[0]!.sub) return { ...base, rows: rows[0]!.sub, direct: false };
      return { ...base, title: items[0]!.soloLabel ?? items[0]!.label, rows, direct: true };
    });
  const platformRows = PLATFORM_NAV.map(toRow);
  // Destek erişimiyle okula bakan platform yöneticisi: Platform sayfaları da bir bölümdür
  if (me?.user.isSuperAdmin && !platformOnly) sections.push({ title: 'Platform', icon: Building2, zone: 'admin', rows: platformRows, direct: false });
  const current = sections.find((g) => g.rows.some((r) => r.on))?.title ?? null;
  // Adın altında unvan: kadrodaki unvan, yoksa hesap rolü; platform hesabında "Platform yöneticisi"
  const position = me?.user.isSuperAdmin ? 'Platform yöneticisi' : access ? roleLabel(access) : '';
  const home = toRow({ to: '/', label: 'Genel Bakış', icon: LayoutDashboard });
  // Açık bölüm; sayfa değişince o sayfanın bölümü açılır. Genel Bakış ve Hesabım'da son açılan bölüm kalır
  const [opened, setOpened] = useState<string | null>(current);
  // Daraltılmış menü: simgenin üstüne gelince adı, tıklayınca bölümün sayfaları yandan tam boy açılır (sayfanın üstünde)
  const [tip, setTip] = useState<{ title: string; top: number } | null>(null);
  const [panel, setPanel] = useState<string | null>(null);
  useEffect(() => {
    if (current) setOpened(current);
    setPanel(null);
    setTip(null);
  }, [current, pathname, search]);
  const root = useRef<HTMLDivElement>(null);
  // Seçili sayfa menünün görünmeyen kısmında kalmasın (alttaki yönetim bölgesi, kısa ekran)
  useEffect(() => {
    root.current?.querySelector('nav a[aria-current=page]')?.scrollIntoView({ block: 'nearest' });
  }, [pathname, search, opened, sections.length]);
  const badgeOf = (g: Section) => g.rows.reduce((n, r) => n + r.count, 0);

  // Arama: menüdeki sayfaların ve ayar bölümlerinin adında, bölümünde ve anahtar sözcüklerinde
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const words = plain(query.trim()).split(/\s+/).filter(Boolean);
  const account: Row = { to: '/hesap', label: 'Hesabım', icon: UserCog, keywords: 'şifre güvenlik profil', on: false, locked: false, count: 0 };
  const all = [
    { row: home, group: '' },
    ...sections.flatMap((g) => g.rows.flatMap((r) => [{ row: r, group: g.direct ? '' : g.title }, ...(r.sub ?? []).map((x) => ({ row: x, group: `${g.title} › ${r.label}` }))])),
    { row: account, group: '' },
  ];
  const found = words.length ? all.filter(({ row: r, group }) => words.every((w) => plain(`${r.label} ${group} ${r.keywords}`).includes(w))) : [];
  const go = (to: string) => {
    setQuery('');
    setPanel(null);
    navigate(to);
    onNavigate?.();
  };
  const openSearch = () => {
    if (rail) setPanel(SEARCH);
    else input.current?.focus();
  };
  // Daraltılmış menüde arama kutusu yandan açılan panelle birlikte gelir
  useEffect(() => {
    if (panel === SEARCH) input.current?.focus();
  }, [panel]);
  useEffect(() => {
    // Yalnızca bilgisayardaki menü dinler (telefondaki çekmece ayrı bir kopyadır)
    if (!onRail || platformOnly) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k' && root.current?.offsetParent !== null) {
        e.preventDefault();
        openSearch();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
  useEffect(() => {
    if (!panel) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !root.current?.contains(e.target as Node)) setPanel(null);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [panel]);

  /** Bölümün sayfaları. Sayfanın kendi bölümleri (Akıllı Tahtalar › Ayarlar) o sayfadayken, yandan açılan panelde hep açıktır */
  const links = (rows: Row[], wide = false) =>
    rows.map((r) => {
      const open = Boolean(r.sub && (r.on || wide));
      return (
        <div key={r.to}>
          <Link
            to={r.sub?.[0]?.to ?? r.to}
            aria-current={r.on && !r.sub ? 'page' : undefined}
            aria-expanded={r.sub ? open : undefined}
            onClick={() => {
              setPanel(null);
              onNavigate?.();
            }}
            className={clsx(subRow(r.on && !r.sub), wide && 'min-h-10 text-sm', r.sub && open && 'text-ink')}
          >
            <span className={clsx('min-w-0 leading-tight', r.locked && !r.on && 'opacity-60')}>{r.label}</span>
            <NavMarks locked={r.locked} count={r.count} active={r.on} />
            {r.sub && <ChevronRight className={clsx('ml-auto size-4 shrink-0 text-slate-400 transition-transform', open && 'rotate-90')} />}
          </Link>
          {open && <div className={clsx(tree, 'ml-3')}>{links(r.sub!, wide)}</div>}
        </div>
      );
    });
  const results = (
    <>
      {found.map(({ row: r, group }) => (
        <button key={`${group}${r.to}`} type="button" onClick={() => go(r.to)} className={clsx(row, 'min-h-11 py-1.5 text-[13.5px]', rowTone(false))}>
          <r.icon className="size-[18px] shrink-0" />
          <span className="min-w-0 flex-1 leading-tight">
            {r.label}
            {group && <span className="block text-2xs font-medium text-slate-500">{group}</span>}
          </span>
          <NavMarks locked={r.locked} count={0} />
        </button>
      ))}
      {!found.length && <p className="px-3 py-4 text-sm text-slate-500">Bu adla bir sayfa yok.</p>}
    </>
  );
  const searchBox = (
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
          if (e.key === 'Enter' && found[0]) go(found[0].row.to);
          if (e.key === 'Escape') {
            setQuery('');
            input.current?.blur();
          }
        }}
        className="min-w-0 flex-1 border-0 bg-transparent p-0 text-sm text-ink placeholder:text-slate-500 focus:ring-0 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
      />
    </label>
  );

  if (rail) {
    const places: Section[] = [
      { title: home.label, icon: home.icon, rows: [home], direct: true },
      ...(platformOnly ? platformRows.map((r) => ({ title: r.label, icon: r.icon, rows: [r], direct: true })) : sections),
    ];
    const hint = (title: string) => ({
      onMouseEnter: (e: SyntheticEvent<HTMLElement>) => !panel && setTip({ title, top: e.currentTarget.getBoundingClientRect().top }),
      onMouseLeave: () => setTip(null),
    });
    const tile = (active: boolean) => clsx('relative grid size-10 shrink-0 place-items-center rounded-xl transition', rowTone(active));
    const toggle = (title: string) => {
      setTip(null);
      setPanel(panel === title ? null : title);
    };
    const shown = places.find((g) => g.title === panel);
    return (
      <div ref={root} className="flex h-full flex-col items-center border-r border-slate-200 bg-slate-50 dark:bg-night-base">
        <BrandMark className="mt-5 size-9 shrink-0 drop-shadow-sm" />
        <button type="button" aria-label="Menüyü genişlet" onClick={() => onRail?.(false)} className={clsx(tile(false), 'mt-3 mb-2')} {...hint('Menüyü genişlet')}>
          <SidebarOpen className="size-[19px]" />
        </button>
        <nav aria-label="Menü" className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto pb-3 [scrollbar-width:none]" onScroll={() => setTip(null)}>
          {places.map((g, i) => {
            const inner = (
              <>
                <g.icon className="size-[19px]" />
                {badgeOf(g) > 0 && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-rose-600" />}
              </>
            );
            const on = g.rows.some((r) => r.on);
            return (
              <Fragment key={g.title}>
                {g.zone === 'admin' && places[i - 1]?.zone !== 'admin' && <div className="my-1.5 h-px w-8 shrink-0 bg-slate-200" />}
                {g.direct ? (
                  <Link to={g.rows[0]!.to} aria-label={g.title} aria-current={on ? 'page' : undefined} className={tile(on && !panel)} onClick={() => setPanel(null)} {...hint(g.title)}>
                    {inner}
                  </Link>
                ) : (
                  <button type="button" aria-label={g.title} aria-expanded={panel === g.title} className={tile(panel ? panel === g.title : on)} onClick={() => toggle(g.title)} {...hint(g.title)}>
                    {inner}
                  </button>
                )}
              </Fragment>
            );
          })}
        </nav>
        <div className="flex w-full flex-col items-center gap-2 border-t border-slate-200 py-3">
          {!platformOnly && (
            <button type="button" aria-label="Sayfa ara" onClick={() => (panel === SEARCH ? setPanel(null) : openSearch())} className={tile(panel === SEARCH)} {...hint('Sayfa ara')}>
              <Search className="size-[19px]" />
            </button>
          )}
          <Link to="/hesap" aria-label="Hesabım" className="grid size-10 place-items-center rounded-full bg-tile-sky text-xs font-extrabold text-tile-sky-ink" {...hint('Hesabım')}>
            {initials(me?.user.fullName)}
          </Link>
        </div>
        {tip && !panel && (
          <div aria-hidden className="pointer-events-none fixed left-[70px] z-40 rounded-xl border border-slate-200 bg-elevated px-3 py-1.5 text-sm font-semibold whitespace-nowrap text-ink shadow-lg dark:border-white/15" style={{ top: tip.top + 3 }}>
            {tip.title}
          </div>
        )}
        {(shown || panel === SEARCH) && (
          <div role="dialog" aria-label={shown?.title ?? 'Sayfa ara'} className="fixed inset-y-0 left-[76px] z-40 flex w-72 flex-col border-r border-slate-200 bg-elevated shadow-2xl dark:border-white/15">
            <div className="flex items-center gap-2 px-6 pt-6 pb-3">
              <h2 className="flex-1 text-lg font-extrabold tracking-tight text-ink">{shown?.title ?? 'Sayfa ara'}</h2>
              <button type="button" aria-label="Kapat" onClick={() => setPanel(null)} className="-mr-2 grid size-9 place-items-center rounded-xl text-slate-400 transition hover:bg-slate-200/60 hover:text-ink">
                <X className="size-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-3 pb-4 [scrollbar-width:thin]">{shown ? links(shown.rows, true) : words.length > 0 && results}</div>
            {!shown && <div className="border-t border-slate-200 p-3">{searchBox}</div>}
          </div>
        )}
      </div>
    );
  }

  const section = (g: Section, index: number) => {
    if (g.direct) {
      const r = g.rows[0]!;
      return (
        <Link key={g.title} to={r.to} aria-current={r.on ? 'page' : undefined} onClick={onNavigate} className={topRow(r.on)}>
          <g.icon className="size-[18px] shrink-0" />
          <span className={clsx('min-w-0', r.locked && !r.on && 'opacity-60')}>{g.title}</span>
          <NavMarks locked={r.locked} count={r.count} active={r.on} />
        </Link>
      );
    }
    const isOpen = opened === g.title;
    const id = `${onNavigate ? 'm' : ''}nav-${g.zone ?? 'gunluk'}-${index}`;
    const count = isOpen ? 0 : badgeOf(g);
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
        <div id={id} hidden={!isOpen} className={tree}>
          {links(g.rows)}
        </div>
      </div>
    );
  };
  const homeLink = (r: Row) => (
    <Link key={r.to} to={r.to} aria-current={r.on ? 'page' : undefined} onClick={onNavigate} className={topRow(r.on)}>
      <r.icon className="size-[18px] shrink-0" /> {r.label}
    </Link>
  );
  const daily = sections.filter((g) => g.zone !== 'admin');
  const admin = sections.filter((g) => g.zone === 'admin');

  return (
    <div ref={root} className="relative flex h-full flex-col overflow-hidden border-r border-slate-200 bg-slate-50 text-slate-600 dark:bg-night-base">
      <div className="relative flex items-center gap-2.5 px-5 pt-5 pb-4">
        <BrandMark className="size-9 shrink-0 drop-shadow-sm" />
        <BrandName className="block text-[17px] font-extrabold tracking-tight text-ink" />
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
      <nav aria-label="Menü" className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-3 pb-4 [scrollbar-width:thin]">
        {platformOnly ? (
          [home, ...platformRows].map(homeLink)
        ) : words.length > 0 ? (
          results
        ) : (
          <>
            {homeLink(home)}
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
      <div className="relative border-t border-slate-200 p-3">
        {!platformOnly && <div className="pb-2">{searchBox}</div>}
        <AccountSwitchButton />
        <div className="flex items-center gap-1">
          <Link to="/hesap" onClick={onNavigate} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-2xl px-2 py-2 transition hover:bg-slate-200/60">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-tile-sky text-xs font-extrabold text-tile-sky-ink">
              {initials(me?.user.fullName)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-ink">{me?.user.fullName}</div>
              <div className="truncate text-xs text-slate-500">{position}</div>
            </div>
          </Link>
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
