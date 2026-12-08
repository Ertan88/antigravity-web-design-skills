import { DateInput } from '../../components/pickers.tsx';
import { classLabel } from '../../lib/classLabel.ts';
import { formatDays, internPickable, type InternCell, type InternHalf } from '@okulpano/shared';
import { useMutation } from '@tanstack/react-query';
import clsx from "clsx";
import { Send, Trash2 } from '../../components/icons.tsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../../components/Toast.tsx';
import { Button, DELETE_TONE, Field, Modal, Select, Textarea } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { useSchoolPath } from '../../lib/data.ts';
import { type PendingMark } from './types.ts';
import { dayTitle, CELL_CLASS, type Picked, type MarkCode, type MarkBody } from './sheetShared.ts';

export const CHOICES: {
  code: MarkCode;
  label: string;
  cell: InternCell;
  title: string;
}[] = [
  { code: "X", label: "X", cell: "X", title: "İşletmede" },
  { code: "D", label: "D", cell: "D", title: "Özürsüz devamsız" },
  { code: "İ", label: "İ", cell: "İ", title: "İzinli" },
  { code: "R", label: "R", cell: "R", title: "Raporlu" },
  { code: "H", label: "H", cell: "H", title: "Hasta sevkli" },
  {
    code: "K",
    label: "K",
    cell: "K",
    title: "İşletme kapalı (işletmedeki bütün öğrenciler)",
  },
  { code: "T", label: "T", cell: "T", title: "Tatil (bütün öğrenciler)" },
];

/** Klavye kısayolu: harf -> kod */
export const KEY_CODE: Record<string, MarkCode> = {
  d: "D",
  i: "İ",
  i̇: "İ",
  ı: "İ",
  r: "R",
  h: "H",
  k: "K",
  t: "T",
  x: "X",
  backspace: "-",
  delete: "-",
};

