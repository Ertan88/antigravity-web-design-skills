/**
 * Panelin tek onay penceresi. Her yerden `await confirm({...})` ile açılır; `<ConfirmHost />` uygulamada bir kez
 * çizilir. Tarayıcının onay kutusu ve sil düğmesinin yanında açılan küçük kutu bunun yerine kullanılmaz.
 *
 * - Ton: nötr (bilgi), uyarı (amber), tehlike (kırmızı). Simge ve renk tondan gelir.
 * - Seviyeler (KURALLAR 3.5): küçük işler "Geri al" bildirimiyle; tek kayıt silme onay penceresiyle; toplu ya da geri
 *   dönüşü olmayan işler `hold` ile (1,5 sn basılı tut); en ağır işler (hesap / okul silme, tümünü silme, sahiplik devri)
 *   `hold` ve `typed` ile (önce sayı ya da adı yazmak, sonra basılı tutmak).
 * - `hold`: kritik işlemlerde onay düğmesine 1,5 sn basılı tutmak gerekir (yanlış tıklamaya karşı).
 * - Esc, dışarı tıklama ve Vazgeç "hayır" sayılır; ilk odak Vazgeç'tedir, Enter yanlışlıkla bir şey silmez.
 */
import clsx from 'clsx';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, CircleAlert, Power, Trash2, X, type AppIcon } from './icons.tsx';

export type ConfirmTone = 'neutral' | 'warning' | 'danger';

export type ConfirmOptions = {
  title: string;
  /** Başlığın altındaki soluk satır (ör. okul adı) */
  subtitle?: string;
  message?: ReactNode;
  /** "Ne olur?" listesi: ok=true yeşil tik (korunan), diğerleri kırmızı çarpı */
  effects?: { text: string; ok?: boolean }[];
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
  icon?: AppIcon;
  /** Yalnızca bilgi verir: Vazgeç yoktur, tek düğme ("Tamam") pencereyi kapatır */
  info?: boolean;
  /** Kritik işlem: düğmeye basılı tutarak onay */
  hold?: boolean;
  /** Basılı tutma düğmesinin yazısı (varsayılan "Onaylamak için basılı tutun") */
  holdLabel?: string;
  /** En ağır işler: bu değer (ör. silinecek öğretmen sayısı ya da okul adı) yazılmadan onay düğmesi açılmaz */
  typed?: { value: string; label: string };
};

/** Seçenekli soru (ör. duyurudan çıkarken: taslak olarak kaydet / sil / devam et) */
export type Choice<V extends string = string> = { value: V; label: string; kind: 'primary' | 'secondary' | 'delete' };

type Pending = ConfirmOptions & { choices?: Choice[]; resolve: (v: boolean | string | null) => void };

let current: Pending | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function confirm(options: ConfirmOptions): Promise<boolean> {
  current?.resolve(current.choices ? null : false);
  return new Promise((resolve) => {
    current = { ...options, resolve: (v) => resolve(v === true) };
    emit();
  });
}

/**
 * Birden çok seçenekli soru: seçilen değer döner; Esc, dışarı tıklama ve vazgeç düğmesi (cancelLabel) null döner.
 * Seçenekler sağdan sola önem sırasıyla dizilir (en sağda "primary"); sil seçeneği yumuşak kırmızıdır.
 */
export function choose<V extends string>(options: Omit<ConfirmOptions, 'confirmLabel' | 'hold' | 'holdLabel'> & { choices: Choice<V>[] }): Promise<V | null> {
  current?.resolve(current.choices ? null : false);
  return new Promise((resolve) => {
    current = { ...options, resolve: (v) => resolve(typeof v === 'string' ? (v as V) : null) };
    emit();
  });
}

function settle(ok: boolean | string) {
  const p = current;
  current = null;
  emit();
  p?.resolve(p.choices && ok === false ? null : ok);
}

const CHOICE_TONE: Record<Choice['kind'], string> = {
  primary: 'bg-brand-600 text-white hover:bg-brand-500',
  secondary: 'bg-surface text-ink ring-1 ring-slate-200 hover:bg-slate-100',
  // ui.tsx DELETE_TONE ile aynı (ui.tsx bu dosyayı içe aktarır; döngü olmasın diye burada yazılı)
  delete: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100 hover:text-rose-800',
};

