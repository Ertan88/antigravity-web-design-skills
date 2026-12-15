/**
 * Gözlem (öğrenci davranış takibi): öğretmenler öğrencilere kriterlere göre artı / eksi verir; ay sonunda
 * "ayın öğrencisi" önerileri, dönem sonunda öğretmene performans notu için gösterge çıkar.
 * Kriterler okul düzeyine göre ayrı şablondur ve her okul kendi listesini düzenler; buradakiler yalnızca
 * yeni bir okulun başlangıç şablonudur.
 */

export const SCHOOL_LEVELS = { primary: 'İlkokul', middle: 'Ortaokul', high: 'Lise' } as const;
export type SchoolLevel = keyof typeof SCHOOL_LEVELS;
export const SCHOOL_LEVEL_KEYS = Object.keys(SCHOOL_LEVELS) as SchoolLevel[];

export const CONDUCT_GROUPS = { academic: 'Akademik', behavior: 'Davranış', social: 'Sosyal' } as const;
export type ConductGroup = keyof typeof CONDUCT_GROUPS;
export const CONDUCT_GROUP_KEYS = Object.keys(CONDUCT_GROUPS) as ConductGroup[];

/**
 * Sınıf adından düzey: 1-4 ilkokul, 5-8 ortaokul, 9-12 ve hazırlık lise. Anlaşılamayan adlar (ör. "Anasınıfı")
 * için null döner; panelde sınıfın düzeyi elle seçilebilir.
 */
export function levelFromClassName(name: string): SchoolLevel | null {
  const n = name.trim().toLocaleLowerCase('tr-TR');
  // Program öneki olabilir: "AMP 9-A", "ATP 12-A" (e-Okul'da aynı şubeyi iki program kullanınca)
  const grade = Number(/^(?:[a-zçğıöşü]{2,4}\s+)?(\d{1,2})/.exec(n)?.[1] ?? NaN);
  if (grade >= 1 && grade <= 4) return 'primary';
  if (grade >= 5 && grade <= 8) return 'middle';
  if (grade >= 9 && grade <= 12) return 'high';
  if (/^(haz|hz)/.test(n)) return 'high';
  if (/^ana/.test(n)) return 'primary';
  return null;
}

/** Sınıfın gözlemde kullanılan düzeyi: elle seçilen, yoksa addan anlaşılan, o da yoksa okulun en yaygın düzeyi */
export function classLevel(cls: { name: string; level?: SchoolLevel | null }, fallback: SchoolLevel): SchoolLevel {
  return cls.level ?? levelFromClassName(cls.name) ?? fallback;
}

export interface ConductTemplateItem {
  group: ConductGroup;
  label: string;
  points: number;
  noteRequired: boolean;
}

const plus = (group: ConductGroup, label: string, points = 1): ConductTemplateItem => ({ group, label, points, noteRequired: false });
const minus = (group: ConductGroup, label: string, points = -1): ConductTemplateItem => ({ group, label, points, noteRequired: false });
/** Listede olmayan durumlar için: ne olduğu notla yazılır */
export const CONDUCT_OTHER_LABEL = 'Diğer';
const other = (group: ConductGroup): ConductTemplateItem[] => [
  { group, label: CONDUCT_OTHER_LABEL, points: 1, noteRequired: true },
  { group, label: CONDUCT_OTHER_LABEL, points: -1, noteRequired: true },
];

/** Başlangıç şablonları (okul "Hazır şablonu yükle" ile ekler, sonra istediği gibi değiştirir) */
export const CONDUCT_TEMPLATES: Record<SchoolLevel, ConductTemplateItem[]> = {
  primary: [
    plus('academic', 'Ödevini yaptı'),
    plus('academic', 'Derse katıldı'),
    plus('academic', 'Kitap okudu / ek çalışma', 2),
    minus('academic', 'Ödevini getirmedi'),
    minus('academic', 'Ders araç-gereci yok'),
    ...other('academic'),
    plus('behavior', 'Arkadaşına yardım etti', 2),
    plus('behavior', 'Kurallara uydu'),
    plus('behavior', 'Temiz ve düzenli'),
    minus('behavior', 'Arkadaşını rahatsız etti'),
    minus('behavior', 'Söz almadan konuştu'),
    ...other('behavior'),
    plus('social', 'Etkinliğe katıldı', 2),
  ],
  middle: [
    plus('academic', 'Derse etkin katılım', 2),
    plus('academic', 'Ödev tam'),
    plus('academic', 'Derse hazırlıklı'),
    plus('academic', 'Proje / ek çalışma', 2),
    minus('academic', 'Ödev yapılmadı'),
    minus('academic', 'Materyal yok'),
    ...other('academic'),
    plus('behavior', 'Arkadaşına yardım', 2),
    plus('behavior', 'Saygılı tutum'),
    plus('behavior', 'Sınıf düzenine katkı'),
    minus('behavior', 'Dersi bölme'),
    minus('behavior', 'Kurala uymama', -2),
    ...other('behavior'),
    plus('social', 'Kulüp / etkinlik katkısı', 2),
    plus('social', 'Gönüllü görev'),
  ],
  high: [
    plus('academic', 'Derse katılım', 2),
    plus('academic', 'Ödev tam'),
    plus('academic', 'Hazırlıklı'),
    plus('academic', 'Proje / araştırma', 2),
    minus('academic', 'Ödev yok'),
    minus('academic', 'Materyal yok'),
    ...other('academic'),
    plus('behavior', 'Arkadaşına yardım', 2),
    plus('behavior', 'Saygılı'),
    minus('behavior', 'Dersi bölme'),
    minus('behavior', 'Kurala uymama', -2),
    minus('behavior', 'Derse geç kalma'),
    ...other('behavior'),
    plus('social', 'Kulüp / etkinlik katkısı', 2),
    plus('social', 'Gönüllülük'),
  ],
};

