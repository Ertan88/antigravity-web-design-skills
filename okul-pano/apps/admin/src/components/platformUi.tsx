import clsx from 'clsx';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Dots, Search, X } from './icons.tsx';
import { Popover } from './pickers.tsx';
import { IconButton, Input } from './ui.tsx';

/*
 * Platform sayfalarının ortak parçaları (Abonelikler tasarım B):
 * arama kutusu, sayılı süzgeç hapları, ⋯ menüsü ve sağdan açılan ayrıntı paneli.
 */

export function SearchBox({ value, onChange, placeholder, label }: { value: string; onChange: (v: string) => void; placeholder: string; label: string }) {
  return (
    <label className="relative block lg:w-80">
      <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-slate-400" />
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label} className="pl-10" />
    </label>
  );
}

export function FilterChips<K extends string>({ items, value, onChange, label }: { items: { key: K; label: string; count?: number; hideEmpty?: boolean }[]; value: K; onChange: (k: K) => void; label: string }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
      {items.map((f) =>
        f.hideEmpty && !f.count && f.key !== value ? null : (
          <button
            key={f.key}
            type="button"
            aria-pressed={value === f.key}
            onClick={() => onChange(f.key)}
            className={clsx(
              'h-9 rounded-full px-3.5 text-sm font-semibold ring-1 transition',
              value === f.key ? 'bg-ink text-white ring-ink dark:bg-white dark:text-slate-900 dark:ring-white' : 'bg-surface text-slate-600 ring-slate-200 hover:text-ink',
            )}
          >
            {f.label}
            {f.count !== undefined && <span className="ml-1 opacity-70">{f.count}</span>}
          </button>
        ),
      )}
    </div>
  );
}

export interface MenuItem {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  /** Silme gibi geri dönüşü zor işler: kırmızı yazı, üstünde ayraç */
  danger?: boolean;
  hidden?: boolean;
}

/** ⋯ düğmesi ve açılır işlem menüsü; `text` verilirse yazılı düğme olur (ör. sayfa başlığında "⋯ Diğer") */
export function MoreMenu({ label, items, width = 240, text }: { label: string; items: MenuItem[]; width?: number; text?: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const shown = items.filter((x) => !x.hidden);
  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-label={text ? undefined : label}
        title={text ? label : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={
          text
            ? 'inline-flex h-10 items-center gap-2 rounded-full bg-surface px-5 text-sm font-bold whitespace-nowrap text-ink ring-1 ring-slate-200 transition hover:bg-slate-100 hover:ring-slate-300'
            : 'inline-flex size-8 shrink-0 items-center justify-center rounded-full text-slate-500 ring-1 ring-slate-200 transition hover:bg-slate-100 hover:text-ink dark:hover:bg-white/10'
        }
      >
        <Dots className="size-4" />
        {text}
      </button>
      <Popover anchor={ref.current} open={open} onClose={() => setOpen(false)} width={width}>
        <div role="menu" className="grid gap-0.5">
          {shown.map((x, i) => (
            <div key={x.label}>
              {x.danger && i > 0 && <div className="my-1 border-t border-slate-100 dark:border-white/10" />}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  x.onClick();
                }}
                className={clsx(
                  'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-semibold',
                  x.danger ? 'text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-500/10' : 'text-ink hover:bg-slate-100 dark:hover:bg-white/10',
                )}
              >
                {x.icon}
                {x.label}
              </button>
            </div>
          ))}
        </div>
      </Popover>
    </>
  );
}

/** Sağdan açılan ayrıntı paneli (telefonda tam ekran). Esc ve karartmaya tıklama kapatır. */
export function SidePanel({
  title,
  head,
  icon,
  actions,
  onClose,
  footer,
  children,
  wide,
}: {
  title: string;
  head?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-black/40 dark:bg-black/65" onClick={onClose} />
      <aside role="dialog" aria-modal="true" aria-label={title} className={clsx('animate-toast relative flex h-full w-full flex-col bg-elevated shadow-2xl dark:ring-1 dark:ring-white/12', wide ? 'sm:max-w-lg' : 'sm:max-w-md')}>
        <div className="flex items-start gap-3 border-b border-slate-100 px-5 py-4 dark:border-white/10">
          {icon}
          <div className="min-w-0 flex-1">
            <h2 className="text-lg leading-snug font-extrabold tracking-tight break-words text-ink">{title}</h2>
            {head && <div className="mt-1.5">{head}</div>}
          </div>
          {actions}
          <IconButton label="Kapat" onClick={onClose} className="-mr-2">
            <X className="size-5" />
          </IconButton>
        </div>
        <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-5 py-3.5 dark:border-white/10">{footer}</div>}
      </aside>
    </div>,
    document.body,
  );
}

/** Paneldeki başlıklı kutu */
export function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2.5 rounded-2xl bg-surface p-3.5 ring-1 ring-slate-200 dark:ring-white/10">
      <h3 className="text-xs font-bold text-slate-500">{title}</h3>
      {children}
    </section>
  );
}

export function PanelRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="shrink-0 text-slate-500">{label}</span>
      <span className="min-w-0 text-right font-medium break-words text-ink">{children}</span>
    </div>
  );
}

/** Gelen kutusu satırı: okunmamış noktası, tür simgesi, başlık, alt satır, durum ve zaman */
export function InboxRow({ unread, icon, title, meta, sub, status, time, selected, onOpen }: { unread?: boolean; icon: ReactNode; title: string; meta?: string; sub: string; status?: ReactNode; time: string; selected?: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={clsx(
        'flex w-full items-center gap-3 border-b border-slate-100 px-4 py-3 text-left transition last:border-b-0 hover:bg-slate-50 dark:border-white/5 dark:hover:bg-white/5',
        selected && 'bg-brand-50 dark:bg-brand-500/10',
      )}
    >
      <span className={clsx('size-2 shrink-0 rounded-full', unread ? 'bg-brand-600 dark:bg-brand-300' : 'bg-transparent')} aria-label={unread ? 'Yeni' : undefined} />
      {icon}
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className={clsx('truncate text-sm text-ink', unread ? 'font-extrabold' : 'font-bold')}>{title}</span>
          {meta && <span className="hidden truncate text-xs text-slate-500 md:inline">· {meta}</span>}
        </span>
        <span className="mt-0.5 block truncate text-xs text-slate-500">{sub}</span>
      </span>
      {status && <span className="hidden shrink-0 sm:inline-flex">{status}</span>}
      <span className="shrink-0 text-xs whitespace-nowrap text-slate-400">{time}</span>
    </button>
  );
}

/** Türe göre renkli küçük simge kutusu */
export function KindIcon({ tone, children, title }: { tone: 'red' | 'amber' | 'blue' | 'green' | 'slate'; children: ReactNode; title?: string }) {
  const tones = {
    red: 'bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300',
    amber: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
    blue: 'bg-blue-100 text-blue-800 dark:bg-blue-500/15 dark:text-blue-300',
    green: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
    slate: 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300',
  };
  return (
    <span title={title} className={clsx('inline-flex size-9 shrink-0 items-center justify-center rounded-xl', tones[tone])}>
      {children}
    </span>
  );
}
