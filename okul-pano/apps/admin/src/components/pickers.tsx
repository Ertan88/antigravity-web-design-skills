import { bellStarts, dialLabels, dialPick, dialPos, normalizeClock, type DialMode } from '@okulpano/shared';
import clsx from 'clsx';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useList } from '../lib/data.ts';
import { CalendarDays, ChevronLeft, ChevronRight, Clock, X } from './icons.tsx';

/*
 * Ortak tarih ve saat seçicileri (bütün panel): tarayıcının kendi kutusu yerine aynı görünüşte takvim ve saat kadranı.
 * Kutuya tıklayınca altında açılır. Saat kutusuna klavyeyle de yazılır ("0830", "8.30" → 08:30); kadranda önce saat
 * (dış halka 1–12, iç halka 13–00), sonra dakika seçilir; üstte okulun ders başı saatleri tek tıkla gelir.
 * Değer biçimleri: tarih "2026-10-29", saat "08:30". `onChange` olayı yazı kutusundaki gibidir (e.target.value).
 */

const control =
  'flex h-10 w-full items-center gap-2 rounded-xl border-0 bg-surface px-3.5 text-left text-sm text-ink ring-1 ring-slate-200 transition hover:ring-slate-300 focus-within:ring-2 focus-within:ring-ink disabled:bg-slate-50';

type ChangeLike = { target: { value: string } };

/** Kutunun altında (yer yoksa üstünde) açılan katman; dışarı tıklayınca ve Esc ile kapanır */
export function Popover({ anchor, open, onClose, children, width }: { anchor: HTMLElement | null; open: boolean; onClose: () => void; children: ReactNode; width: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; up: boolean } | null>(null);
  useLayoutEffect(() => {
    if (!open || !anchor) return;
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const h = box.current?.offsetHeight ?? 380;
      const up = r.bottom + h + 8 > window.innerHeight && r.top > h + 8;
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
      setPos({ left, top: up ? r.top - 6 : r.bottom + 6, up });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, anchor, width]);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (box.current?.contains(t) || anchor?.contains(t)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key, true);
    };
  }, [open, anchor, onClose]);
  if (!open) return null;
  return createPortal(
    <div
      ref={box}
      role="dialog"
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, width, transform: pos?.up ? 'translateY(-100%)' : undefined }}
      className="fixed z-[80] rounded-2xl border border-slate-200 bg-elevated p-3 text-ink shadow-[0_18px_40px_-16px_rgb(0_0_0/0.35),0_2px_6px_rgb(0_0_0/0.06)] dark:border-white/15"
    >
      {children}
    </div>,
    document.body,
  );
}

/* ---------------- Takvim ---------------- */

