import { mondayOf, trDate } from "@okulpano/shared";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, FileDown, Printer } from "../components/icons.tsx";
import { useToast } from "../components/Toast.tsx";
import { Link, useNavigate } from "react-router-dom";
import { choose } from "../components/confirm.tsx";
import { Alert, Button, MonthPicker, PageHeader, Segmented, Spinner, Toggle } from "../components/ui.tsx";
import { api, fetchBlob, saveBlob } from "../lib/api.ts";
import { useAuth } from "../lib/auth.tsx";
import { useSchoolPath } from "../lib/data.ts";

/*
 * İşletmelerde mesleki eğitim formları: günlük rehberlik formu (hafta), aylık devam-devamsızlık çizelgesi ve aylık
 * rehberlik raporu (ay). Görev tarihleri işletmenin görev gününden gelir. Kâğıt seçilir (bir A4'e iki
 * A5, tek A4, tek A5); seçim ve rapor seçenekleri bu tarayıcıda hatırlanır.
 */

type Paper = "a5x2" | "a4" | "a5";
type TopicMode = "auto" | "pick" | "none";
interface FormPrefs {
  paper: Paper;
  /** Rapor: değerlendirme sütununa EVET / HAYIR yazılsın */
  fill: boolean;
  topicMode: TopicMode;
  /** "Seçerek": seçilen rehberlik konuları (ayarlardaki listenin sırası) */
  topics: number[];
}
const PREFS_KEY = "okulpano.internshipFormPrefs";
const DEFAULT_PREFS: FormPrefs = { paper: "a5x2", fill: true, topicMode: "auto", topics: [] };
function loadPrefs(): FormPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") as Partial<FormPrefs> | null;
    return { ...DEFAULT_PREFS, ...(v ?? {}) };
  } catch {
    return DEFAULT_PREFS;
  }
}
const PAPERS: { value: Paper; label: string }[] = [
  { value: "a5x2", label: "A4'e iki form" },
  { value: "a4", label: "Tek A4" },
  { value: "a5", label: "Tek A5" },
];

/**
 * PDF'yi yazdırma penceresiyle açar: görünmez bir çerçevede yüklenir, tarayıcının yazdır penceresi açılır. Tarayıcı
 * çerçeveden yazdırmaya izin vermezse PDF yeni sekmede açılır (oradan yazdırılır).
 */
function printBlob(blob: Blob) {
  const url = URL.createObjectURL(blob);
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  frame.src = url;
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      window.open(url, "_blank", "noopener");
    }
    // Yazdır penceresi kapanınca çerçeve ve bellek bırakılır
    setTimeout(() => {
      frame.remove();
      URL.revokeObjectURL(url);
    }, 60_000);
  };
  document.body.appendChild(frame);
}

export const VISIT_DAYS = ["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma"];
const VISIT_SHORT = ["Pt", "Sa", "Ça", "Pe", "Cu"];

/** Görev günü seçimi: haftada bir gün; seçili güne yeniden basınca kalkar */
export function VisitDayPicker({
  value,
  editable,
  onChange,
}: {
  value: number | null;
  editable: boolean;
  onChange: (v: number | null) => void;
}) {
  return (
    <div className="inline-flex gap-1" role="radiogroup" aria-label="Görev günü">
      {VISIT_SHORT.map((d, i) => {
        const on = value === i + 1;
        return (
          <button
            key={d}
            type="button"
            role="radio"
            aria-checked={on}
            title={VISIT_DAYS[i]}
            disabled={!editable}
            onClick={() => onChange(on ? null : i + 1)}
            className={clsx(
              "grid size-7 place-items-center rounded-lg border text-[11px] font-extrabold transition-colors",
              on
                ? "border-ink bg-ink text-surface"
                : "border-slate-200 bg-surface text-slate-400",
              editable && !on && "hover:border-slate-400 hover:text-slate-700",
              !editable && "cursor-default",
            )}
          >
            {d}
          </button>
        );
      })}
    </div>
  );
}

type FormType = "daily" | "attendance" | "report";

