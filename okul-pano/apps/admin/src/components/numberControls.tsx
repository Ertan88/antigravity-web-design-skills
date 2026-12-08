import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';

/*
 * Ortak sayı kutusu ve kaydırma çubuğu (tarayıcının kendi bileşenleri koyu temaya uymadığı ve küçük olduğu için).
 * Tasarım: iki yanında büyük − ve ＋ düğmesi olan kutu, ortada yazılabilen sayı ve birimi; kaydırma çubuğunda değer
 * tutamacın üstünde, altında işaretler. İki temada da yüzey ve çerçeve renkleri ortak sınıflardan gelir.
 */

type StepperValue = number | '';

/**
 * Sayı kutusu. Düğmeye basılı tutunca değer hızlanarak değişir; ortadaki sayı klavyeyle yazılabilir. `value` boş ('')
 * olabilir: `placeholder` gösterilir (ör. "Otomatik"), − ve ＋ ondan başlar. `onCommit` yazma bitince ya da düğme
 * bırakılınca çağrılır (anında kaydeden ayarlar için).
 */
export function Stepper({
  id,
  value,
  onChange,
  onCommit,
  min = 0,
  max = 9999,
  step = 1,
  unit,
  placeholder,
  disabled,
  className,
  'aria-label': ariaLabel,
}: {
  id?: string;
  value: StepperValue;
  onChange: (v: StepperValue) => void;
  onCommit?: (v: StepperValue) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}) {
  const [text, setText] = useState(value === '' ? '' : String(value));
  const current = useRef<StepperValue>(value);
  useEffect(() => {
    current.current = value;
    setText(value === '' ? '' : String(value));
  }, [value]);
  const timer = useRef<number | null>(null);
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const start = () => {
    const c = current.current;
    if (c !== '') return c;
    const p = Number(placeholder);
    return Number.isFinite(p) && placeholder ? p : min;
  };
  const bump = (d: number) => {
    const c = current.current;
    const n = c === '' ? clamp(start()) : clamp(c + d * step);
    current.current = n;
    onChange(n);
  };
  const stop = (commit: boolean) => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
      if (commit) onCommit?.(current.current);
    }
  };
  // Basılı tutunca: önce 400 ms bekler, sonra hızlanarak tekrarlar
  const hold = (d: number) => {
    bump(d);
    let n = 0;
    const tick = () => {
      bump(d);
      // Sınıra gelince durur (düğme kapanınca bırakma olayı gelmez)
      const c = current.current;
      if (c !== '' && (c <= min || c >= max)) return stop(true);
      n += 1;
      timer.current = window.setTimeout(tick, n > 10 ? 40 : 90);
    };
    timer.current = window.setTimeout(tick, 400);
  };
  // Yalnızca kaldırılırken: bekleyen tekrar durdurulur (stop yalnızca ref kullanır)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => stop(false), []);
  const btn = (d: number, label: string, sign: string) => {
    const atEdge = value !== '' && (d < 0 ? value <= min : value >= max);
    return (
      <button
        type="button"
        tabIndex={-1}
        aria-label={label}
        disabled={disabled || atEdge}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          hold(d);
        }}
        onPointerUp={() => stop(true)}
        onPointerLeave={() => stop(true)}
        onPointerCancel={() => stop(true)}
        className="grid w-10 shrink-0 place-items-center bg-slate-100 text-xl leading-none font-semibold text-ink transition-colors select-none hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white/10 dark:hover:bg-white/15"
      >
        {sign}
      </button>
    );
  };
  const commitText = () => {
    if (text.trim() === '') {
      if (placeholder !== undefined) {
        onChange('');
        onCommit?.('');
      } else setText(String(value === '' ? min : value));
      return;
    }
    const n = clamp(Math.round(Number(text) / step) * step);
    if (!Number.isFinite(n)) return setText(value === '' ? '' : String(value));
    setText(String(n));
    onChange(n);
    onCommit?.(n);
  };
  return (
    <div
      className={clsx(
        'inline-flex h-10 items-stretch overflow-hidden rounded-xl bg-surface ring-1 ring-slate-200 focus-within:ring-2 focus-within:ring-ink dark:ring-white/15',
        disabled && 'opacity-60',
        className,
      )}
    >
      {btn(-1, 'Azalt', '−')}
      <label className="flex min-w-[74px] flex-1 cursor-text items-center justify-center gap-1 px-2.5">
        <input
          id={id}
          type="text"
          inputMode="numeric"
          aria-label={ariaLabel}
          value={text}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => setText(e.target.value.replace(/[^\d]/g, '').slice(0, 5))}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              bump(e.key === 'ArrowUp' ? 1 : -1);
            }
          }}
          onKeyUp={(e) => (e.key === 'ArrowUp' || e.key === 'ArrowDown') && onCommit?.(current.current)}
          className="w-full min-w-0 bg-transparent text-center text-sm font-extrabold text-ink tabular-nums outline-none placeholder:font-semibold placeholder:text-slate-400"
          style={{ maxWidth: `${Math.max(3, (text || placeholder || '').length + 1)}ch` }}
        />
        {unit && <small className="text-xs font-semibold text-slate-500">{unit}</small>}
      </label>
      {btn(1, 'Artır', '＋')}
    </div>
  );
}

