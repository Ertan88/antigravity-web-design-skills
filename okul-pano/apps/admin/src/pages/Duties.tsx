import { dutySchema, holidayFullName, labelOf, WEEKDAY_NAMES, type Labels, errorText } from '@okulpano/shared';
import clsx from 'clsx';
import { Bus, CalendarDays, CopyPlus, Eraser, FileDown, FileSpreadsheet, MapPin, Plus, ShieldCheck, Upload, UserCog } from '../components/icons.tsx';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CrudPage } from '../components/CrudPage.tsx';
import { useExcelDownload } from '../components/ExcelButtons.tsx';
import { confirm } from '../components/confirm.tsx';
import { MoreMenu, type MenuItem } from '../components/platformUi.tsx';
import { ExcelImportDialog, NewTeachersOption, type ImportPreview } from '../components/ExcelImportDialog.tsx';
import { useToast } from '../components/Toast.tsx';
import { Badge, Button, Card, EmptyState, Field, Input, Select, Spinner } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { nameMap, useList, useResource, useSchool, useSchoolPath, type Duty, type Teacher } from '../lib/data.ts';
import { TransportImport, TransportView, useTransportMonth } from './Transport.tsx';
import { ClearMonthButton, currentMonth, filledCount, MonthNav, monthLabel, SupervisorCalendar, type DutySupervisor } from './duties/calendar.tsx';
import { MonthChoice, type MonthResolution } from './duties/MonthChoice.tsx';
import { AreasModal } from './duties/AreasModal.tsx';
import { WeekGrid } from './duties/WeekGrid.tsx';

type Form = { month: string; weekday: number; area: string; teacherId: string; sortOrder: number };

const todayWeekday = () => ((new Date().getDay() + 6) % 7) + 1;
const WEEKDAYS = [1, 2, 3, 4, 5];

type View = 'duties' | 'supervisor' | 'transport';
/** Adresteki ?bolum= ile açılacak sekme (eski /tasimali adresi buraya yönlenir) */
const VIEW_PARAM: Record<string, View> = { mudur: 'supervisor', tasimali: 'transport' };