interface FormItem {
  id: string;
  name: string;
  coordinatorName: string | null;
  /** İşletme adına imzalayan (işletme kaydındaki seçim) */
  signerName?: string | null;
  signerRole?: "contact" | "trainer";
  /** Kişinin kendi (koordinatörü olduğu) işletmesi */
  mine?: boolean;
  students: number;
  visitWeekday: number | null;
  date?: string | null;
  holiday?: string | null;
  dates?: string[];
  /** Devam çizelgesi: kontrol edilmemiş (?) yarım günler */
  unchecked?: { halves: number; students: number } | null;
}

interface FormsData {
  settings: {
    programName: string;
    district: string;
    province: string;
    canEdit: boolean;
    managerName: string;
    coordinatorSign: boolean;
    topics: string[];
    rowsPerForm: number;
  };
  monday?: string;
  friday?: string;
  month?: string;
  today?: string;
  monthOpen?: boolean;
  items: FormItem[];
}

const TYPES: { id: FormType; label: string }[] = [
  { id: "daily", label: "Günlük rehberlik formu" },
  { id: "attendance", label: "Aylık devam çizelgesi" },
  { id: "report", label: "Aylık rehberlik raporu" },
];

const MONTHS = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const localToday = () => {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
};
const dayMonth = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
const weekText = (mon: string, fri: string) =>
  mon.slice(5, 7) === fri.slice(5, 7)
    ? `${Number(mon.slice(8, 10))}–${dayMonth(fri)} ${fri.slice(0, 4)}`
    : `${dayMonth(mon)} – ${dayMonth(fri)} ${fri.slice(0, 4)}`;

/**
 * Formlar sayfası (3A): Mesleki Eğitim menüsünde İşletmede Devam'ın altında. Solda form türü, dönem ve işletmeler;
 * sağda geniş PDF önizlemesi.
 */