/** Hücreye tıklayınca: kod seçilir seçilmez kaydedilir; bölüm (S, Ö, tam gün) ve birkaç günlük aralık seçilebilir */
export function CellMenu({
  picked,
  today,
  busy,
  onClose,
  onSave,
}: {
  picked: Picked;
  today: string;
  busy: boolean;
  onClose: () => void;
  onSave: (body: MarkBody, label: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const other: InternHalf = picked.half === "am" ? "pm" : "am";
  const otherCell =
    picked.student.cells[Number(picked.day.date.slice(8)) - 1]![
      other === "am" ? 0 : 1
    ];
  const [scope, setScope] = useState<"one" | "day">("one");
  const [until, setUntil] = useState(picked.day.date);
  const [rangeOpen, setRangeOpen] = useState(false);
  const future = picked.day.date > today;
  // İleri tarihte "işletmede" ve "devamsız" anlamsız; işaret "Sil" ile kaldırılır
  const choices = CHOICES.filter(
    (c) => !(future && (c.code === "D" || c.code === "X")),
  );
  const marked = picked.cell !== "?" && picked.cell !== "";

  const commit = useCallback(
    (code: MarkCode, clear = false) => {
      if (future && code === "D") return;
      const range = rangeOpen && until > picked.day.date;
      const halves: InternHalf[] =
        range || (scope === "day" && internPickable(otherCell))
          ? ["am", "pm"]
          : [picked.half];
      const what = CHOICES.find((c) => c.code === code)?.title.split(" (")[0] ?? "";
      const when = range
        ? `${dayTitle(picked.day.date)} – ${dayTitle(until)}`
        : `${dayTitle(picked.day.date)} ${halves.length === 2 ? "tam gün" : picked.half === "am" ? "sabah" : "öğle"}`;
      onSave(
        {
          date: picked.day.date,
          ...(range ? { until } : {}),
          items: halves.map((half) => ({
            studentId: picked.student.id,
            half,
            code,
          })),
        },
        `${picked.student.fullName}: ${when} · ${clear ? "işaret silindi" : what}`,
      );
    },
    [future, rangeOpen, until, scope, otherCell, picked, onSave],
  );

  useEffect(() => {
    const close = (e: MouseEvent) =>
      ref.current && !ref.current.contains(e.target as Node) && onClose();
    const keys = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === "Escape") return onClose();
      const code =
        KEY_CODE[e.key.toLocaleLowerCase("tr-TR")] ??
        KEY_CODE[e.key.toLowerCase()];
      if (code) {
        e.preventDefault();
        commit(code, e.key === "Backspace" || e.key === "Delete");
      }
    };
    setTimeout(() => document.addEventListener("mousedown", close));
    document.addEventListener("keydown", keys);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", keys);
    };
  }, [onClose, commit]);

  const left = Math.min(
    Math.max(8, picked.rect.left - 140),
    window.innerWidth - 330,
  );
  const below = picked.rect.bottom + 280 < window.innerHeight;
  const top = below ? picked.rect.bottom + 8 : picked.rect.top - 8;

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="İşaret seç"
      className="fixed z-50 w-[320px] rounded-2xl border border-slate-200 bg-elevated p-3.5 text-sm shadow-2xl dark:border-white/15"
      style={{ left, top, transform: below ? undefined : "translateY(-100%)" }}
    >
      <div className="flex items-baseline justify-between gap-2">
        <div className="truncate font-extrabold">
          {picked.student.fullName} · {dayTitle(picked.day.date)}
        </div>
        {busy && <span className="text-xs text-slate-400">Kaydediliyor…</span>}
      </div>
      <div className="mt-2 mb-2.5 flex gap-1 text-xs font-bold">
        {(["one", "day"] as const).map((v) => (
          <button
            key={v}
            type="button"
            disabled={v === "day" && !internPickable(otherCell)}
            onClick={() => setScope(v)}
            className={clsx(
              "rounded-full px-3 py-1 disabled:opacity-40",
              scope === v ? "bg-ink text-surface" : "bg-slate-100 text-slate-600",
            )}
          >
            {v === "one"
              ? picked.half === "am"
                ? "S · Sabah"
                : "Ö · Öğle"
              : "Tam gün"}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setRangeOpen((x) => !x)}
          className={clsx(
            "ml-auto rounded-full px-3 py-1",
            rangeOpen ? "bg-ink text-surface" : "bg-slate-100 text-slate-600",
          )}
        >
          Birkaç gün
        </button>
      </div>
      {rangeOpen && (
        <label className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-slate-600">
          Bitiş
          <DateInput
            value={until}
            min={picked.day.date}
            onChange={(e) => e.target.value && setUntil(e.target.value)}
            className="h-8! w-40! text-xs"
          />
          <span className="text-slate-400">tam gün</span>
        </label>
      )}
      <div
        className={clsx(
          "grid gap-1",
          choices.length === 7 ? "grid-cols-7" : "grid-cols-6",
        )}
      >
        {choices.map((c) => (
          <button
            key={c.code}
            type="button"
            title={c.title}
            disabled={busy}
            onClick={() => commit(c.code)}
            className={clsx(
              "h-10 rounded-lg border text-sm font-extrabold transition-transform hover:scale-105",
              CELL_CLASS[c.cell],
              picked.cell === c.cell &&
                "outline-3 outline-offset-1 outline-ink",
            )}
          >
            {c.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        disabled={busy || !marked}
        onClick={() => commit("-", true)}
        className={clsx('mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-bold disabled:opacity-40', DELETE_TONE)}
      >
        <Trash2 className="size-3.5" /> İşareti sil
      </button>
      <div className="mt-2 text-2xs leading-snug text-slate-500">
        Tıklayınca kaydedilir; yanlış işareti "İşareti sil" ile kaldırın
        (klavyede Backspace). K bu işletmedeki, T bütün öğrencilere işlenir.
        {future
          ? " İleri tarihe D girilemez."
          : " Devamsızlık, siz “Gönder” deyince müdür yardımcısına gider."}
      </div>
    </div>
  );
}

/** Toplu "İşletmede": aralıktaki işaretsiz (?) günler X olur; konan işaretlere dokunulmaz */
export function FillDialog({
  month,
  today,
  businesses,
  businessId,
  onClose,
  onDone,
}: {
  month: string;
  today: string;
  businesses: { id: string; name: string }[];
  businessId: string;
  onClose: () => void;
  onDone: (changed: number) => void;
}) {
  const path = useSchoolPath("internship");
  const toast = useToast();
  const start = `${month}-01`;
  const [from, setFrom] = useState(start <= today ? start : today);
  const [until, setUntil] = useState(today.startsWith(month) || today < start ? today : `${month}-${String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`);
  const [biz, setBiz] = useState(businessId);
  const run = useMutation({
    mutationFn: () =>
      api<{ changed: number }>(`${path}/marks/fill`, {
        method: "POST",
        body: { from, until: until > today ? today : until, businessId: biz || null },
      }),
    onSuccess: (r) => onDone(r.changed),
    onError: (e) => toast.error(e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title="Boş günlere X koy"
      description="Seçilen günlerde yalnızca “?” (kontrol edilmedi) olan bölümler X olur. Koyduğunuz devamsızlık ve diğer işaretlere dokunulmaz. Önce devamsızlıkları işaretleyin."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Vazgeç
          </Button>
          <Button loading={run.isPending} disabled={!from || !until || from > until || from > today} onClick={() => run.mutate()}>
            İşletmede işaretle
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Başlangıç">
          {(id) => <DateInput id={id} value={from} max={today} onChange={(e) => setFrom(e.target.value)} />}
        </Field>
        <Field label="Bitiş" help="Bugünden sonrası işaretlenmez">
          {(id) => <DateInput id={id} value={until} min={from} max={today} onChange={(e) => setUntil(e.target.value)} />}
        </Field>
        <Field label="Öğrenciler" className="sm:col-span-2">
          {(id) => (
            <Select id={id} value={biz} onChange={(e) => setBiz(e.target.value)}>
              <option value="">İşaretleyebildiğim bütün işletmeler</option>
              {businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
    </Modal>
  );
}

export const PENDING_TEXT: Record<PendingMark["code"], string> = { D: "özürsüz devamsız", İ: "izinli", R: "raporlu", H: "hasta sevkli" };

/** Gönderilmemiş devamsızlıklar: öğrenci ve koda göre gruplanır, seçilenler müdür yardımcısına gönderilir */
export function SendDialog({ rows, onClose, onDone }: { rows: PendingMark[]; onClose: () => void; onDone: (sent: number) => void }) {
  const path = useSchoolPath("internship");
  const toast = useToast();
  const groups = useMemo(() => {
    const m = new Map<string, PendingMark[]>();
    for (const r of rows) m.set(`${r.studentId}|${r.code}`, [...(m.get(`${r.studentId}|${r.code}`) ?? []), r]);
    return [...m.entries()].map(([key, list]) => ({ key, list }));
  }, [rows]);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
  const ids = groups.filter((g) => !off.has(g.key)).flatMap((g) => g.list.map((r) => r.id));
  const send = useMutation({
    mutationFn: () => api<{ sent: number }>(`${path}/send`, { method: "POST", body: { ids, note: note.trim() || undefined } }),
    onSuccess: (r) => onDone(r.sent),
    onError: (e) => toast.error(e.message),
  });
  const when = (list: PendingMark[]) => {
    const days = [...new Set(list.map((r) => r.date))].sort();
    const half = days.length === 1 && list.length === 1 ? (list[0]!.half === "am" ? " sabah" : " öğle") : days.length === 1 ? " tam gün" : "";
    return days.length === 1 ? `${dayTitle(days[0]!)}${half}` : `${dayTitle(days[0]!)} – ${dayTitle(days[days.length - 1]!)} · ${formatDays(list.length / 2)} gün`;
  };
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="Müdür yardımcısına gönder"
      description="Gönderilmemiş devamsızlıklar. Kontrol edip göndermek istediklerinizi seçin; seçmedikleriniz sonra gönderilmek üzere bekler."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Vazgeç
          </Button>
          <Button icon={<Send className="size-4" />} loading={send.isPending} disabled={!ids.length} onClick={() => send.mutate()}>
            {ids.length ? "Gönder" : "Seçim yok"}
          </Button>
        </>
      }
    >
      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
        {groups.map((g) => {
          const r = g.list[0]!;
          const on = !off.has(g.key);
          return (
            <li key={g.key}>
              <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => setOff((s) => {
                    const n = new Set(s);
                    if (on) n.add(g.key);
                    else n.delete(g.key);
                    return n;
                  })}
                  className="size-4 accent-ink"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold">
                    {r.fullName}
                    {r.className ? ` · ${classLabel(r.className)}` : ""}
                    {r.businessName ? <span className="font-medium text-slate-500"> · {r.businessName}</span> : null}
                  </span>
                  <span className="block text-xs text-slate-500">
                    {when(g.list)} · işaretleyen {r.userName}
                  </span>
                </span>
                <b className={clsx("rounded-full px-2.5 py-0.5 text-xs", CELL_CLASS[r.code])}>
                  {r.code} · {PENDING_TEXT[r.code]}
                </b>
              </label>
            </li>
          );
        })}
      </ul>
      <div className="mt-4">
        <Field label="Not (isteğe bağlı)">
          {(id) => <Textarea id={id} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="ör. Veli ile görüşüldü, rapor işletmeye teslim edildi" />}
        </Field>
      </div>
    </Modal>
  );
}