/**
 * Kaydırma çubuğu: değer tutamacın üstündeki baloncukta, altında işaretler. Klavyeyle (oklar, Home, End) çalışır;
 * `onCommit` sürükleme ya da tuş bırakılınca çağrılır.
 */
export function Slider({
  value,
  onChange,
  onCommit,
  min = 0,
  max = 100,
  step = 1,
  format = (v) => String(v),
  ticks = [],
  disabled,
  'aria-label': ariaLabel,
}: {
  value: number;
  onChange: (v: number) => void;
  onCommit?: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  format?: (v: number) => string;
  ticks?: number[];
  disabled?: boolean;
  'aria-label'?: string;
}) {
  const p = (v: number) => (max === min ? 0 : (v - min) / (max - min));
  // Tutamaç 24 px: merkezi 12 px ile (genişlik − 12 px) arasında gezer
  const at = (v: number) => `calc(12px + (100% - 24px) * ${p(v)})`;
  return (
    <div className={clsx('pt-7', disabled && 'opacity-60')}>
      <div className="relative h-[34px]">
        <div className="absolute inset-x-0 top-[14px] h-1.5 rounded-full bg-slate-200 dark:bg-white/12" />
        <div className="absolute top-[14px] left-0 h-1.5 rounded-full bg-[#0e5e66] dark:bg-[#5cc2c9]" style={{ width: at(value) }} />
        <div
          className="pointer-events-none absolute -top-6 -translate-x-1/2 rounded-md bg-ink px-1.5 py-px text-xs font-extrabold whitespace-nowrap text-surface tabular-nums"
          style={{ left: at(value) }}
        >
          {format(value)}
        </div>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-valuetext={format(value)}
          onChange={(e) => onChange(Number(e.target.value))}
          onPointerUp={(e) => onCommit?.(Number((e.target as HTMLInputElement).value))}
          onKeyUp={(e) => onCommit?.(Number((e.target as HTMLInputElement).value))}
          className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        />
        <div
          className="pointer-events-none absolute top-[5px] size-6 -translate-x-1/2 rounded-full border-[3px] border-[#0e5e66] bg-surface shadow-[0_1px_4px_rgba(0,0,0,0.25)] peer-focus-visible:ring-2 peer-focus-visible:ring-ink peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface dark:border-[#5cc2c9]"
          style={{ left: at(value) }}
        />
      </div>
      {ticks.length > 0 && (
        <div className="relative mt-0.5 h-4 text-[11.5px] text-slate-500 tabular-nums">
          {ticks.map((t, i) => (
            <span
              key={t}
              className={clsx('absolute', i === 0 ? 'left-0' : i === ticks.length - 1 ? 'right-0' : '-translate-x-1/2')}
              style={i === 0 || i === ticks.length - 1 ? undefined : { left: at(t) }}
            >
              {format(t)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
