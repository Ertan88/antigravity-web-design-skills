import { MONTH_NAMES } from '@okulpano/shared';
import { type InternCell, type InternDay, type InternHalf } from '@okulpano/shared';
import { type SheetStudent } from './types.ts';

export const WD_SHORT = ["", "Pt", "Sa", "Ça", "Pe", "Cu", "Ct", "Pa"];
export const MONTHS = MONTH_NAMES;
export const monthTitle = (m: string) =>
  `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const dayTitle = (iso: string) =>
  `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
export const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

/*
 * Koyu temada panelin renk ölçeği dönüştürülür (açık tonlar saydamlaşır); hücreler bu yüzden koyu temada sabit, yüksek
 * kontrastlı renklerle çizilir: koyu zemin, açık harf.
 */
export const CELL_CLASS: Record<InternCell, string> = {
  O: "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-night-green-raised dark:text-emerald-800 dark:border-night-green-line",
  X: "bg-white text-slate-700 border-slate-400 dark:bg-night-stone dark:text-brand-800 dark:border-night-stone-line",
  D: "bg-red-500 text-white border-red-500 dark:bg-alarm dark:text-white dark:border-alarm",
  İ: "bg-teal-200 text-teal-900 border-teal-300 dark:bg-night-teal-raised dark:text-teal-800 dark:border-night-teal-line",
  R: "bg-violet-200 text-violet-900 border-violet-300 dark:bg-night-violet-raised dark:text-tile-lilac-ink dark:border-night-violet-line",
  H: "bg-orange-200 text-orange-900 border-orange-300 dark:bg-night-orange-raised dark:text-tile-peach-ink dark:border-night-orange-line",
  TA: "bg-sky-200 text-sky-900 border-sky-200 dark:bg-night-sky-raised dark:text-tile-sky-ink dark:border-night-sky-raised",
  T: "bg-sky-200 text-sky-900 border-sky-700 border-2 dark:bg-night-sky-raised dark:text-tile-sky-ink dark:border-night-sky-line",
  K: "bg-amber-200 text-amber-900 border-amber-300 dark:bg-night-amber-raised dark:text-tile-sun-ink dark:border-night-amber-line",
  "?": "bg-white text-slate-400 border-dashed border-slate-300 dark:bg-transparent dark:text-night-stone-soft-ink dark:border-brand-300",
  W: "border-transparent bg-[repeating-linear-gradient(135deg,var(--color-slate-100)_0_4px,var(--color-slate-200)_4px_8px)]",
  "": "bg-white border-slate-200 dark:bg-transparent dark:border-slate-300",
};


/* ---------- İşletmede devam çizelgesi ---------- */

export interface Picked {
  student: SheetStudent;
  day: InternDay;
  half: InternHalf;
  cell: InternCell;
  rect: DOMRect;
}

/** "-": işareti kaldırır (kontrol edilmedi) */
export type MarkCode = "-" | "X" | "D" | "İ" | "R" | "H" | "T" | "K";
export interface MarkBody {
  date: string;
  until?: string;
  items: { studentId: string; half: InternHalf; code: MarkCode }[];
}
/** Geri al: kaydedilen işaretlerin önceki kodları */
export interface UndoState {
  label: string;
  body: MarkBody;
}

export const prevCode = (c: InternCell): MarkCode =>
  c === "?" || c === "" || c === "O" || c === "TA" || c === "W" ? "-" : c;
