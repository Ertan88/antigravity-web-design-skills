import { PastDateButton } from '../../components/pickers.tsx';
import { SCHOOL_LEVELS, type ConductGroup, type SchoolLevel } from '@okulpano/shared';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { MonthPicker } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { useSchoolPath } from '../../lib/data.ts';

export interface Criterion {
  id: string;
  level: SchoolLevel;
  group: ConductGroup;
  label: string;
  points: number;
  noteRequired: boolean;
  isActive: boolean;
  sortOrder: number;
}
export interface ConductClass {
  id: string;
  name: string;
  level: SchoolLevel;
  levelSet: boolean;
  /** Düzey sınıf adından anlaşılıyor (9-A → Lise) */
  nameLevel?: boolean;
  students: number;
}
export interface ClassScreen {
  month: string;
  class: { id: string; name: string; level: SchoolLevel };
  criteria: Criterion[];
  /** status: idarenin belirlediği durum (absent: sürekli devamsız); hidden: kişinin kendi listesinden çıkardığı */
  students: { id: string; schoolNo: string; fullName: string; status?: StudentStatus; hidden?: boolean; plus: number; minus: number; net: number }[];
}
export type StudentStatus = 'active' | 'absent' | 'left';
/** Soluk ve seçilemez: idarenin pasif yaptığı ya da kişinin kendi listesinden çıkardığı öğrenci */
export const isPassive = (st: { status?: StudentStatus; hidden?: boolean }) => Boolean(st.hidden || (st.status && st.status !== 'active'));

export interface StudentCardData {
  month: string;
  student: { id: string; schoolNo: string; fullName: string; className: string | null; status?: StudentStatus; hidden?: boolean };
  /** Durumu (sürekli devamsız / ayrıldı) yalnızca öğrenci listesini yöneten idare değiştirir */
  canSetStatus?: boolean;
  totals: { net: number; plus: number; minus: number; plusPoints: number; minusPoints: number; teachers: number };
  byCriterion: { label: string; group: ConductGroup; points: number; count: number }[];
  entries: { id: string; group: ConductGroup; label: string; points: number; note: string | null; userName: string | null; createdAt: string | null; mine: boolean }[];
  canSeeAuthors: boolean;
}
export interface Candidates {
  month: string;
  candidates: {
    studentId: string;
    plus: number;
    minus: number;
    teachers: number;
    balanced: number;
    topLabel: string | null;
    awardedIn: string[];
    student: { id: string; schoolNo: string; fullName: string; className: string | null };
  }[];
  awards: { id: string; month: string; studentId: string; fullName: string; className: string | null }[];
}

export const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
export const monthLabel = (m: string) => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric' }).format(new Date(y, mo - 1, 15));
};
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
export const LEVEL_OPTIONS = (Object.keys(SCHOOL_LEVELS) as SchoolLevel[]).map((l) => ({ value: l, label: SCHOOL_LEVELS[l] }));

export function NetPill({ n }: { n: number }) {
  return (
    <span
      className={clsx(
        'inline-flex min-w-10 justify-center rounded-full px-2 py-0.5 text-xs font-extrabold tabular-nums',
        n > 0 ? 'bg-tile-mint text-tile-mint-ink' : n < 0 ? 'bg-tile-rose text-tile-rose-ink' : 'bg-slate-100 text-slate-500',
      )}
    >
      {signed(n)}
    </span>
  );
}

export function MonthInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <MonthPicker value={value} max={thisMonth()} onChange={onChange} />;
}

export function initials(name: string) {
  const p = name.trim().split(/\s+/);
  return ((p[0]?.[0] ?? '') + (p.length > 1 ? (p[p.length - 1]?.[0] ?? '') : '')).toLocaleUpperCase('tr-TR');
}
// Beyaz baş harfler okunsun diye 600 tonları (açık ve koyu temada)
export const AVATAR = ['#4f46e5', '#0284c7', '#0d9488', '#d97706', '#db2777', '#7c3aed', '#16a34a'];
export function Avatar({ name, size = 'size-10' }: { name: string; size?: string }) {
  const n = [...name].reduce((a, c) => a + c.charCodeAt(0), 0);
  return (
    <span className={clsx('flex shrink-0 items-center justify-center rounded-full text-sm font-extrabold text-white', size)} style={{ background: AVATAR[n % AVATAR.length] }}>
      {initials(name)}
    </span>
  );
}

/* ---------- Gözlem günü: kayıt bugüne yazılır; geçmiş gün yalnızca "Geçmiş tarih" ile seçilir ---------- */

export const longFmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', weekday: 'long', timeZone: 'UTC' });
export const dateFmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
export const utc = (iso: string) => new Date(`${iso}T12:00:00Z`);
/** "25 Kasım'a", "3 Eylül'e" (yönelme eki ayın son ünlüsüne göre) */
export const toDate = (iso: string) => {
  const t = dateFmt.format(utc(iso));
  const v = [...t].reverse().find((c) => 'aeıioöuü'.includes(c));
  return `${t}'${v && 'eiöü'.includes(v) ? 'e' : 'a'}`;
};

/**
 * Bugün (varsayılan): üstte tarih ve sağda "Geçmiş tarih" düğmesi (bu dönemle sınırlı, ileri günler kapalı). Geçmiş gün
 * seçiliyken belirgin bant ve "Bugüne dön". `value` null ise bugün.
 */
export function DayStrip({ value, onChange }: { value: string | null; onChange: (d: string | null) => void }) {
  const path = useSchoolPath('conduct');
  const { schoolId } = useAuth();
  const range = useQuery({ queryKey: [schoolId, 'conduct', 'entry-range'], queryFn: () => api<{ today: string; from: string }>(`${path}/entry-range`), staleTime: 3600_000 });
  if (!range.data) return null;
  const today = range.data.today;
  const past = value && value !== today ? value : null;
  if (past)
    return (
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-sm font-extrabold text-amber-800 dark:bg-night-orange dark:text-night-orange-ink">
        <span>Geçmiş tarih: {longFmt.format(utc(past))}</span>
        <button type="button" className="underline underline-offset-2" onClick={() => onChange(null)}>
          Bugüne dön
        </button>
      </div>
    );
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs font-semibold text-slate-500">Bugün · {longFmt.format(utc(today))}</span>
      <PastDateButton min={range.data.from} max={today} value={null} onPick={(d) => onChange(d === today ? null : d)} />
    </div>
  );
}

/** Geçmiş gün seçiliyken kriterlerin altında: kaydın hangi güne yazılacağı */
export function PastNote({ day }: { day: string | null }) {
  if (!day) return null;
  return <p className="mt-3 text-xs font-semibold text-slate-500">Kayıt {toDate(day)} yazılır.</p>;
}