const TONE: Record<ConfirmTone, { tile: string; button: string; icon: AppIcon }> = {
  neutral: { tile: 'bg-slate-100 text-ink', button: 'bg-brand-600 text-white hover:bg-brand-500', icon: CircleAlert },
  warning: {
    tile: 'bg-amber-100 text-amber-700 dark:bg-night-amber dark:text-night-amber-ink',
    button: 'bg-amber-600 text-white hover:bg-amber-500 dark:bg-night-amber-solid dark:text-night-amber-on',
    icon: AlertTriangle,
  },
  danger: {
    tile: 'bg-rose-100 text-rose-600 dark:bg-tile-rose dark:text-night-rose-solid',
    button: 'bg-rose-600 text-white hover:bg-rose-500 dark:bg-night-rose-solid dark:text-night-rose-on dark:hover:bg-rose-700',
    icon: Trash2,
  },
};

const HOLD_MS = 1500;

/** Yazılan değer doğru mu (büyük-küçük harf ve baştaki/sondaki boşluk önemsiz; Türkçe harflerle) */
export const typedOk = (typed: string, value: string) => typed.trim().toLocaleUpperCase('tr-TR') === value.trim().toLocaleUpperCase('tr-TR');

/** Basılı tutunca dolan onay düğmesi; bırakınca boşalır. Fare, dokunma, Boşluk ve Enter ile çalışır. */
export function HoldButton({ label, onDone, tone, disabled }: { label: string; onDone: () => void; tone: ConfirmTone; disabled?: boolean }) {
  const [p, setP] = useState(0);
  const start = useRef<number | null>(null);
  const raf = useRef(0);
  const done = useRef(false);

  const tick = () => {
    if (start.current == null) return;
    const v = Math.min(1, (performance.now() - start.current) / HOLD_MS);
    setP(v);
    if (v >= 1) {
      done.current = true;
      start.current = null;
      onDone();
      // İşlem başarısız olup pencere açık kalırsa düğme yeniden kullanılabilsin
      setTimeout(() => {
        done.current = false;
        setP(0);
      }, 1200);
      return;
    }
    raf.current = requestAnimationFrame(tick);
  };
  const begin = () => {
    if (disabled || start.current != null || done.current) return;
    start.current = performance.now();
    raf.current = requestAnimationFrame(tick);
  };
  const end = () => {
    if (done.current) return;
    start.current = null;
    cancelAnimationFrame(raf.current);
    setP(0);
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const fill = tone === 'danger' ? 'bg-rose-600 dark:bg-night-rose-solid' : tone === 'warning' ? 'bg-amber-600' : 'bg-brand-600';
  const soft = tone === 'danger' ? 'bg-rose-100 text-rose-700 dark:bg-tile-rose dark:text-night-rose-solid' : tone === 'warning' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-ink';
  const onFill = tone === 'danger' ? 'text-white dark:text-night-rose-on' : 'text-white';
  const pct = `${Math.round(p * 100)}%`;
  return (
    <button
      type="button"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        begin();
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          begin();
        }
      }}
      onKeyUp={(e) => (e.key === ' ' || e.key === 'Enter') && end()}
      onBlur={end}
      onContextMenu={(e) => e.preventDefault()}
      aria-label={label}
      aria-disabled={disabled || undefined}
      className={clsx('relative h-10 touch-none overflow-hidden rounded-full px-5 text-sm font-bold select-none', soft, disabled && 'cursor-not-allowed opacity-50')}
    >
      <span className={clsx('absolute inset-y-0 left-0', fill, p === 0 && 'transition-[width] duration-200')} style={{ width: pct }} />
      <span className="relative">{label}</span>
      <span
        aria-hidden
        className={clsx('absolute inset-0 flex items-center justify-center px-5', onFill)}
        style={{ clipPath: `inset(0 calc(100% - ${pct}) 0 0)` }}
      >
        {label}
      </span>
    </button>
  );
}