export function InternshipForms() {
  const open = true;
  const { schoolId } = useAuth();
  const path = useSchoolPath("internship");
  const toast = useToast();
  const [type, setType] = useState<FormType>("daily");
  const [week, setWeek] = useState(() => mondayOf(localToday()));
  const [month, setMonth] = useState(() => localToday().slice(0, 7));
  const daily = type === "daily";
  const navigate = useNavigate();
  const attendance = type === "attendance";
  const q = useQuery({
    queryKey: [schoolId, "internship", "forms", type, daily ? week : month],
    queryFn: () => api<FormsData>(`${path}/forms?type=${type}&${daily ? `week=${week}` : `month=${month}`}`),
    enabled: open,
  });
  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  // Devam çizelgesi görev gününe bağlı değildir: öğrencisi olan her işletme
  const usable = (b: FormItem) => (daily ? Boolean(b.date) : attendance ? b.students > 0 : Boolean(b.dates?.length));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // Varsayılan seçim: görevi olan ve tatile denk gelmeyenler
  useEffect(() => {
    setPicked(new Set(items.filter((b) => usable(b) && !b.holiday).map((b) => b.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);
  // İdare: işletmeler sayfasındaki gibi önce kendi işletmeleri, "Bütün işletmeler" ile hepsi. Öğretmen ve alan şefine
  // sunucu yalnızca kendi işletmelerini gönderir.
  const [view, setView] = useState<"mine" | "all" | null>(null);
  const mineCount = items.filter((b) => usable(b) && b.mine).length;
  const allCount = items.filter(usable).length;
  const toggle = mineCount > 0 && mineCount < allCount;
  const scopeView = toggle ? (view ?? "mine") : "all";
  const shown = items.filter((b) => usable(b) && (scopeView === "all" || b.mine)).sort((a, b) => (daily ? (a.date ?? '').localeCompare(b.date ?? '') : 0));
  const noDay = attendance ? 0 : items.filter((b) => !b.visitWeekday).length;
  const chosen = shown.filter((b) => picked.has(b.id));
  const perForm = q.data?.settings.rowsPerForm ?? 8;
  const formCount =
    type === "attendance" ? chosen.reduce((n, b) => n + Math.max(1, Math.ceil(b.students / perForm)), 0) : chosen.length;
  const [busy, setBusy] = useState<"download" | "print" | null>(null);
  const [prefs, setPrefsState] = useState<FormPrefs>(loadPrefs);
  const setPrefs = (p: Partial<FormPrefs>) =>
    setPrefsState((old) => {
      const next = { ...old, ...p };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        /* gizli pencere */
      }
      return next;
    });
  const topicCount = q.data?.settings.topics.length ?? 0;
  const pickedTopics = prefs.topics.filter((i) => i < topicCount);
  const period = daily ? `week=${week}` : `month=${month}`;
  const options =
    `&paper=${prefs.paper}` +
      (type === "report"
        ? `&fill=${prefs.fill ? 1 : 0}&topics=${prefs.topicMode === "pick" ? (pickedTopics.length ? pickedTopics.join(",") : "none") : prefs.topicMode}`
        : "");
  const pdfPath = `${path}/forms.pdf?type=${type}&${period}&ids=${chosen.map((b) => b.id).join(",")}${options}`;
  const label = daily
    ? `Günlük Rehberlik Formu ${trDate(week)}`
    : `${type === "attendance" ? "Aylık Devam Çizelgesi" : "Aylık Rehberlik Raporu"} ${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

  // Önizleme (B): seçim değiştikçe kısa bir beklemeden sonra PDF yeniden üretilir ve yanda gösterilir
  const [preview, setPreview] = useState<{ key: string; blob: Blob; url: string } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  useEffect(() => {
    if (!open || !formCount) {
      setPreviewError(null);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      setPreviewing(true);
      fetchBlob(pdfPath, ctrl.signal)
        .then((blob) => {
          setPreviewError(null);
          setPreview((old) => {
            if (old) URL.revokeObjectURL(old.url);
            return { key: pdfPath, blob, url: URL.createObjectURL(blob) };
          });
        })
        .catch((e: Error) => {
          if (!ctrl.signal.aborted) setPreviewError(e.message);
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setPreviewing(false);
        });
    }, 450);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [open, pdfPath, formCount]);
  // Pencere kapanınca önizleme belleği bırakılır
  useEffect(() => {
    if (open) return;
    setPreview((old) => {
      if (old) URL.revokeObjectURL(old.url);
      return null;
    });
  }, [open]);
  const current = preview && preview.key === pdfPath && formCount ? preview : null;

  const output = async (mode: "download" | "print") => {
    // Devam çizelgesinde boş kalacak günler: kontrol edilmemişler ve ay bitmediyse bugünden sonrası
    if (attendance) {
      const halves = chosen.reduce((n, b) => n + (b.unchecked?.halves ?? 0), 0);
      const open = Boolean(q.data?.monthOpen);
      if (halves || open) {
        const lines = [
          halves ? `${chosen.filter((b) => b.unchecked).length} işletmede ${halves / 2 === Math.floor(halves / 2) ? halves / 2 : String(halves / 2).replace(".", ",")} gün kontrol edilmedi; bu günler çizelgede boş kalır.` : null,
          open && q.data?.today ? `Ay henüz bitmedi: ${dayMonth(q.data.today)} sonrası boş kalır.` : null,
        ].filter(Boolean);
        const c = await choose({
          title: "Çizelgede boş günler kalacak",
          message: lines.join(" "),
          tone: "warning",
          cancelLabel: "Vazgeç",
          choices: [
            ...(halves ? [{ value: "go" as const, label: "İşletmede Devam'a git", kind: "secondary" as const }] : []),
            { value: "print" as const, label: "Yine de yazdır", kind: "primary" as const },
          ],
        });
        if (c === "go") {
          navigate(`/isletme-devam?ay=${month}`);
          return;
        }
        if (c !== "print") return;
      }
    }
    setBusy(mode);
    try {
      // Önizlemedeki dosya güncelse yeniden üretilmez
      const blob = current ? current.blob : await fetchBlob(pdfPath);
      if (mode === "download") saveBlob(blob, `${label}.pdf`);
      else printBlob(blob);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Formlar"
        description="Günlük rehberlik formu, aylık devam çizelgesi ve aylık rehberlik raporu. Kâğıt seçilir: bir A4'e iki A5 form, tek A4 ya da tek A5. Yazdırırken ölçeği “Gerçek boyut” (%100) seçin."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" icon={<Printer className="size-4" />} loading={busy === "print"} disabled={!formCount || Boolean(busy)} onClick={() => void output("print")}>
              Yazdır
            </Button>
            <Button icon={<FileDown className="size-4" />} loading={busy === "download"} disabled={!formCount || Boolean(busy)} onClick={() => void output("download")}>
              PDF kaydet
            </Button>
          </div>
        }
      />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <div className="min-w-0 space-y-4">
        <div className="grid grid-cols-3 gap-1 rounded-2xl bg-slate-100 p-1 dark:bg-white/5">
          {TYPES.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setType(t.id)}
              className={clsx(
                "rounded-xl px-2 py-2 text-sm leading-tight font-bold transition-colors",
                type === t.id ? "bg-ink text-surface" : "text-slate-600 hover:text-ink",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {daily ? (
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" aria-label="Önceki hafta" icon={<ChevronLeft className="size-4" />} onClick={() => setWeek(addDays(week, -7))} />
            <span className="min-w-44 text-center text-sm font-bold">{weekText(week, addDays(week, 4))}</span>
            <Button variant="secondary" size="sm" aria-label="Sonraki hafta" icon={<ChevronRight className="size-4" />} onClick={() => setWeek(addDays(week, 7))} />
          </div>
        ) : (
          <div className="w-60">
            <MonthPicker value={month} onChange={setMonth} />
          </div>
        )}

        {toggle && (
          <Segmented<"mine" | "all">
            value={scopeView}
            onChange={setView}
            options={[
              { value: "mine", label: `Benim işletmelerim · ${mineCount}` },
              { value: "all", label: `Bütün işletmeler · ${allCount}` },
            ]}
          />
        )}

        {q.isLoading ? (
          <Spinner />
        ) : q.error ? (
          <Alert tone="red">{q.error.message}</Alert>
        ) : !shown.length ? (
          <Alert>
            {items.length
              ? daily
                ? "Bu hafta görev günü olan işletme yok."
                : "Bu ayda görev tarihi olan işletme yok."
              : "Henüz işletme yok."}
          </Alert>
        ) : (
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 dark:divide-white/10 dark:border-white/10">
            {shown.map((b) => {
              const on = picked.has(b.id);
              return (
                <li key={b.id} className={clsx(b.holiday && "bg-red-50 dark:bg-red-500/10")}>
                  <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() =>
                        setPicked((s) => {
                          const n = new Set(s);
                          if (on) n.delete(b.id);
                          else n.add(b.id);
                          return n;
                        })
                      }
                      className="size-4 accent-ink"
                    />
                    {daily && (
                      <span className="w-28 shrink-0 text-sm font-extrabold">
                        {trDate(b.date).slice(0, 5)} {VISIT_DAYS[(b.visitWeekday ?? 1) - 1]}
                      </span>
                    )}
                    <span className="min-w-0 flex-1 text-sm">
                      <span className="font-bold">{b.name}</span>
                      <span className="text-slate-500">
                        {" "}
                        · {b.coordinatorName ?? "Koordinatör seçilmedi"} · {b.students} öğrenci
                      </span>
                      {b.holiday && <span className="block text-xs font-semibold text-red-700 dark:text-red-300">Tatil: {b.holiday}</span>}
                      {attendance && b.unchecked && (
                        <span className="block text-xs font-semibold text-amber-700 dark:text-amber-300">
                          {b.unchecked.students} öğrencide {b.unchecked.halves} yarım gün kontrol edilmedi
                        </span>
                      )}
                      {type === "report" && (
                        <span className="block text-xs text-slate-500">
                          Görev tarihleri: {b.dates!.map((d) => Number(d.slice(8, 10))).join(", ")} {MONTHS[Number(month.slice(5, 7)) - 1]}
                        </span>
                      )}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        {noDay > 0 && (
          <p className="text-xs text-slate-500">
            Görev günü seçilmemiş {noDay} işletme listede yok. Görev günü İşletmeler tablosundan seçilir.
          </p>
        )}
        {attendance && q.data?.monthOpen && q.data.today && (
          <Alert>Ay henüz bitmedi: {dayMonth(q.data.today)} sonrası çizelgede boş kalır.</Alert>
        )}
        {attendance && (
          <p className="text-xs text-slate-500">
            Çizelgeye İşletmede Devam sayfasındaki işaretler aktarılır. Aynı işletmenin öğrencileri alt alta yazılır; bir çizelgeye {perForm} öğrenci sığar.
          </p>
        )}
        {q.data && (
          <MonthlyOptions
            settings={q.data.settings}
            type={type}
            chosen={chosen}
            report={type === "report"}
            prefs={prefs}
            pickedTopics={pickedTopics}
            onChange={setPrefs}
          />
        )}
        {q.data && !attendance && <FormSettings settings={q.data.settings} report={type === "report"} />}
      </div>
      <FormPreview url={current?.url ?? preview?.url ?? null} loading={previewing || (Boolean(formCount) && !current && !previewError)} error={previewError} empty={!formCount} />
      </div>
    </div>
  );
}

/** Önizleme alanı: tarayıcının PDF görüntüleyicisi; seçim değişirken eski önizleme soluk kalır */
function FormPreview({ url, loading, error, empty }: { url: string | null; loading: boolean; error: string | null; empty: boolean }) {
  return (
    <div className="relative hidden min-h-[75vh] overflow-hidden rounded-2xl bg-slate-100 ring-1 ring-slate-200 lg:block dark:bg-white/5 dark:ring-white/10">
      {empty ? (
        <p className="absolute inset-0 grid place-items-center p-6 text-center text-sm font-semibold text-slate-500">Önizleme için listeden işletme seçin.</p>
      ) : error ? (
        <div className="p-4">
          <Alert tone="red">{error}</Alert>
        </div>
      ) : url ? (
        <iframe title="Form önizlemesi" src={`${url}#toolbar=0&navpanes=0&view=FitH`} className={clsx("absolute inset-0 size-full bg-white transition-opacity", loading && "opacity-50")} />
      ) : null}
      {loading && !error && !empty && (
        <div className="absolute inset-x-0 top-3 flex justify-center">
          <span className="rounded-full bg-elevated px-3 py-1 text-xs font-bold text-slate-600 shadow ring-1 ring-slate-200 dark:text-slate-300 dark:ring-white/15">Önizleme hazırlanıyor…</span>
        </div>
      )}
    </div>
  );
}