/** Ayın öğrencisi önerisinde bir öğretmenin bir öğrenciye etkisi en fazla bu kadar sayılır (cömert öğretmen dengesi) */
export const CONDUCT_TEACHER_CAP = 4;
/** Öneriye girmek için en az bu kadar farklı öğretmenden artı almış olmak gerekir */
export const CONDUCT_MIN_TEACHERS = 3;

export interface ConductEntryLite {
  studentId: string;
  /** Kaydı giren (kullanıcı kimliği ya da silinmişse adı) */
  by: string;
  points: number;
}

export interface ConductCandidate {
  studentId: string;
  plus: number;
  minus: number;
  /** Artı veren farklı öğretmen sayısı */
  teachers: number;
  /** Dengeli puan: her öğretmenin bu öğrenciye verdiği toplam ±CAP ile sınırlanıp toplanır */
  balanced: number;
}

/**
 * Ayın öğrencisi önerileri. Her öğretmenin bir öğrenciye verdiği net puan ±cap ile sınırlanır; böylece tek bir
 * cömert (ya da sert) öğretmen sıralamayı belirleyemez. En az minTeachers farklı öğretmenden artı almış ve dengeli
 * puanı sıfırın üstünde olanlar sıralanır; eşitlikte daha çok öğretmen, sonra daha çok artı öne geçer.
 */
export function rankConductCandidates(
  entries: ConductEntryLite[],
  opts: { cap?: number; minTeachers?: number; limit?: number } = {},
): ConductCandidate[] {
  const cap = opts.cap ?? CONDUCT_TEACHER_CAP;
  const minTeachers = opts.minTeachers ?? CONDUCT_MIN_TEACHERS;
  const perStudent = new Map<string, { plus: number; minus: number; byTeacher: Map<string, number>; positiveTeachers: Set<string> }>();
  for (const e of entries) {
    let s = perStudent.get(e.studentId);
    if (!s) perStudent.set(e.studentId, (s = { plus: 0, minus: 0, byTeacher: new Map(), positiveTeachers: new Set() }));
    if (e.points > 0) {
      s.plus += e.points;
      s.positiveTeachers.add(e.by);
    } else s.minus += -e.points;
    s.byTeacher.set(e.by, (s.byTeacher.get(e.by) ?? 0) + e.points);
  }
  const out: ConductCandidate[] = [];
  for (const [studentId, s] of perStudent) {
    let balanced = 0;
    for (const net of s.byTeacher.values()) balanced += Math.max(-cap, Math.min(cap, net));
    if (s.positiveTeachers.size < minTeachers || balanced <= 0) continue;
    out.push({ studentId, plus: s.plus, minus: s.minus, teachers: s.positiveTeachers.size, balanced });
  }
  out.sort((a, b) => b.balanced - a.balanced || b.teachers - a.teachers || b.plus - a.plus || a.minus - b.minus);
  return opts.limit ? out.slice(0, opts.limit) : out;
}

/** "2026-10" ayının başı ve sonu (yerel saat dilimi farkı API tarafında okul saat dilimiyle uygulanır) */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { from: `${month}-01`, to: `${next}-01` };
}

/* ---------- Dönem göstergesi ---------- */

export type ConductTerm = 1 | 2;
export const CONDUCT_BANDS = { high: 'Çok olumlu', mid: 'Olumlu', low: 'Desteklenmeli', none: 'Kayıt yok' } as const;
export type ConductBand = keyof typeof CONDUCT_BANDS;
/** "Çok olumlu" bandı: sınıfın üstteki bu oranı */
export const CONDUCT_HIGH_SHARE = 0.3;

/**
 * Dönem aralığı. Birinci dönem eğitim yılının başından (1 Eylül) ikinci dönemin ilk gününe, ikinci dönem oradan
 * sonraki 1 Eylül'e kadar (bitiş hariç). `term2Start` okulun ayarından ya da MEB takviminden gelir.
 */