const WEEK = ['Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct', 'Pz'];
const monthFmt = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const longFmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const utc = (iso: string) => new Date(`${iso}T12:00:00Z`);
const isoOf = (d: Date) => d.toISOString().slice(0, 10);
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function Calendar({ value, min, max, onPick }: { value: string | null; min?: string; max?: string; onPick: (iso: string) => void }) {
  const today = localToday();
  const [month, setMonth] = useState(() => `${(value ?? today).slice(0, 7)}-01`);
  const first = utc(month);
  const lead = (first.getUTCDay() + 6) % 7;
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = new Date(first); d.getUTCMonth() === first.getUTCMonth(); d.setUTCDate(d.getUTCDate() + 1)) cells.push(isoOf(d));
  while (cells.length % 7) cells.push(null);
  const shift = (n: number) => {
    const d = new Date(first);
    d.setUTCMonth(d.getUTCMonth() + n);
    setMonth(isoOf(d));
  };
  // Yıl çok uzaktaysa (ör. doğum tarihi) ay ay gitmek yorucu: yıl seçimi
  const year = first.getUTCFullYear();
  return (
    <div>
      <div className="mb-2 flex items-center gap-1">
        <button type="button" aria-label="Önceki ay" onClick={() => shift(-1)} className="flex size-8 items-center justify-center rounded-full hover:bg-slate-100">
          <ChevronLeft className="size-4" />
        </button>
        <div className="flex-1 text-center text-sm font-extrabold capitalize">{monthFmt.format(first)}</div>
        <select
          aria-label="Yıl"
          value={year}
          onChange={(e) => setMonth(`${e.target.value}-${month.slice(5, 7)}-01`)}
          className="rounded-lg bg-slate-100 px-1.5 py-1 text-xs font-bold text-ink"
        >
          {Array.from({ length: 111 }, (_, i) => Number(today.slice(0, 4)) + 5 - i).map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <button type="button" aria-label="Sonraki ay" onClick={() => shift(1)} className="flex size-8 items-center justify-center rounded-full hover:bg-slate-100">
          <ChevronRight className="size-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center">
        {WEEK.map((w) => (
          <div key={w} className="py-1 text-[10.5px] font-extrabold text-slate-400">
            {w}
          </div>
        ))}
        {cells.map((d, i) => {
          if (!d) return <div key={`e${i}`} />;
          const off = Boolean((min && d < min) || (max && d > max));
          const on = d === value;
          const wd = (utc(d).getUTCDay() + 6) % 7;
          return (
            <button
              key={d}
              type="button"
              disabled={off}
              aria-pressed={on}
              aria-label={longFmt.format(utc(d))}
              onClick={() => onPick(d)}
              className={clsx(
                'h-8 rounded-lg text-[13px] font-bold transition',
                on ? 'bg-ink text-surface' : off ? 'cursor-default text-slate-300' : wd >= 5 ? 'text-slate-400 hover:bg-slate-100' : 'hover:bg-slate-100',
                d === today && !on && 'ring-1 ring-ink',
              )}
            >
              {Number(d.slice(8, 10))}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Tarih kutusu: tıklayınca takvim açılır. `Input type="date"` yerine kullanılır (aynı özellikler). */
export function DateInput({
  id,
  value,
  onChange,
  min,
  max,
  className,
  invalid,
  disabled,
  placeholder = 'Tarih seçin',
  'aria-label': ariaLabel,
}: {
  id?: string;
  value: string | null | undefined;
  onChange: (e: ChangeLike) => void;
  min?: string;
  max?: string;
  className?: string;
  invalid?: boolean;
  disabled?: boolean;
  placeholder?: string;
  'aria-label'?: string;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const v = value && ISO.test(value) ? value : null;
  const set = (x: string) => onChange({ target: { value: x } });
  return (
    <>
      <button
        ref={ref}
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={clsx(control, 'cursor-pointer', invalid && 'ring-red-400', className)}
      >
        <span className={clsx('min-w-0 flex-1 truncate', !v && 'text-slate-400')}>{v ? longFmt.format(utc(v)) : placeholder}</span>
        <CalendarDays className="size-4 shrink-0 text-slate-500" />
      </button>
      <Popover anchor={ref.current} open={open} onClose={() => setOpen(false)} width={296}>
        <Calendar
          value={v}
          min={min || undefined}
          max={max || undefined}
          onPick={(d) => {
            set(d);
            setOpen(false);
          }}
        />
        <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 dark:border-white/10">
          <button type="button" className="rounded-lg px-2 py-1 text-xs font-bold text-slate-600 hover:bg-slate-100" onClick={() => (set(''), setOpen(false))}>
            Temizle
          </button>
          {(!min || localToday() >= min) && (!max || localToday() <= max) && (
            <button type="button" className="rounded-lg px-2 py-1 text-xs font-bold text-slate-600 hover:bg-slate-100" onClick={() => (set(localToday()), setOpen(false))}>
              Bugün
            </button>
          )}
        </div>
      </Popover>
    </>
  );
}

/**
 * Küçük "Geçmiş tarih" düğmesi: takvimi açar (`min`–`max` arası). Gözlemde geçmiş güne kayıt için.
 */
export function PastDateButton({ min, max, value, onPick, label = 'Geçmiş tarih' }: { min: string; max: string; value: string | null; onPick: (d: string) => void; label?: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-surface px-3 py-1.5 text-xs font-bold text-slate-600 ring-1 ring-slate-200 transition hover:bg-slate-50 hover:text-ink dark:ring-white/15 dark:hover:bg-white/5"
      >
        <CalendarDays className="size-4" /> {label}
      </button>
      <Popover anchor={ref.current} open={open} onClose={() => setOpen(false)} width={296}>
        <Calendar
          value={value}
          min={min}
          max={max}
          onPick={(d) => {
            onPick(d);
            setOpen(false);
          }}
        />
      </Popover>
    </>
  );
}

/* ---------------- Saat kadranı ---------------- */

const SIZE = 232;
const R = SIZE / 2 - 4;
const two = (n: number) => String(n).padStart(2, '0');

function Dial({ mode, value, onChange, onDone }: { mode: DialMode; value: number; onChange: (v: number) => void; onDone: () => void }) {
  const ref = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);
  const pick = (e: { clientX: number; clientY: number }, step: number) => {
    const r = ref.current!.getBoundingClientRect();
    onChange(dialPick(e.clientX - r.left - SIZE / 2, e.clientY - r.top - SIZE / 2, R, mode, step));
  };
  const sel = dialPos(value, mode, R);
  const c = SIZE / 2;
  return (
    <svg
      ref={ref}
      width={SIZE}
      height={SIZE}
      className="mx-auto block cursor-pointer touch-none select-none"
      onPointerDown={(e) => {
        dragging.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        pick(e, mode === 'minute' ? 5 : 1);
      }}
      onPointerMove={(e) => dragging.current && pick(e, 1)}
      onPointerUp={() => {
        dragging.current = false;
        onDone();
      }}
    >
      <circle cx={c} cy={c} r={R} className="fill-slate-100" />
      <line x1={c} y1={c} x2={c + sel.x} y2={c + sel.y} className="stroke-ink" strokeWidth={2} />
      <circle cx={c} cy={c} r={3} className="fill-ink" />
      <circle cx={c + sel.x} cy={c + sel.y} r={16} className="fill-ink" />
      {dialLabels(mode).map((l) => {
        const p = dialPos(l.value, mode, R);
        const on = l.value === value;
        return (
          <text
            key={`${mode}${l.value}`}
            x={c + p.x}
            y={c + p.y + (p.inner ? 4 : 4.5)}
            fontSize={p.inner ? 10.5 : 13}
            fontWeight={800}
            textAnchor="middle"
            className={on ? 'fill-surface' : p.inner ? 'fill-slate-500' : 'fill-ink'}
          >
            {l.label}
          </text>
        );
      })}
    </svg>
  );
}

interface BellLike {
  periods: { start: string }[];
}

/** Saat kutusu: yazılır ya da saat simgesiyle kadran açılır. `Input type="time"` yerine kullanılır. */
export function TimeInput({
  id,
  value,
  onChange,
  className,
  invalid,
  disabled,
  bells = true,
  placeholder = 'SS:DD',
  'aria-label': ariaLabel,
}: {
  id?: string;
  value: string | null | undefined;
  onChange: (e: ChangeLike) => void;
  className?: string;
  invalid?: boolean;
  disabled?: boolean;
  /** Kadranın üstünde okulun ders başı saatleri (zil düzeni düzenlenirken kapalı) */
  bells?: boolean;
  placeholder?: string;
  'aria-label'?: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(value ?? '');
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<DialMode>('hour');
  const [h, setH] = useState(8);
  const [m, setM] = useState(30);
  const schedules = useList<BellLike>('bell-schedules');
  const starts = bells ? bellStarts(schedules.data) : [];
  useEffect(() => setText(value ?? ''), [value]);
  const set = (x: string) => onChange({ target: { value: x } });
  const show = () => {
    const p = normalizeClock(value) ?? '08:30';
    setH(Number(p.slice(0, 2)));
    setM(Number(p.slice(3, 5)));
    setMode('hour');
    setOpen(true);
  };
  const cur = `${two(h)}:${two(m)}`;
  const part = (label: string, on: boolean, press: () => void) => (
    <button type="button" onClick={press} aria-pressed={on} className={clsx('rounded-xl px-2.5 text-3xl font-extrabold tabular-nums', on ? 'bg-ink text-surface' : 'bg-slate-100')}>
      {label}
    </button>
  );
  return (
    <>
      <div ref={wrap} className={clsx(control, invalid && 'ring-red-400', disabled && 'bg-slate-50', className)}>
        <input
          ref={input}
          id={id}
          aria-label={ariaLabel}
          disabled={disabled}
          value={text}
          placeholder={placeholder}
          inputMode="numeric"
          maxLength={5}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            if (!text.trim()) return value && set('');
            const n = normalizeClock(text);
            if (n) set(n);
            else setText(value ?? '');
          }}
          onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
          className="min-w-0 flex-1 bg-transparent tabular-nums outline-none placeholder:text-slate-400"
        />
        <button type="button" disabled={disabled} aria-label="Saat kadranını aç" onClick={() => (open ? setOpen(false) : show())} className="-mr-1 flex size-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100">
          <Clock className="size-4" />
        </button>
      </div>
      <Popover anchor={wrap.current} open={open} onClose={() => setOpen(false)} width={272}>
        <div className="mb-2 flex items-center justify-center gap-1">
          {part(two(h), mode === 'hour', () => setMode('hour'))}
          <span className="text-2xl font-extrabold">:</span>
          {part(two(m), mode === 'minute', () => setMode('minute'))}
        </div>
        {starts.length > 0 && (
          <div className="mb-2 flex flex-wrap justify-center gap-1">
            {starts.map((s) => (
              <button
                key={s}
                type="button"
                title="Ders başı"
                onClick={() => {
                  setH(Number(s.slice(0, 2)));
                  setM(Number(s.slice(3, 5)));
                }}
                className={clsx('rounded-full px-2 py-1 text-[11px] font-extrabold tabular-nums', s === cur ? 'bg-ink text-surface' : 'bg-slate-100 hover:bg-slate-200')}
              >
                {s}
              </button>
            ))}
          </div>
        )}
        <Dial mode={mode} value={mode === 'hour' ? h : m} onChange={mode === 'hour' ? setH : setM} onDone={() => mode === 'hour' && setMode('minute')} />
        <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 dark:border-white/10">
          <button
            type="button"
            className="rounded-lg px-2 py-1 text-xs font-bold text-slate-600 hover:bg-slate-100"
            onClick={() => {
              setOpen(false);
              setTimeout(() => input.current?.focus(), 0);
            }}
          >
            Klavyeyle yaz
          </button>
          <div className="flex gap-1">
            {value && (
              <button type="button" aria-label="Saati temizle" className="flex size-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100" onClick={() => (set(''), setOpen(false))}>
                <X className="size-3.5" />
              </button>
            )}
            <button type="button" className="rounded-full bg-ink px-3.5 py-1.5 text-xs font-extrabold text-surface" onClick={() => (set(cur), setOpen(false))}>
              Tamam
            </button>
          </div>
        </div>
      </Popover>
    </>
  );
}

/**
 * Tarih ve saat birlikte (`Input type="datetime-local"` yerine): solda takvim, sağda saat kadranı. Değer
 * "2026-10-29T09:00" (tarayıcının yerel saati) ya da boş. Saat seçilmeden gün seçilirse `defaultTime` kullanılır.
 */
export function DateTimeInput({
  id,
  value,
  onChange,
  min,
  max,
  className,
  invalid,
  disabled,
  defaultTime = '09:00',
  'aria-label': ariaLabel,
}: {
  id?: string;
  value: string | null | undefined;
  onChange: (e: ChangeLike) => void;
  min?: string;
  max?: string;
  className?: string;
  invalid?: boolean;
  disabled?: boolean;
  defaultTime?: string;
  'aria-label'?: string;
}) {
  const v = value ?? '';
  const date = /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '';
  const time = /T(\d{2}:\d{2})/.exec(v)?.[1] ?? '';
  const emit = (d: string, t: string) => onChange({ target: { value: d ? `${d}T${t || defaultTime}` : '' } });
  return (
    <div className={clsx('flex gap-2', className)}>
      <DateInput id={id} aria-label={ariaLabel ? `${ariaLabel} (gün)` : undefined} value={date} min={min?.slice(0, 10)} max={max?.slice(0, 10)} invalid={invalid} disabled={disabled} className="min-w-0 flex-[3]" onChange={(e) => emit(e.target.value, time)} />
      <TimeInput
        aria-label={ariaLabel ? `${ariaLabel} (saat)` : 'Saat'}
        value={time}
        invalid={invalid}
        disabled={disabled}
        className="min-w-0 flex-[2]"
        onChange={(e) => emit(date || localToday(), e.target.value)}
      />
    </div>
  );
}
