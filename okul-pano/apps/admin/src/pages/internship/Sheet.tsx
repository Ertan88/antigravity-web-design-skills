import { classLabel } from '../../lib/classLabel.ts';
import { INTERN_HALF_SHORT, INTERN_LEGEND, formatDays, internLetter, internPickable, type InternDay, type InternHalf } from '@okulpano/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from "clsx";
import { Building2, CheckCheck, FileText, Send, Undo2 } from '../../components/icons.tsx';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useToast } from '../../components/Toast.tsx';
import { Alert, Button, Card, EmptyState, MonthPicker, PageHeader, Segmented, Select, Spinner } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { useInternshipAccess, useSchoolPath } from '../../lib/data.ts';
import { type SheetStudent, type PendingMark, type Sheet } from './types.ts';
import { WD_SHORT, monthTitle, dayTitle, thisMonth, CELL_CLASS, type Picked, type MarkBody, type UndoState, prevCode } from './sheetShared.ts';
import { CellMenu, FillDialog, SendDialog } from './SheetDialogs.tsx';

/** Kodların açıklaması (çizelgenin altında) */
export function InternLegend() {
  return (
    <div className="space-y-2 border-t border-slate-100 px-5 py-4 text-xs text-slate-600">
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {INTERN_LEGEND.map((l) => (
          <span key={l.code} className="flex items-center gap-1.5">
            <b
              className={clsx(
                "inline-flex h-5 w-6 items-center justify-center rounded border text-2xs font-extrabold",
                CELL_CLASS[l.code],
              )}
            >
              {l.letter}
            </b>
            {l.text}
          </span>
        ))}
        <span className="flex items-center gap-1.5">
          <b
            className={clsx("inline-flex h-5 w-6 rounded border", CELL_CLASS.W)}
          />
          Hafta sonu
        </span>
      </div>
      <p className="text-slate-500">
        Her gün iki bölümdür: S (sabah) ve Ö (öğle); her bölüm yarım gün
        sayılır. İzinli (İ), raporlu (R) ve hasta sevkli (H) özürlü, devamsız
        (D) özürsüz devamsızlığa eklenir. Arifede öğleden sonra kendiliğinden
        tatildir. İşletmede (X) de koordinatörün koyduğu işarettir; işaretsiz
        geçmiş gün “?” kontrol edilmedi görünür. Turuncu nokta: devamsızlık
        henüz müdür yardımcısına gönderilmedi. Hücreye tıklayıp harfe basmak da
        yeter (X, D, İ, R, H, K, T; işareti silmek için Backspace).
      </p>
    </div>
  );
}