export function conductTermRange(startYear: number, term: ConductTerm, term2Start: string): { from: string; to: string } {
  return term === 1 ? { from: `${startYear}-09-01`, to: term2Start } : { from: term2Start, to: `${startYear + 1}-09-01` };
}

/**
 * Geriye dönük gözlem için seçilebilecek günler: bugünden dönem başına kadar hafta içi günler (yeniden eskiye).
 * Hafta sonu listede yer almaz; sunucu yine de her günü kabul eder (ör. hafta sonu gezisi).
 */
export function conductEntryDays(today: string, from: string): string[] {
  const out: string[] = [];
  const d = new Date(`${today}T12:00:00Z`);
  for (let i = 0; i < 200; i++) {
    const iso = d.toISOString().slice(0, 10);
    if (iso < from) break;
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(iso);
    d.setUTCDate(d.getUTCDate() - 1);
  }
  if (out[0] !== today) out.unshift(today);
  return out;
}

/** İkinci dönemin ilk günü: okulun ayarı ("02-09") > MEB takvimi > 1 Şubat */
export function resolveTerm2Start(startYear: number, override?: string | null, meb?: string | null): string {
  if (override) return `${startYear + 1}-${override}`;
  return meb ?? `${startYear + 1}-02-01`;
}

export interface ConductReportEntry extends ConductEntryLite {
  /** "2026-10": öğretmen başına sınır her ay ayrı uygulanır */
  month: string;
  label: string;
}

export interface ConductReportRow {
  studentId: string;
  plus: number;
  minus: number;
  /** Artı ya da eksi veren farklı öğretmen sayısı */
  teachers: number;
  balanced: number;
  /** En çok artı getiren ve en çok eksi getiren kriter */
  topPlus: string | null;
  topMinus: string | null;
  band: ConductBand;
}

/**
 * Dönem sonu performans göstergesi. Not önermez; öğrencileri üç banda ayırır:
 * eksisi artısından fazla olan "desteklenmeli"; artıları en az minTeachers öğretmenden gelen ve sınıfın üst %30'unda
 * olan "çok olumlu"; diğerleri "olumlu". Her öğretmenin bir öğrenciye bir ayda etkisi ±cap ile sınırlanır.
 * `single`: yalnızca tek öğretmenin kendi kayıtları (öğretmen sınırı ve öğretmen sayısı şartı uygulanmaz).
 */
export function conductBands(
  studentIds: readonly string[],
  entries: readonly ConductReportEntry[],
  opts: { cap?: number; minTeachers?: number; single?: boolean } = {},
): ConductReportRow[] {
  const cap = opts.single ? Infinity : (opts.cap ?? CONDUCT_TEACHER_CAP);
  const minTeachers = opts.single ? 1 : (opts.minTeachers ?? CONDUCT_MIN_TEACHERS);
  type Acc = { plus: number; minus: number; slots: Map<string, number>; teachers: Set<string>; positive: Set<string>; labels: Map<string, number> };
  const acc = new Map<string, Acc>(studentIds.map((id) => [id, { plus: 0, minus: 0, slots: new Map(), teachers: new Set(), positive: new Set(), labels: new Map() }]));
  for (const e of entries) {
    const a = acc.get(e.studentId);
    if (!a) continue;
    if (e.points > 0) {
      a.plus += e.points;
      a.positive.add(e.by);
    } else a.minus += -e.points;
    a.teachers.add(e.by);
    const slot = `${e.by}|${e.month}`;
    a.slots.set(slot, (a.slots.get(slot) ?? 0) + e.points);
    const key = `${Math.sign(e.points)}|${e.label}`;
    a.labels.set(key, (a.labels.get(key) ?? 0) + e.points);
  }
  const top = (labels: Map<string, number>, sign: 1 | -1) => {
    let best: string | null = null;
    let bestPts = 0;
    for (const [key, pts] of labels) {
      if (!key.startsWith(`${sign}|`) || Math.abs(pts) <= bestPts) continue;
      best = key.slice(key.indexOf('|') + 1);
      bestPts = Math.abs(pts);
    }
    return best;
  };
  const rows = [...acc].map(([studentId, a]) => {
    let balanced = 0;
    for (const net of a.slots.values()) balanced += Math.max(-cap, Math.min(cap, net));
    return { studentId, a, balanced };
  });
  const sorted = rows.map((r) => r.balanced).sort((x, y) => y - x);
  const threshold = sorted[Math.max(0, Math.ceil(sorted.length * CONDUCT_HIGH_SHARE) - 1)] ?? 0;
  return rows.map(({ studentId, a, balanced }) => {
    let band: ConductBand = 'mid';
    if (!a.teachers.size) band = 'none';
    else if (a.minus > a.plus) band = 'low';
    else if (balanced > 0 && balanced >= threshold && a.positive.size >= minTeachers) band = 'high';
    return { studentId, plus: a.plus, minus: a.minus, teachers: a.teachers.size, balanced, topPlus: top(a.labels, 1), topMinus: top(a.labels, -1), band };
  });
}