/** Formlardaki okul bilgileri Okul Ayarları'ndan gelir; eksikse uyarı */
function FormSettings({ settings, report }: { settings: FormsData["settings"]; report: boolean }) {
  const missing = report ? !settings.province || !settings.district : !settings.programName;
  const text = report
    ? `Raporda yer: ${[settings.district, settings.province].filter(Boolean).join("/") || "girilmemiş"}`
    : `Okul satırında program: ${settings.programName || "yazılmıyor"}`;
  return (
    <p className={clsx("text-xs", missing ? "font-semibold text-amber-700 dark:text-amber-300" : "text-slate-500")}>
      {text}.{" "}
      {settings.canEdit ? (
        <Link to={`/ayarlar?sekme=${report ? "okul" : "mesleki"}`} className="font-semibold underline">
          Genel Ayarlar › {report ? "Okul" : "Mesleki eğitim"} sekmesinden değiştirilir
        </Link>
      ) : (
        `Genel Ayarlar › ${report ? "Okul" : "Mesleki eğitim"} sekmesinden değiştirilir`
      )}
      {missing && report ? "; il ve ilçe girilmezse raporda boş kalır." : "."}
    </p>
  );
}

/**
 * Formların seçenekleri: kâğıt (bütün formlarda); raporda değerlendirme sütunu ve B bölümündeki rehberlik konuları. İmzalayanlar
 * sabit ayardır (işletme kaydı ve Genel Ayarlar › Mesleki eğitim); burada yalnızca gösterilir.
 */