function ViewTabs({
  view,
  onView,
  counts,
  labels,
}: {
  labels: Labels | undefined;
  view: View;
  onView: (v: View) => void;
  counts: { duties: number; supervisor: string; transport: string | null };
}) {
  const tabs: { value: View; label: string; hint: string; icon: typeof ShieldCheck }[] = [
    { value: 'duties', label: labelOf(labels, 'dutyPlaces'), hint: `${counts.duties} nöbet`, icon: ShieldCheck },
    { value: 'supervisor', label: labelOf(labels, 'supervisor'), hint: counts.supervisor, icon: UserCog },
    ...(counts.transport !== null ? [{ value: 'transport' as const, label: labelOf(labels, 'transport'), hint: counts.transport, icon: Bus }] : []),
  ];
  return (
    <div className="inline-flex w-full flex-wrap gap-1 rounded-2xl bg-surface p-1 shadow-[0_1px_2px_rgba(15,23,42,0.05)] ring-1 ring-slate-200 sm:w-auto">
      {tabs.map((t) => (
        <button
          key={t.value}
          type="button"
          onClick={() => onView(t.value)}
          className={clsx(
            'flex flex-1 items-center gap-2.5 rounded-xl px-3.5 py-2 text-left transition sm:flex-none',
            view === t.value ? 'bg-brand-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50',
          )}
        >
          <t.icon className={clsx('size-4 shrink-0', view === t.value ? 'text-brand-300' : 'text-slate-400')} />
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold">{t.label}</span>
            <span className={clsx('block text-2xs', view === t.value ? 'text-white/70' : 'text-slate-400')}>{t.hint}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

type Mode = 'replace' | 'merge';
type DutyRow = { weekday: number; day: string; area: string; teacherName: string; teacherInactive: boolean; teacherNew: boolean };
type SupervisorRow = { date: string; name: string; from: string | null; status: 'new' | 'update' | 'unchanged' };
type DutyPreview = ImportPreview<DutyRow> & {
  month: MonthResolution;
  holidays: { date: string; name: string }[];
  undatedHolidays: { name: string; day: string | null }[];
  weekdays: number[];
  supervisors: SupervisorRow[];
  removed: { day: string; area: string; teacherName: string }[];
  additions: { label: string; values: string[] }[];
  newTeachers: string[];
};
type DutyOptions = { mode: Mode; month: string | null; addTeachers: boolean };
/** Kadroya eklenmeyecekse kadroda olmayan öğretmenin satırı atlanır */
const dutyRowSkipped = (r: DutyRow, o: DutyOptions) => r.teacherNew && !o.addTeachers;
const newDutyCount = (p: DutyPreview, o: DutyOptions) => p.rows.filter((r) => r.status === 'new' && !dutyRowSkipped(r, o)).length;

const MODES: { value: Mode; title: string; text: (p: DutyPreview) => string }[] = [
  {
    value: 'replace',
    title: 'Çizelgeyi değiştir',
    text: (p) =>
      `${p.weekdays.map((d) => WEEKDAY_NAMES[d]).join(', ')} günlerinin mevcut nöbetleri dosyadakiyle değişir.` +
      (p.removed.length ? ` Dosyada olmayan ${p.removed.length} nöbet kaldırılır.` : ''),
  },
  { value: 'merge', title: 'Mevcut çizelgeye ekle', text: () => 'Yalnızca dosyadaki yeni nöbetler eklenir; hiçbir nöbet silinmez.' },
];

const trDate = (iso: string) => iso.split('-').reverse().join('.');

/** Excel'den nöbet çizelgesi: ay başlıktan bulunur (tarihlerle çelişirse sorulur), o ayın listesi yenilenir ya da eksikler eklenir. */
function DutyExcelImport({ file, onClose, onSaved }: { file: File | null; onClose: () => void; onSaved: (month: string) => void }) {
  const basePath = useSchoolPath('duties');
  return (
    <ExcelImportDialog<DutyRow, DutyPreview, DutyOptions>
      file={file}
      onClose={onClose}
      basePath={basePath}
      invalidate={['duties', 'duty-supervisors', 'holidays', 'teachers']}
      initialOptions={{ mode: 'replace', month: null, addTeachers: true }}
      rowStatus={(r, o) => (dutyRowSkipped(r, o) ? 'skip' : r.status)}
      previewQuery={(o) => (o.month ? `?month=${o.month}` : '')}
      columns={[
        { header: 'Gün', cell: (r) => r.day },
        { header: 'Nöbet yeri', cell: (r) => r.area },
        {
          header: 'Öğretmen',
          cell: (r) => (
            <span className="flex items-center gap-1.5 font-medium whitespace-nowrap text-ink">
              {r.teacherName}
              {r.teacherInactive && <Badge tone="amber">pasif</Badge>}
              {r.teacherNew && <Badge tone="blue">kadroda yok</Badge>}
            </span>
          ),
        },
      ]}
      stats={(p, o) => [
        { label: 'Yeni nöbet', value: newDutyCount(p, o), tone: 'green' },
        { label: 'Değişiklik yok', value: p.totals.unchanged, tone: 'slate' },
        { label: 'Kaldırılacak', value: o.mode === 'replace' ? p.removed.length : 0, tone: o.mode === 'replace' && p.removed.length ? 'red' : 'slate' },
        { label: 'Müdür yrd. (tarih)', value: p.supervisors.filter((x) => x.status !== 'unchanged').length, tone: 'blue' },
        { label: 'Atlanacak satır', value: p.totals.skipped + p.rows.filter((r) => dutyRowSkipped(r, o)).length, tone: p.totals.skipped || p.rows.some((r) => dutyRowSkipped(r, o)) ? 'amber' : 'slate' },
      ]}
      additions={(p) => p.additions}
      renderOptions={(p, o, set) => (
        <div className="space-y-3">
        <MonthChoice resolution={p.month} onChoose={(month) => set({ ...o, month })} movedCount={p.supervisors.filter((x) => x.from).length} />
        <NewTeachersOption names={p.newTeachers} checked={o.addTeachers} onChange={(addTeachers) => set({ ...o, addTeachers })} />
        <div className="grid gap-2 sm:grid-cols-2">
          {MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              onClick={() => set({ ...o, mode: m.value })}
              className={clsx(
                'rounded-xl p-3.5 text-left ring-1 transition-colors',
                o.mode === m.value ? 'bg-brand-50 ring-2 ring-brand-500' : 'ring-slate-200 hover:bg-slate-50',
              )}
            >
              <div className="text-sm font-semibold">{m.title}</div>
              <div className="mt-0.5 text-xs text-slate-500">{m.text(p)}</div>
            </button>
          ))}
        </div>
        </div>
      )}
      renderExtra={(p, o) => (
        <>
          {(p.holidays.length > 0 || p.undatedHolidays.length > 0) && (
            <div className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700 ring-1 ring-rose-100">
              <div className="font-semibold">Tatil olarak tanınanlar</div>
              <ul className="mt-1.5 space-y-0.5">
                {p.holidays.map((h) => (
                  <li key={h.date}>
                    <span className="tabular-nums">{trDate(h.date)}</span> · {holidayFullName(h.date, h.name)}
                  </li>
                ))}
                {p.undatedHolidays.map((h) => (
                  <li key={h.name} className="text-slate-500">
                    {h.day ? `${h.day} · ` : ''}
                    {h.name} <span className="text-xs">(bu ayda tarihi bulunamadı, kaydedilmeyecek)</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {p.supervisors.length > 0 && (
            <details className="rounded-xl bg-teal-50 p-4 text-sm text-teal-950 ring-1 ring-teal-200">
              <summary className="cursor-pointer font-semibold">Nöbetçi müdür yardımcısı · {p.supervisors.length} tarih</summary>
              <ul className="mt-2 grid gap-x-6 gap-y-0.5 sm:grid-cols-2">
                {p.supervisors.map((x) => (
                  <li key={x.date} className="flex items-center gap-2">
                    <span className="tabular-nums">{trDate(x.date)}</span>
                    {x.from && <span className="text-xs text-slate-500 line-through">{trDate(x.from)}</span>}
                    <span className="font-medium">{x.name}</span>
                    {x.status !== 'unchanged' && <Badge tone={x.status === 'new' ? 'green' : 'blue'}>{x.status === 'new' ? 'yeni' : 'güncellenecek'}</Badge>}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {o.mode === 'replace' && p.removed.length > 0 && (
            <details className="rounded-xl bg-red-50 p-4 text-sm text-red-900 ring-1 ring-red-200">
              <summary className="cursor-pointer font-semibold">Kaldırılacak {p.removed.length} nöbet</summary>
              <ul className="mt-2 space-y-0.5">
                {p.removed.map((r, i) => (
                  <li key={i}>
                    {r.day} · {r.area} · {r.teacherName}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      commitCount={(p, o) =>
        (o.mode === 'replace' ? newDutyCount(p, o) + p.removed.length : newDutyCount(p, o)) +
        p.supervisors.filter((x) => x.status !== 'unchanged').length +
        p.holidays.length
      }
      commitLabel={(_, o) => (o.mode === 'replace' ? 'Çizelgeyi kaydet' : 'Yeni nöbetleri ekle')}
      commitBody={(p, o) => ({
        month: p.month.month,
        mode: o.mode,
        addTeachers: o.addTeachers,
        weekdays: p.weekdays,
        rows: p.rows.filter((r) => !dutyRowSkipped(r, o)).map(({ weekday, area, teacherName }) => ({ weekday, area, teacherName })),
        supervisors: p.supervisors.map(({ date, name }) => ({ date, name })),
        holidays: p.holidays,
      })}
      successMessage={(res: { created: number; supervisors: number; teachersAdded: number }, p, o) => {
        onSaved(p.month.month);
        return `${monthLabel(p.month.month)} · ` + (o.mode === 'replace'
          ? `Nöbet çizelgesi güncellendi: ${res.created} yeni nöbet${p.removed.length ? `, ${p.removed.length} nöbet kaldırıldı` : ''}`
          : `${res.created} nöbet eklendi`) + (res.supervisors ? ` · ${res.supervisors} tarihin müdür yardımcısı kaydedildi` : '') + (res.teachersAdded ? ` · kadroya ${res.teachersAdded} öğretmen eklendi` : '');
      }}
    />
  );
}

export function Duties() {
  const [excelFile, setExcelFile] = useState<File | null>(null);
  const [month, setMonth] = useState(currentMonth);
  const [params, setParams] = useSearchParams();
  const [view, setViewState] = useState<View>(() => VIEW_PARAM[params.get('bolum') ?? ''] ?? 'duties');
  const setView = (v: View) => {
    setViewState(v);
    setParams(v === 'duties' ? {} : { bolum: v === 'supervisor' ? 'mudur' : 'tasimali' }, { replace: true });
  };
  const [transportFile, setTransportFile] = useState<File | null>(null);
  const { can, schoolId } = useAuth();
  const manage = can('duties.manage');
  const school = useSchool();
  const hasTransport = Boolean(school.data?.settings.hasTransport);
  const transport = useTransportMonth(month);
  const transportPath = useSchoolPath('transport-duties');
  // Taşımalı eğitim sekmesi: açıksa herkes, kapalıyken yalnızca açabilecek olan (ayar yetkisi) görür
  const showTransport = hasTransport || can('settings.manage');
  const supervisorsPath = useSchoolPath('duty-supervisors');
  const supervisors = useQuery({
    queryKey: [schoolId, 'duty-supervisors', month],
    queryFn: () => api<DutySupervisor[]>(`${supervisorsPath}?month=${month}`),
    enabled: Boolean(schoolId),
  });
  const dutiesPath = useSchoolPath('duties');
  const teachers = useList<Teacher>('teachers');
  const duties = useList<Duty>('duties');
  const ops = useResource<Duty>('duties', 'Nöbet');
  const qc = useQueryClient();
  const toast = useToast();
  const names = nameMap(teachers.data, (t) => t.fullName);
  const areas = [...new Set((duties.data ?? []).map((d) => d.area))].sort((a, b) => a.localeCompare(b, 'tr'));
  const [areasOpen, setAreasOpen] = useState<{ initial: string | null } | null>(null);
  const [openRequest, setOpenRequest] = useState<{ values: Form; key: number } | null>(null);
  const [editRequest, setEditRequest] = useState<{ id: string; key: number } | null>(null);
  const dutyFile = useRef<HTMLInputElement>(null);
  const transportInput = useRef<HTMLInputElement>(null);
  const dutyExcel = useExcelDownload({ basePath: dutiesPath, module: 'Nöbet Çizelgesi', period: monthLabel(month), query: `month=${month}` });
  const transportExcel = useExcelDownload({ basePath: transportPath, module: 'Servis Nöbet Çizelgesi', period: monthLabel(month), query: `month=${month}` });
  // Nöbet listesi aya bağlıdır: seçili ayın listesi gösterilir
  const monthDuties = (duties.data ?? []).filter((d) => d.month === month);
  const otherMonths = [...new Set((duties.data ?? []).map((d) => d.month))].filter((m) => m !== month).sort();
  // Kopyalamak için en yakın ay: önceki aylardan en sonuncusu, yoksa sonraki ilk ay
  const copySource = otherMonths.filter((m) => m < month).pop() ?? otherMonths[0] ?? null;
  const refresh = () => qc.invalidateQueries({ queryKey: [schoolId, 'duties'] });
  const copyFrom = async (from: string) => {
    if (
      monthDuties.length &&
      !(await confirm({
        title: `${monthLabel(from)} listesi kopyalansın mı?`,
        message: `${monthLabel(month)} listesindeki ${monthDuties.length} nöbet silinir, yerine ${monthLabel(from)} listesi gelir.`,
        tone: 'danger',
        confirmLabel: 'Kopyala',
        hold: true,
        holdLabel: 'Kopyalamak için basılı tutun',
      }))
    )
      return;
    try {
      const res = await api<{ copied: number }>(`${dutiesPath}/copy`, { method: 'POST', body: { from, to: month } });
      await refresh();
      toast.success(`${monthLabel(from)} listesi ${monthLabel(month)} ayına kopyalandı (${res.copied} nöbet)`);
    } catch (err) {
      toast.error(errorText(err, 'Kopyalanamadı'));
    }
  };
  const clearMonth = async () => {
    const ok = await confirm({
      title: `${monthLabel(month)} nöbet listesi silinsin mi?`,
      message: `${monthDuties.length} nöbet silinir. Bu işlem geri alınamaz.`,
      tone: 'danger',
      confirmLabel: 'Temizle',
      hold: true,
      holdLabel: 'Temizlemek için basılı tutun',
    });
    if (!ok) return;
    try {
      const res = await api<{ removed: number }>(`${dutiesPath}/clear`, { method: 'POST', body: { month } });
      await refresh();
      toast.success(`${res.removed} nöbet silindi`);
    } catch (err) {
      toast.error(errorText(err, 'Silinemedi'));
    }
  };
  // Yeni nöbetin sırası: aynı yer başka günde varsa onun sırası (panoda yerler hep aynı sırada çıkar), yoksa en sona
  const orderFor = (area: string) =>
    monthDuties.find((d) => d.area === area)?.sortOrder ?? Math.max(0, ...monthDuties.map((d) => d.sortOrder)) + 1;
  const add = (weekday = Math.min(todayWeekday(), 5), area = '') =>
    setOpenRequest({ values: { month, weekday, area, teacherId: '', sortOrder: area ? orderFor(area) : Math.max(0, ...monthDuties.map((d) => d.sortOrder)) + 1 }, key: Date.now() });

  const dutyMenu: MenuItem[] = [
    { label: 'Nöbet yerleri', icon: <MapPin className="size-4" />, onClick: () => setAreasOpen({ initial: null }), hidden: !manage || !areas.length },
    {
      label: copySource ? `${monthLabel(copySource)} listesini kopyala` : '',
      icon: <CopyPlus className="size-4" />,
      onClick: () => copySource && void copyFrom(copySource),
      hidden: !manage || !copySource,
    },
    { label: "Excel'den yükle", icon: <Upload className="size-4" />, onClick: () => dutyFile.current?.click(), hidden: !manage },
    { label: "Excel'e aktar", icon: <FileDown className="size-4" />, onClick: () => void dutyExcel.download('export') },
    { label: 'Örnek şablon', icon: <FileSpreadsheet className="size-4" />, onClick: () => void dutyExcel.download('template'), hidden: !manage },
    { label: 'Bu ayı temizle', icon: <Eraser className="size-4" />, onClick: () => void clearMonth(), danger: true, hidden: !manage || !monthDuties.length },
  ];
  const transportMenu: MenuItem[] = [
    { label: "Excel'den yükle", icon: <Upload className="size-4" />, onClick: () => transportInput.current?.click(), hidden: !manage },
    { label: "Excel'e aktar", icon: <FileDown className="size-4" />, onClick: () => void transportExcel.download('export') },
    { label: 'Örnek şablon', icon: <FileSpreadsheet className="size-4" />, onClick: () => void transportExcel.download('template'), hidden: !manage },
  ];
  const fileInput = (ref: React.RefObject<HTMLInputElement | null>, onFile: (f: File) => void) => (
    <input
      ref={ref}
      type="file"
      accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      className="hidden"
      aria-label="Excel dosyası seç"
      onChange={(e) => {
        const f = e.target.files?.[0];
        if (f) onFile(f);
        e.target.value = '';
      }}
    />
  );

  return (
    <>
      <CrudPage<Duty, Form>
        resource="duties"
        label="Nöbet"
        title="Nöbet Çizelgesi"
        description="Nöbet yerleri, nöbetçi müdür yardımcısı ve taşımalı eğitim görevlileri"
        tabs={
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <ViewTabs
              labels={school.data?.settings.labels}
              view={view}
              onView={setView}
              counts={{
                duties: monthDuties.filter((d) => d.weekday <= 5).length,
                supervisor: `${monthLabel(month)} · ${filledCount(month, (supervisors.data ?? []).map((x) => x.date))} gün dolu`,
                transport: !showTransport
                  ? null
                  : hasTransport
                    ? `${monthLabel(month)} · ${filledCount(month, (transport.data ?? []).map((x) => x.date))} gün dolu`
                    : 'Kapalı',
              }}
            />
            <MonthNav month={month} onMonth={setMonth} />
          </div>
        }
        replaceContent={
          view === 'transport' && showTransport ? (
            <TransportView month={month} />
          ) : view === 'supervisor' ? (
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 bg-tile-mint/40 px-5 py-3.5">
                <span className="flex size-9 items-center justify-center rounded-xl bg-teal-600 text-white">
                  <CalendarDays className="size-4" />
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-ink">{monthLabel(month)} · {labelOf(school.data?.settings.labels, 'supervisor')}</h2>
                  <p className="text-xs text-slate-500">İsmi yazıp çıkın, kendiliğinden kaydedilir. Panoda o günün ismi nöbetçi öğretmenler kartında görünür.</p>
                </div>
                {manage && (supervisors.data?.length ?? 0) > 0 && (
                  <div className="ml-auto">
                    <ClearMonthButton
                      month={month}
                      what="nöbetçi müdür yardımcıları"
                      onConfirm={async () => {
                        const res = await api<{ removed: number }>(`${supervisorsPath}/clear`, { method: 'POST', body: { month } });
                        await qc.invalidateQueries({ queryKey: [schoolId, 'duty-supervisors'] });
                        toast.success(`${res.removed} kayıt silindi`);
                      }}
                    />
                  </div>
                )}
              </div>
              <SupervisorCalendar month={month} editable={manage} />
            </Card>
          ) : (
            <Card className="overflow-hidden">
              {duties.isLoading ? (
                <Spinner />
              ) : monthDuties.length === 0 ? (
                <EmptyState
                  icon={<ShieldCheck className="size-6" />}
                  title={`${monthLabel(month)} için nöbet listesi yok`}
                  description="Bu ayın çizelgesini Excel'den yükleyin, başka bir aydan kopyalayın ya da tek tek ekleyin. Pano, bu ayın listesi gelene kadar en son ayın listesini gösterir."
                  action={
                    manage && (
                      <div className="flex flex-wrap justify-center gap-2">
                        <Button icon={<Plus className="size-4" />} onClick={() => add()}>
                          Nöbet ekle
                        </Button>
                        {copySource && (
                          <Button variant="secondary" icon={<CopyPlus className="size-4" />} onClick={() => void copyFrom(copySource)}>
                            {monthLabel(copySource)} listesini kopyala
                          </Button>
                        )}
                      </div>
                    )
                  }
                />
              ) : (
                <WeekGrid
                  duties={monthDuties}
                  names={names}
                  editable={manage}
                  onEdit={(id) => setEditRequest({ id, key: Date.now() })}
                  onAdd={(weekday, area) => add(weekday, area)}
                  onRename={(area) => setAreasOpen({ initial: area })}
                />
              )}
            </Card>
          )
        }
        permission="duties.manage"
        icon={<ShieldCheck className="size-6" />}
        emptyTitle={`${monthLabel(month)} için nöbet listesi yok`}
        emptyText=""
        addLabel="Nöbet ekle"
        openRequest={openRequest}
        editRequest={editRequest}
        modalFooterStart={(editing, close) =>
          editing && (
            <Button
              variant="delete"
              onClick={async () => {
                const ok = await confirm({ title: 'Bu nöbet silinsin mi?', message: 'Bu işlem geri alınamaz.', tone: 'danger', confirmLabel: 'Sil' });
                if (!ok) return;
                close();
                ops.remove.mutate(editing.id);
              }}
            >
              Sil
            </Button>
          )
        }
        headerActions={
          view === 'transport' && showTransport ? (
            hasTransport && (
              <>
                <MoreMenu text="Diğer" label="Diğer işlemler" items={transportMenu} />
                {fileInput(transportInput, setTransportFile)}
              </>
            )
          ) : view === 'duties' ? (
            <>
              <MoreMenu text="Diğer" label="Diğer işlemler" items={dutyMenu} width={260} />
              {fileInput(dutyFile, setExcelFile)}
              {manage && (
                <Button icon={<Plus className="size-4" />} onClick={() => add()}>
                  Nöbet ekle
                </Button>
              )}
            </>
          ) : undefined
        }
        schema={dutySchema}
        columns={[]}
        emptyForm={() => ({ month, weekday: Math.min(todayWeekday(), 5), area: '', teacherId: '', sortOrder: 1 })}
        toForm={(r) => ({ month: r.month, weekday: r.weekday, area: r.area, teacherId: r.teacherId, sortOrder: r.sortOrder })}
        toPayload={(f) => f}
        renderForm={({ values: v, set, errors }) => (
          <>
            <Field label="Gün" error={errors.weekday}>
              {(id) => (
                <Select id={id} value={v.weekday} onChange={(e) => set('weekday', Number(e.target.value))}>
                  {WEEKDAYS.map((d) => (
                    <option key={d} value={d}>
                      {WEEKDAY_NAMES[d]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Nöbet yeri" error={errors.area}>
              {(id) => (
                <>
                  <Input id={id} list="duty-areas" value={v.area} onChange={(e) => set('area', e.target.value)} placeholder="ör. 1. Kat" invalid={Boolean(errors.area)} />
                  <datalist id="duty-areas">
                    {areas.map((a) => (
                      <option key={a} value={a} />
                    ))}
                  </datalist>
                </>
              )}
            </Field>
            <Field label="Öğretmen" error={errors.teacherId ? 'Bir öğretmen seçin' : undefined} help={teachers.data?.length === 0 ? 'Önce Öğretmenler bölümünden öğretmen ekleyin.' : undefined}>
              {(id) => (
                <Select id={id} value={v.teacherId} onChange={(e) => set('teacherId', e.target.value)} invalid={Boolean(errors.teacherId)}>
                  <option value="">Seçin…</option>
                  {(teachers.data ?? [])
                    .filter((t) => t.isActive || t.id === v.teacherId)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.fullName}
                        {t.branch ? ` · ${t.branch}` : ''}
                      </option>
                    ))}
                </Select>
              )}
            </Field>
          </>
        )}
      />
      <DutyExcelImport file={excelFile} onClose={() => setExcelFile(null)} onSaved={setMonth} />
      <TransportImport file={transportFile} onClose={() => setTransportFile(null)} onSaved={setMonth} />
      <AreasModal open={Boolean(areasOpen)} initial={areasOpen?.initial} onClose={() => setAreasOpen(null)} />
    </>
  );
}