export function ConfirmHost() {
  const pending = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [typed, setTyped] = useState('');

  useEffect(() => {
    if (!pending) return;
    setTyped('');
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && settle(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [pending]);

  if (!pending) return null;
  const tone = pending.tone ?? 'danger';
  const t = TONE[tone];
  const Icon = pending.icon ?? t.icon;
  const label = pending.confirmLabel ?? (pending.info ? 'Tamam' : tone === 'danger' ? 'Sil' : 'Onayla');

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-6">
      <div className="animate-fade absolute inset-0 bg-black/40 backdrop-blur-[2px] dark:bg-black/65" onClick={() => settle(false)} />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={pending.title}
        className={clsx('animate-toast relative w-full overflow-hidden rounded-t-3xl bg-elevated shadow-2xl sm:rounded-3xl dark:ring-1 dark:ring-white/12', pending.choices ? 'sm:max-w-[38rem]' : 'sm:max-w-[30rem]')}
      >
        <div className="flex gap-4 px-6 pt-6 pb-5">
          <div className={clsx('grid size-11 shrink-0 place-items-center rounded-2xl', t.tile)}>
            <Icon className="size-[22px]" />
          </div>
          <div className="min-w-0 flex-1 pt-0.5">
            <h2 className="text-lg leading-snug font-extrabold tracking-tight text-ink">{pending.title}</h2>
            {pending.subtitle && <div className="mt-0.5 text-sm text-slate-500">{pending.subtitle}</div>}
            {pending.message && <div className="mt-1.5 text-sm leading-relaxed text-slate-500">{pending.message}</div>}
            {pending.effects && pending.effects.length > 0 && (
              <ul className="mt-4 space-y-2.5 border-t border-slate-100 pt-4">
                {pending.effects.map((e) => (
                  <li key={e.text} className="flex items-start gap-2.5 text-sm leading-snug text-ink">
                    <span
                      className={clsx(
                        'mt-px grid size-5 shrink-0 place-items-center rounded-full',
                        e.ok ? 'bg-emerald-100 text-emerald-600 dark:bg-tile-mint dark:text-night-green-ink' : 'bg-rose-100 text-rose-600 dark:bg-tile-rose dark:text-night-rose-solid',
                      )}
                    >
                      {e.ok ? <Check className="size-3" strokeWidth={3} /> : <X className="size-3" strokeWidth={3} />}
                    </span>
                    {e.text}
                  </li>
                ))}
              </ul>
            )}
            {pending.typed && (
              <label className="mt-4 grid gap-1.5 text-sm font-medium text-ink">
                {pending.typed.label}
                <input
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={pending.typed.value}
                  className="block w-full rounded-xl border-0 bg-surface px-3.5 py-2 text-sm text-ink ring-1 ring-slate-200 placeholder:text-slate-300 focus:ring-2 focus:ring-ink focus:outline-none dark:ring-white/15"
                />
              </label>
            )}
          </div>
        </div>
        <div className="flex flex-col-reverse gap-2 border-t border-slate-100 bg-slate-50/60 px-6 py-4 sm:flex-row sm:items-center sm:justify-end">
          {!pending.info && (
            <button
              ref={cancelRef}
              type="button"
              onClick={() => settle(false)}
              className="h-10 rounded-full bg-surface px-5 text-sm font-bold whitespace-nowrap text-ink ring-1 ring-slate-200 hover:bg-slate-100"
            >
              {pending.cancelLabel ?? 'Vazgeç'}
            </button>
          )}
          {pending.choices ? (
            pending.choices.map((c) => (
              <button
                key={c.value}
                type="button"
                onClick={() => settle(c.value)}
                className={clsx('inline-flex h-10 items-center justify-center gap-2 rounded-full px-5 text-sm font-bold whitespace-nowrap', CHOICE_TONE[c.kind])}
              >
                {c.kind === 'delete' && <Trash2 className="size-4" />}
                {c.label}
              </button>
            ))
          ) : pending.hold ? (
            <HoldButton label={pending.holdLabel ?? 'Onaylamak için basılı tutun'} tone={tone} disabled={Boolean(pending.typed) && !typedOk(typed, pending.typed!.value)} onDone={() => settle(true)} />
          ) : (
            <button
              ref={pending.info ? cancelRef : undefined}
              type="button"
              disabled={Boolean(pending.typed) && !typedOk(typed, pending.typed!.value)}
              onClick={() => settle(true)}
              className={clsx('inline-flex h-10 items-center justify-center gap-2 rounded-full px-5 text-sm font-bold disabled:opacity-50', pending.info ? TONE.neutral.button : t.button)}
            >
              {tone === 'danger' && !pending.icon && <Trash2 className="size-4" />}
              {label}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Aboneliği kapatma onayı (web ve mobilde aynı metin): kritik işlem, basılı tutarak onaylanır */
export function closeSubscription(schoolName: string): ConfirmOptions {
  return {
    title: 'Aboneliği kapat',
    subtitle: schoolName,
    effects: [
      { text: 'Panolar yayını durdurur' },
      { text: 'Okul kullanıcıları giriş yapamaz' },
      { text: 'Okula haber verilir, veriler 30 gün sonra kalıcı olarak silinir' },
      { text: 'Bu sürede yeniden başlatılırsa hiçbir şey silinmez', ok: true },
    ],
    tone: 'danger',
    icon: Power,
    hold: true,
    holdLabel: 'Kapatmak için basılı tutun',
  };
}