function MonthlyOptions({
  settings,
  type,
  chosen,
  report,
  prefs,
  pickedTopics,
  onChange,
}: {
  settings: FormsData["settings"];
  type: FormType;
  chosen: FormItem[];
  report: boolean;
  prefs: FormPrefs;
  pickedTopics: number[];
  onChange: (p: Partial<FormPrefs>) => void;
}) {
  const toggleTopic = (i: number) =>
    onChange({ topics: pickedTopics.includes(i) ? pickedTopics.filter((x) => x !== i) : [...pickedTopics, i].sort((a, b) => a - b) });
  // İmzalayanlar adlarıyla: işletme tarafı her işletmenin kaydından, koordinatör işletmenin koordinatörü
  const roleText = (r?: "contact" | "trainer") => (r === "trainer" ? "usta öğretici" : "yetkili");
  const businessLines = chosen.map((b) => `${chosen.length > 1 ? `${b.name}: ` : ""}${b.signerName ? `${b.signerName} (${roleText(b.signerRole)})` : "ad girilmemiş"}`);
  const coordinators = [...new Set(chosen.map((b) => b.coordinatorName ?? "seçilmedi"))];
  const manager = settings.managerName || "koordinatör müdür yardımcısı seçilmedi";
  const signers: [string, string[]][] = [
    ["İşletme", businessLines.length ? businessLines : ["işletme seçilmedi"]],
    ...(type === "attendance" && !settings.coordinatorSign ? [] : [["Koordinatör öğretmen", coordinators.length ? coordinators : ["işletme seçilmedi"]] as [string, string[]]]),
    ...(type === "attendance" ? [["İncelendi", [manager]] as [string, string[]]] : type === "daily" ? [["Koordinatör müdür yardımcısı", [manager]] as [string, string[]]] : []),
  ];
  return (
    <div className="grid gap-3 rounded-2xl border border-slate-200 p-4 dark:border-white/10">
      <div className="grid gap-1.5">
        <p className="text-sm font-bold text-ink">Kâğıt</p>
        <Segmented<Paper> value={prefs.paper} onChange={(paper) => onChange({ paper })} options={PAPERS} />
      </div>
      {report && (
        <>
          <Toggle
            checked={prefs.fill}
            onChange={(fill) => onChange({ fill })}
            label="Değerlendirme sütununu doldur"
            description="Ayarlardaki cevaplar yazılır (ör. A-10 ve B-4 HAYIR, C-5 ve D boş, diğerleri EVET)."
          />
          {prefs.fill && (
            <div className="grid gap-1.5">
              <p className="text-sm font-bold text-ink">Rehberlik konuları (B-3)</p>
              <Segmented<TopicMode>
                value={prefs.topicMode}
                onChange={(topicMode) => onChange({ topicMode })}
                options={[
                  { value: "auto", label: "Otomatik" },
                  { value: "pick", label: "Seçerek" },
                  { value: "none", label: "Boş" },
                ]}
              />
              <p className="text-xs text-slate-500">
                {prefs.topicMode === "auto"
                  ? "Her işletmeye listeden iki konu yazılır; işletmeden işletmeye ve aydan aya değişir."
                  : prefs.topicMode === "pick"
                    ? "Seçtiğiniz konular bütün işletmelerin raporuna yazılır."
                    : "Koordinatör konuları elle yazar."}
              </p>
              {prefs.topicMode === "pick" && (
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Rehberlik konuları">
                  {settings.topics.map((t, i) => {
                    const on = pickedTopics.includes(i);
                    return (
                      <button
                        key={t}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggleTopic(i)}
                        className={clsx(
                          "min-h-8 rounded-full px-3 text-left text-xs font-semibold ring-1 transition",
                          on ? "bg-ink text-surface ring-ink" : "bg-surface text-slate-700 ring-slate-200 hover:ring-slate-300 dark:text-slate-200 dark:ring-white/15",
                        )}
                      >
                        {t}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </>
      )}
      <div className="border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-white/10">
        <p className="font-bold text-slate-600 dark:text-slate-300">İmzalayanlar</p>
        <ul className="mt-1 grid gap-1">
          {signers.map(([who, names]) => (
            <li key={who}>
              <span className="font-semibold text-slate-600 dark:text-slate-300">{who}:</span>{" "}
              {names.length === 1 ? (
                names[0]
              ) : (
                <ul className="mt-0.5 grid gap-0.5 pl-3">
                  {names.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-1">
          {settings.canEdit ? (
            <Link to="/ayarlar?sekme=mesleki" className="font-semibold underline">
              Genel Ayarlar › Mesleki eğitim
            </Link>
          ) : (
            "Genel Ayarlar › Mesleki eğitim"
          )}{" "}
          ve işletme kaydından (Düzenle › Formları işletme adına imzalayan) değiştirilir; her yazdırmada yeniden seçilmez.
        </p>
      </div>
    </div>
  );
}