export function InternshipSheet() {
  const { schoolId } = useAuth();
  const [params, setParams] = useSearchParams();
  const month = /^\d{4}-\d{2}$/.test(params.get("ay") ?? "")
    ? params.get("ay")!
    : thisMonth();
  const [classId, setClassId] = useState("");
  const [businessId, setBusinessId] = useState("");
  const [areaId, setAreaId] = useState("");
  const [picked, setPicked] = useState<Picked | null>(null);
  const [undo, setUndo] = useState<UndoState | null>(null);
  const path = useSchoolPath("internship");
  const qc = useQueryClient();
  const toast = useToast();
  const sheet = useQuery({
    queryKey: [schoolId, "internship", "sheet", month],
    queryFn: () => api<Sheet>(`${path}/sheet?month=${month}`),
  });
  const pending = useQuery({
    queryKey: [schoolId, "internship", "pending"],
    queryFn: () => api<PendingMark[]>(`${path}/pending`),
  });
  const [filling, setFilling] = useState(false);
  const [sending, setSending] = useState(false);
  const setMonth = (m: string) =>
    setParams((p) => (p.set("ay", m), p), { replace: true });

  const save = useMutation({
    mutationFn: (v: { body: MarkBody; undo?: UndoState | null }) =>
      api<{ changed: number; pending?: number }>(`${path}/marks`, {
        method: "POST",
        body: v.body,
      }),
    onSuccess: (_r, v) => {
      void qc.invalidateQueries({ queryKey: [schoolId, "internship"] });
      setUndo(v.undo ?? null);
    },
    onError: (e) => toast.error(e.message),
  });
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 8000);
    return () => clearTimeout(t);
  }, [undo]);

  const data = sheet.data;
  // İşletmeler sayfasıyla aynı kural: alan şefi ve koordinatörlüğü olan yönetici önce kendi işletmelerindeki öğrencileri
  // görür; isterse alanının (yönetimde bütün okulun) öğrencilerine geçer
  const access = useInternshipAccess();
  const navigate = useNavigate();
  const scoped = Boolean(access.data?.manage || access.data?.areaHead);
  const mineCount = (data?.students ?? []).filter((x) => x.mine).length;
  const [view, setView] = useState<"mine" | "all" | null>(null);
  const scopeView = scoped && mineCount ? (view ?? "mine") : "all";
  // İşletme listesi görünen öğrencilerin işletmeleri: "Benim öğrencilerim" açıkken yalnızca kendi işletmeleri
  const bizOptions = (data?.businesses ?? []).filter((b) => (data?.students ?? []).some((s) => s.businessId === b.id && (scopeView === "all" || s.mine)));
  const pickedBiz = bizOptions.some((b) => b.id === businessId) ? businessId : "";
  const visible = useMemo(
    () =>
      (data?.students ?? []).filter(
        (s) =>
          (scopeView === "all" || s.mine) &&
          (!classId || s.classId === classId) &&
          (!pickedBiz || s.businessId === pickedBiz) &&
          (!areaId || s.areaId === areaId),
      ),
    [data, classId, pickedBiz, areaId, scopeView],
  );
  const className = data?.classes.find((c) => c.id === classId)?.name;

  return (
    <div>
      <style>{`@media print {
        @page { size: A4 landscape; margin: 8mm; }
        body * { visibility: hidden; }
        #intern-print, #intern-print * { visibility: visible; }
        #intern-print { position: absolute; inset: 0 auto auto 0; width: 100%; box-shadow: none; }
        #intern-print .no-print { display: none; }
      }`}</style>
      <PageHeader
        title="İşletmede Devam"
        description="İşletmelerde mesleki eğitim gören öğrencilerin aylık devam çizelgesi. Okul günleri ve tatiller kendiliğinden dolar; kontrol ettiğiniz günleri X (işletmede) ya da devamsızlık olarak işaretleyin. Devamsızlıklar siz gönderince müdür yardımcısına gider."
        actions={
          <>
          {access.data?.receipts && (
            <Button variant="secondary" icon={<FileText className="size-4" />} onClick={() => navigate(`/isletme-devam/dekontlar?ay=${month}`)}>
              Dekontlar
            </Button>
          )}
          <Button
            variant="secondary"
            icon={<CheckCheck className="size-4" />}
            onClick={() => setFilling(true)}
            disabled={!visible.some((s) => s.editable)}
          >
            Boş günlere X koy
          </Button>
          </>
        }
      />
      {Boolean(pending.data?.length) && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900 dark:border-night-amber-line dark:bg-night-amber-deep dark:text-tile-sun-ink">
          <span className="size-2.5 rounded-full bg-amber-500" />
          <div className="mr-auto">
            <div className="font-extrabold">
              {pending.data!.length / 2 >= 1 ? `${formatDays(pending.data!.length / 2)} günlük` : "Yarım günlük"} devamsızlık
              gönderilmedi ({new Set(pending.data!.map((p) => p.studentId)).size} öğrenci)
            </div>
            <div className="text-xs">
              Kontrol edip müdür yardımcısına gönderin; gönderilmeden
              bildirim gitmez.
            </div>
          </div>
          <Button icon={<Send className="size-4" />} onClick={() => setSending(true)}>
            Gönder…
          </Button>
        </div>
      )}
      {scoped && mineCount > 0 && (
        <div className="mb-4">
          <Segmented<"mine" | "all">
            value={scopeView}
            onChange={setView}
            options={[
              { value: "mine", label: `Benim öğrencilerim · ${mineCount}` },
              { value: "all", label: `${access.data?.manage ? "Bütün öğrenciler" : "Alanımın öğrencileri"} · ${data?.students.length ?? 0}` },
            ]}
          />
        </div>
      )}
      {data && !data.managerAssigned && (
        <div className="mb-4">
          <Alert>
            Koordinatör müdür yardımcısı seçilmemiş: devamsızlık ve rapor
            bildirimleri kimseye gitmiyor. Genel Ayarlar › Mesleki eğitim
            sekmesinden seçin.
          </Alert>
        </div>
      )}
      <Card className="overflow-hidden">
        <div id="intern-print">
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-4">
            <div className="mr-auto">
              <div className="text-lg font-extrabold tracking-tight">
                {monthTitle(month)}
                {className ? ` · ${classLabel(className)}` : ""}
              </div>
              <div className="text-xs font-semibold text-slate-500">
                İşletmelerde Mesleki Eğitim Devam Çizelgesi
              </div>
            </div>
            <div className="no-print flex flex-wrap items-center gap-2">
              <MonthPicker value={month} onChange={setMonth} />
              {Boolean(data?.areas.length) && (
                <Select
                  value={areaId}
                  onChange={(e) => setAreaId(e.target.value)}
                  aria-label="Alan"
                  className="w-48!"
                >
                  <option value="">Bütün alanlar</option>
                  {data!.areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </Select>
              )}
              <Select
                value={classId}
                onChange={(e) => setClassId(e.target.value)}
                aria-label="Sınıf"
                className="w-40!"
              >
                <option value="">Bütün sınıflar</option>
                {data?.classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <Select
                value={pickedBiz}
                onChange={(e) => setBusinessId(e.target.value)}
                aria-label="İşletme"
                className="w-48!"
              >
                <option value="">Bütün işletmeler</option>
                {bizOptions.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          {sheet.isLoading ? (
            <Spinner />
          ) : sheet.error ? (
            <div className="p-5">
              <Alert tone="red">{sheet.error.message}</Alert>
            </div>
          ) : !visible.length ? (
            <EmptyState
              icon={<Building2 className="size-6" />}
              title={
                data?.students.length
                  ? "Bu süzgeçte öğrenci yok"
                  : "İşletmeye bağlı öğrenci yok"
              }
              description={
                data?.students.length
                  ? undefined
                  : "İşletmeler sayfasından işletmeleri ekleyip öğrencilerini seçin."
              }
            />
          ) : (
            <SheetTable
              days={data!.days}
              rows={visible}
              picked={picked}
              onPick={setPicked}
            />
          )}
          <InternLegend />
        </div>
      </Card>
      {picked && data && (
        <CellMenu
          key={`${picked.student.id}|${picked.day.date}|${picked.half}`}
          picked={picked}
          today={data.today}
          busy={save.isPending}
          onClose={() => setPicked(null)}
          onSave={(body, label) => {
            const undoBody: MarkBody = {
              date: body.date,
              items: body.until
                ? body.items.map((i) => ({ ...i, code: "-" as const }))
                : body.items.map((i) => {
                    const cell =
                      picked.student.cells[Number(body.date.slice(8)) - 1]![
                        i.half === "am" ? 0 : 1
                      ];
                    return { ...i, code: prevCode(cell) };
                  }),
              ...(body.until ? { until: body.until } : {}),
            };
            save.mutate({ body, undo: { label, body: undoBody } });
            setPicked(null);
          }}
        />
      )}
      {filling && data && (
        <FillDialog
          month={month}
          today={data.today}
          businesses={data.businesses}
          businessId={pickedBiz}
          onClose={() => setFilling(false)}
          onDone={(n) => {
            setFilling(false);
            void qc.invalidateQueries({ queryKey: [schoolId, "internship"] });
            toast.success(n ? `${formatDays(n / 2)} gün “İşletmede” işaretlendi.` : "İşaretsiz gün yoktu.");
          }}
        />
      )}
      {sending && pending.data && (
        <SendDialog
          rows={pending.data}
          onClose={() => setSending(false)}
          onDone={(n) => {
            setSending(false);
            void qc.invalidateQueries({ queryKey: [schoolId, "internship"] });
            toast.success(`${formatDays(n / 2)} günlük devamsızlık müdür yardımcısına gönderildi.`);
          }}
        />
      )}
      {undo && (
        // Telefonda ekran genişliğine sığar; yazı iki satıra inerse köşeleri yuvarlak dikdörtgen olur (daireye dönmez)
        <div
          role="status"
          className="no-print fixed bottom-4 left-1/2 z-50 flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-2xl bg-ink py-2.5 pr-2.5 pl-4 text-sm font-semibold text-surface shadow-2xl sm:bottom-6 sm:rounded-full sm:pl-5 dark:ring-1 dark:ring-white/15"
        >
          <span className="min-w-0 flex-1 leading-snug">{undo.label}</span>
          <button
            type="button"
            className="flex shrink-0 items-center gap-1 rounded-full bg-white/15 px-3 py-1.5 font-bold whitespace-nowrap hover:bg-white/25 dark:bg-black/10 dark:hover:bg-black/20"
            onClick={() => {
              save.mutate({ body: undo.body, undo: null });
              setUndo(null);
            }}
          >
            <Undo2 className="size-3.5" /> Geri al
          </button>
        </div>
      )}
    </div>
  );
}

export function SheetTable({
  days,
  rows,
  picked,
  onPick,
}: {
  days: InternDay[];
  rows: SheetStudent[];
  picked: Picked | null;
  onPick: (p: Picked) => void;
}) {
  // Dar ekranda çizelge, açılınca içinde bulunulan haftanın pazartesisine kaydırılır
  const boxRef = useRef<HTMLDivElement>(null);
  const firstDate = days[0]?.date;
  useEffect(() => {
    const box = boxRef.current;
    if (!box || !days.length) return;
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const ti = days.findIndex((d) => d.date === today);
    if (ti < 0) return;
    const monday = days[Math.max(0, ti - ((days[ti]!.weekday + 6) % 7))]!;
    const th = box.querySelector<HTMLElement>(`th[data-date="${monday.date}"]`);
    if (th) box.scrollLeft = Math.max(0, th.offsetLeft - 12);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstDate]);
  return (
    <div ref={boxRef} className="overflow-x-auto px-3 py-3">
      <table className="border-separate border-spacing-0 text-xs">
        <thead>
          <tr className="text-slate-500">
            <th rowSpan={2} className="px-1.5 text-center font-bold">
              S.No
            </th>
            <th rowSpan={2} className="px-2 text-left font-bold">
              No
            </th>
            <th rowSpan={2} className="px-2 text-left font-bold">
              Sınıf
            </th>
            <th rowSpan={2} className="px-2 text-left font-bold">
              Adı Soyadı
            </th>
            <th rowSpan={2} />
            {days.map((d) => (
              <th
                key={d.date}
                data-date={d.date}
                rowSpan={2}
                className={clsx(
                  "w-[27px] px-px pb-1 text-center font-semibold",
                  d.weekday >= 6 && "text-slate-400",
                )}
                title={d.holiday ?? d.halfDay ?? undefined}
              >
                <span
                  className={clsx(
                    "block text-xs-plus font-extrabold",
                    d.weekday >= 6 ? "text-slate-400" : "text-ink",
                  )}
                >
                  {Number(d.date.slice(8))}
                </span>
                {WD_SHORT[d.weekday]}
              </th>
            ))}
            <th
              colSpan={2}
              className="border-b border-slate-200 px-1 pb-1 text-center text-3xs leading-tight font-extrabold tracking-wide text-slate-600"
            >
              TOPLAM
              <br />
              DEVAMSIZLIK
            </th>
          </tr>
          <tr className="text-3xs font-extrabold tracking-wide text-slate-500">
            <th className="px-1 pt-1">ÖZÜRLÜ</th>
            <th className="px-1 pt-1">ÖZÜRSÜZ</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s, i) => (
            // İki satır: üstte No · Sınıf · Ad, altta bütün öğrenci bilgilerinin altında işletme adı; günler iki satırı kaplar
            <Fragment key={s.id}>
            <tr>
              <td rowSpan={2} className="border-b border-slate-100 px-1.5 text-center font-bold text-slate-400">
                {i + 1}
              </td>
              <td className="px-2 pt-1.5 align-bottom text-xs-plus font-bold whitespace-nowrap text-slate-500 tabular-nums">
                {s.schoolNo}
              </td>
              <td className="px-2 pt-1.5 align-bottom text-xs-plus font-bold whitespace-nowrap text-slate-600">
                {s.className ? classLabel(s.className) : "–"}
              </td>
              <td className="px-2 pt-1.5 align-bottom text-xs-plus font-extrabold whitespace-nowrap">
                {s.fullName}
              </td>
              <td rowSpan={2} className="border-b border-slate-100 pr-1 text-right text-[9px] leading-[21px] font-bold text-slate-400">
                {INTERN_HALF_SHORT.am}
                <br />
                {INTERN_HALF_SHORT.pm}
              </td>
              {days.map((d, di) => (
                <td
                  key={d.date}
                  rowSpan={2}
                  className="border-b border-slate-100 px-px py-1"
                >
                  {s.cells[di]!.map((c, hi) => {
                    const half: InternHalf = hi ? "pm" : "am";
                    // Gelecek işletme günleri (boş) de seçilebilir: ileri tarihli rapor, izin, tatil, işletme kapalı
                    const can = s.editable && internPickable(c);
                    const unsent = s.unsent?.includes(`${d.date}|${half}`);
                    const on =
                      picked?.student.id === s.id &&
                      picked.day.date === d.date &&
                      picked.half === half;
                    return (
                      <button
                        key={half}
                        type="button"
                        disabled={!can}
                        title={`${s.fullName} · ${dayTitle(d.date)} ${half === "am" ? "sabah" : "öğle"}${d.holiday ? ` · ${d.holiday}` : d.halfDay && hi ? ` · ${d.halfDay}` : ""}`}
                        onClick={(e) =>
                          onPick({
                            student: s,
                            day: d,
                            half,
                            cell: c,
                            rect: e.currentTarget.getBoundingClientRect(),
                          })
                        }
                        className={clsx(
                          "relative my-px flex h-[19px] w-[25px] items-center justify-center rounded border text-2xs font-extrabold",
                          CELL_CLASS[c],
                          can
                            ? "cursor-pointer hover:ring-2 hover:ring-ink/60"
                            : "cursor-default",
                          on && "ring-2 ring-ink",
                        )}
                      >
                        {internLetter(c)}
                        {unsent && (
                          <span
                            title="Müdür yardımcısına gönderilmedi"
                            className="absolute -top-1 -right-1 size-2 rounded-full border border-white bg-amber-500"
                          />
                        )}
                      </button>
                    );
                  })}
                </td>
              ))}
              <td
                rowSpan={2}
                className="border-b border-slate-100 px-2 text-center text-xs-plus font-extrabold text-violet-700 dark:text-violet-300"
                title={`İzinli ${formatDays(s.totals.permitted)} · Raporlu ${formatDays(s.totals.report)} · Sevkli ${formatDays(s.totals.referred)}`}
              >
                {s.totals.excused ? formatDays(s.totals.excused) : "–"}
              </td>
              <td rowSpan={2} className="border-b border-slate-100 px-2 text-center text-xs-plus font-extrabold text-red-600">
                {s.totals.unexcused ? formatDays(s.totals.unexcused) : "–"}
              </td>
            </tr>
            <tr>
              <td colSpan={3} className="border-b border-slate-100 px-2 pb-1.5 align-top text-2xs font-medium whitespace-nowrap text-slate-400">
                {s.businessName}
              </td>
            </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
