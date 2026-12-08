import { DateInput } from '../../components/pickers.tsx';
import { confirm } from '../../components/confirm.tsx';
import { SettingsLink } from '../../components/SettingsLink.tsx';
import { academicYearOf, isLessonFree, semesterBreak, SUMMER_BREAK, type AcademicCalendarData } from '@okulpano/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { CalendarDays, CalendarPlus, GraduationCap, Pencil, Plus, Sunset, Trash2 } from '../../components/icons.tsx';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useToast } from '../../components/Toast.tsx';
import { Badge, Button, ACTION_SHAPE, Card, DELETE_TONE, IconButton, Input, Toggle } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { useSchool, useSchoolPath, type School } from '../../lib/data.ts';
import { formatDate, formatDateLong } from '../../lib/format.ts';

interface Upcoming {
  holidays: { id: string | null; date: string; name: string; source: 'official' | 'meb' | 'school' }[];
  halfDays: { date: string; name: string }[];
  bridges: { date: string; near: string }[];
}

/** Bugünden eğitim yılının sonuna (30 Haziran) kadar tatiller, arifeler ve olası köprü günleri */
export function useUpcomingHolidays() {
  const { schoolId } = useAuth();
  const path = useSchoolPath('holidays');
  const today = new Date().toISOString().slice(0, 10);
  const days = Math.max(30, Math.round((Date.parse(`${academicYearOf(today) + 1}-06-30`) - Date.parse(today)) / 86400_000));
  return useQuery({
    queryKey: [schoolId, 'holidays', 'upcoming'],
    queryFn: () => api<Upcoming>(`${path}/upcoming?days=${days}`),
    enabled: Boolean(schoolId),
  });
}

interface SchoolAcademic {
  currentYear: number;
  follow: boolean;
  years: { startYear: number; label: string; data: AcademicCalendarData; source: 'meb' | 'manual' | 'builtin'; status: 'confirmed' | 'review' }[];
}

/** Bir haftanın tatil ve arifeleri (Zil Saatleri'ndeki gün şeridi için; geçmiş günler dahil) */
export function useWeekHolidays(monday: string) {
  const { schoolId } = useAuth();
  const path = useSchoolPath('holidays');
  return useQuery({
    queryKey: [schoolId, 'holidays', 'week', monday],
    queryFn: () => api<Upcoming>(`${path}/upcoming?from=${monday}&days=6`),
    enabled: Boolean(schoolId),
  });
}

type Row =
  | { kind: 'holiday'; date: string; name: string; id: string | null; source: 'official' | 'meb' | 'school'; end?: string; days?: number }
  | { kind: 'half'; date: string; name: string }
  | { kind: 'bridge'; date: string; near: string };

/** Kısaltmasız, yıl ve gün adıyla: "16 Kasım 2026 Pazartesi" */
const dateText = formatDateLong;
const shortText = formatDate;
const nextDay = (iso: string) => new Date(Date.parse(`${iso}T12:00:00Z`) + 86400_000).toISOString().slice(0, 10);
/** "Kurban Bayramı 2. Gün" -> "Kurban Bayramı": aynı tatilin günleri tek satırda */
const groupName = (name: string) => name.replace(/ \d+\. Gün$/, '');

/** Ardışık, aynı adlı resmî / MEB tatil günlerini tek satırda topla (okulun kendi tatilleri tek tek silinebilir kalır) */
function groupHolidays(list: Upcoming['holidays']): Extract<Row, { kind: 'holiday' }>[] {
  const out: Extract<Row, { kind: 'holiday' }>[] = [];
  for (const h of list) {
    // Yaz tatili ve ders olmayan mesleki çalışma günleri listede gösterilmez (günler hesapta tatil sayılmaya devam eder)
    if (h.name === SUMMER_BREAK || isLessonFree(h.name)) continue;
    const last = out[out.length - 1];
    if (last && h.source !== 'school' && last.source === h.source && groupName(last.name) === groupName(h.name) && nextDay(last.end ?? last.date) === h.date) {
      last.end = h.date;
      last.days = (last.days ?? 1) + 1;
      last.name = groupName(h.name);
    } else out.push({ kind: 'holiday', ...h });
  }
  return out;
}

const SOURCE_BADGE = {
  official: { tone: 'red', label: 'Resmî tatil' },
  meb: { tone: 'green', label: 'MEB takvimi' },
  school: { tone: 'blue', label: 'Okulun tatili' },
} as const;

/** Köprü günü tatil yapılınca panoda ve nöbet çizelgesinde görünen ad */
const BRIDGE_NAME = 'İdari İzin (Köprü Günü)';

/**
 * Tatiller ve arifeler: yaklaşan resmî / dini tatiller, okulun eklediği tatiller, arifeler (yarım gün) ve
 * bayrama bitişik olası köprü günleri. Köprü günü idari izin ilan edilirse tek tıkla tatil yapılır.
 * Arifede derslerin bittiği saat okul ayarıdır; panodaki zil sayacı ve sıradaki ders buna göre kısalır.
 */
export function HolidaysCard() {
  const { schoolId, can } = useAuth();
  const path = useSchoolPath('holidays');
  const schoolPath = useSchoolPath();
  const school = useSchool();
  const savedEnd = school.data?.settings.halfDayEnd ?? '13:00';
  const qc = useQueryClient();
  const toast = useToast();
  const [params] = useSearchParams();
  const box = useRef<HTMLDivElement>(null);
  const canHolidays = can('duties.manage');
  const canSettings = can('settings.manage');

  const list = useUpcomingHolidays();
  // Bildirimden gelince ("Olası köprü günü") bu bölüme kaydır
  useEffect(() => {
    if (params.get('tatiller') && list.data) box.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [params, list.data]);

  const refresh = () => qc.invalidateQueries({ queryKey: [schoolId, 'holidays'] });
  const add = useMutation({
    // `replace` varsa düzenleme: eski tatilin günleri silinir, yeni aralık yazılır
    mutationFn: (body: { date: string; end?: string; name: string; notify?: boolean; replace?: string[] }) =>
      api<{ days: number; notified: number }>(path, { method: body.replace ? 'PUT' : 'POST', body }),
    onSuccess: (r, body) => {
      void refresh();
      const done = body.replace ? 'Tatil güncellendi' : 'Tatil eklendi';
      toast.success(r.notified ? `${done}; ${r.notified} kişiye bildirim gönderildi` : body.replace ? done : 'Tatil eklendi; o gün panoda zil çalmaz');
    },
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`${path}/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void refresh();
      toast.success('Tatil kaldırıldı');
    },
    onError: (e) => toast.error(e.message),
  });


  const [newDate, setNewDate] = useState('');
  const [newEnd, setNewEnd] = useState('');
  const [newName, setNewName] = useState('');
  const [notify, setNotify] = useState(true);
  // Düzenlenen tatilin kayıtları (okulun eklediği ardışık, aynı adlı günler)
  const [editing, setEditing] = useState<string[] | null>(null);
  // Düzenlenen tatilin son günü: kısaltınca açılan ileri günler de bildirilebilsin
  const [editLast, setEditLast] = useState('');
  const formRef = useRef<HTMLFormElement>(null);
  const resetForm = () => (setNewDate(''), setNewEnd(''), setNewName(''), setNotify(true), setEditing(null), setEditLast(''));
  const today = new Date().toLocaleDateString('sv-SE');
  const end = newEnd && newEnd >= newDate ? newEnd : newDate;
  // Geçmiş gün bildirilmez (yalnızca kayıt ve istatistik için işlenir)
  const canNotify = Boolean(newDate) && (end >= today || (Boolean(editing) && editLast >= today));
  // Seçilen günlere girilmiş taşımalı nöbet ve ders görevlendirmesi: tatil olunca istatistiğe sayılmaz
  const impact = useQuery({
    queryKey: [schoolId, 'holidays', 'impact', newDate, end],
    queryFn: () => api<{ transport: number; covers: number }>(`${path}/impact?from=${newDate}&to=${end}`),
    enabled: Boolean(schoolId && newDate && canHolidays),
  });
  // Son 30 günde okulun eklediği tatiller (ör. dün işlenen kar tatili): yanlışlıkla eklendiyse kaldırılabilsin
  const past = useQuery({
    queryKey: [schoolId, 'holidays', 'past'],
    queryFn: () => api<Upcoming>(`${path}/upcoming?from=${new Date(Date.now() - 30 * 86400_000).toLocaleDateString('sv-SE')}&days=29`),
    enabled: Boolean(schoolId),
  });
  const pastOwn = (past.data?.holidays ?? []).filter((h) => h.source === 'school' && h.date < today);
  /** Satırdaki kalem: tatilin bütün günleri (ardışık, aynı adlı okul tatili) formda açılır */
  const startEdit = (date: string, name: string) => {
    const own = [...pastOwn, ...(list.data?.holidays ?? []).filter((h) => h.source === 'school' && h.date >= today)].filter((h) => h.id);
    const byDate = new Map(own.map((h) => [h.date, h]));
    let first = date;
    let last = date;
    const prevDay = (iso: string) => new Date(Date.parse(`${iso}T12:00:00Z`) - 86400_000).toISOString().slice(0, 10);
    while (byDate.get(prevDay(first))?.name === name) first = prevDay(first);
    while (byDate.get(nextDay(last))?.name === name) last = nextDay(last);
    const ids: string[] = [];
    for (let d = first; d <= last; d = nextDay(d)) ids.push(byDate.get(d)!.id!);
    setNewDate(first);
    setNewEnd(last !== first ? last : '');
    setNewName(name);
    setNotify(true);
    setEditing(ids);
    setEditLast(last);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  // Arife aynı zamanda köprü günüyse tek satır: "Tam gün yap" ikisini birden karşılar
  const halfDates = new Set((list.data?.halfDays ?? []).map((h) => h.date));
  const bridgeDates = new Set((list.data?.bridges ?? []).map((h) => h.date));
  const rows: Row[] = [
    ...groupHolidays([...pastOwn, ...(list.data?.holidays ?? []).filter((h) => !pastOwn.some((p) => p.date === h.date))]),
    ...(list.data?.halfDays ?? []).map((h) => ({ kind: 'half' as const, ...h })),
    ...(list.data?.bridges ?? []).filter((h) => !halfDates.has(h.date)).map((h) => ({ kind: 'bridge' as const, ...h })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  return (
    <div ref={box} className="scroll-mt-20">
      <Card>
        <div className="flex flex-col gap-5 p-5 lg:flex-row">
          <div className="space-y-4 lg:w-80 lg:shrink-0">
            <div className="flex items-center gap-3">
              <span className="flex size-10 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
                <CalendarDays className="size-5" />
              </span>
              <div>
                <h2 className="font-semibold text-ink">Tatiller ve arifeler</h2>
                <p className="text-sm text-slate-500">Eğitim yılının sonuna kadar</p>
              </div>
            </div>
            <ul className="space-y-2 text-sm text-slate-600">
              <li>
                <b className="text-ink">Tatil:</b> zil çalmaz, panoda sıradaki ders olarak tatilden sonraki ilk ders günü görünür.
              </li>
              <li>
                <b className="text-ink">Arife (yarım gün):</b> öğleden sonra ders yapılmaz. Son zilden sonra başlayan dersler düşer, taşan ders son zilde biter.
              </li>
              <li>
                <b className="text-ink">Köprü günü:</b> bayram ile hafta sonu arasında kalan iş günü. İdari izin ilan edilirse tatil olarak işaretleyin.
              </li>
            </ul>
            <AcademicYearBox canSettings={canSettings} />
            <div className="rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200">
              <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
                <Sunset className="size-4" /> Arifede son zil
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="text-lg font-extrabold text-amber-900 tabular-nums">{savedEnd}</span>
                {canSettings && <SettingsLink tab="takvim" label="Değiştir" />}
              </div>
              <p className="mt-2 text-xs text-amber-800">Kamuda arife 13:00'ten itibaren tatildir. Arife tam gün tatil ilan edilirse o günü aşağıdan tatil olarak ekleyin.</p>
            </div>
          </div>

          <div className="min-w-0 flex-1">
            {list.isLoading ? (
              <p className="py-8 text-center text-sm text-slate-500">Yükleniyor…</p>
            ) : (
              <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
                {rows.map((r) => (
                  <li key={`${r.kind}-${r.date}`} className={clsx('flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5', r.kind === 'bridge' && 'bg-amber-50/50')}>
                    <span className="w-60 shrink-0 text-sm font-medium text-slate-700">
                      {r.kind === 'holiday' && r.end ? `${shortText(r.date)} – ${shortText(r.end)}` : dateText(r.date)}
                      {r.kind === 'holiday' && r.days && r.days > 1 && <span className="block text-xs font-normal text-slate-400">{r.days} gün</span>}
                    </span>
                    <span className="min-w-0 flex-1 text-sm text-ink">
                      {r.kind === 'bridge' ? <span className="text-slate-600">{r.near} tatiline bitişik</span> : r.name}
                    </span>
                    {r.kind === 'holiday' && <Badge tone={SOURCE_BADGE[r.source].tone}>{SOURCE_BADGE[r.source].label}</Badge>}
                    {r.kind === 'half' && <Badge tone="amber">Yarım gün · son zil {savedEnd}</Badge>}
                    {r.kind === 'half' && bridgeDates.has(r.date) && <Badge tone="slate">Olası köprü günü</Badge>}
                    {r.kind === 'bridge' && <Badge tone="slate">Olası köprü günü</Badge>}
                    {canHolidays && r.kind === 'bridge' && (
                      <Button size="sm" variant="secondary" icon={<CalendarPlus className="size-4" />} loading={add.isPending && add.variables?.date === r.date} onClick={() => add.mutate({ date: r.date, name: BRIDGE_NAME })}>
                        Tatil yap
                      </Button>
                    )}
                    {canHolidays && r.kind === 'half' && (
                      <Button size="sm" variant="secondary" loading={add.isPending && add.variables?.date === r.date} onClick={() => add.mutate({ date: r.date, name: r.name })}>
                        Tam gün yap
                      </Button>
                    )}
                    {canHolidays && r.kind === 'holiday' && r.source === 'school' && r.id && (
                      <IconButton tone="edit" label={`${r.name} tatilini düzenle`} onClick={() => startEdit(r.date, r.name)}>
                        <Pencil className="size-4" />
                      </IconButton>
                    )}
                    {canHolidays && r.kind === 'holiday' && r.source === 'school' && r.id && (
                      <button
                        type="button"
                        aria-label={`${r.name} tatilini kaldır`}
                        title={r.name.startsWith('İdari İzin') || r.name.endsWith('Arifesi') ? 'Kaldırınca önceki haline döner' : 'Kaldır'}
                        onClick={async () => {
                          // Tek kayıt silme (KURALLAR 3.5): onay penceresi
                          const ok = await confirm({
                            title: `${r.name} kaldırılsın mı?`,
                            message: r.name.startsWith('İdari İzin') || r.name.endsWith('Arifesi') ? 'Gün önceki hâline döner (ders günü ya da arife).' : 'Bu gün yeniden ders günü sayılır; nöbet çizelgesi ve pano buna göre değişir.',
                            confirmLabel: 'Kaldır',
                            tone: 'danger',
                          });
                          if (ok) remove.mutate(r.id!);
                        }}
                        className={clsx(ACTION_SHAPE, DELETE_TONE)}
                      >
                        <Trash2 className="size-4" />
                      </button>
                    )}
                  </li>
                ))}
                {!rows.length && <li className="px-4 py-8 text-center text-sm text-slate-500">Önümüzdeki aylarda tatil yok.</li>}
              </ul>
            )}
            {canHolidays && (
              <form
                ref={formRef}
                className={clsx('mt-3 space-y-3 rounded-xl p-3 ring-1', editing ? 'ring-brand-300' : 'ring-slate-200')}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newDate || newName.trim().length < 2) return;
                  add.mutate(
                    { date: newDate, ...(end !== newDate ? { end } : {}), name: newName.trim(), notify: canNotify && notify, ...(editing ? { replace: editing } : {}) },
                    { onSuccess: resetForm },
                  );
                }}
              >
                {editing && <p className="text-sm font-semibold text-ink">Tatili düzenle</p>}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="w-56">
                    <DateInput aria-label="Başlangıç tarihi" placeholder="Başlangıç" value={newDate} onChange={(e) => setNewDate(e.target.value)} />
                  </div>
                  <span className="text-sm text-slate-500">–</span>
                  <div className="w-56">
                    <DateInput aria-label="Bitiş tarihi" placeholder="Bitiş (isteğe bağlı)" min={newDate || undefined} value={newEnd} onChange={(e) => setNewEnd(e.target.value)} />
                  </div>
                  <Input className="min-w-48 flex-1" aria-label="Tatil adı" placeholder="ör. Kar tatili, İdari izin, Okul gezisi" value={newName} onChange={(e) => setNewName(e.target.value)} />
                </div>
                <div className="flex flex-wrap gap-2">
                  {['Kar tatili', 'İdari izin'].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setNewName(n)}
                      className={clsx(
                        'rounded-full px-3 py-1 text-sm font-medium ring-1 transition-colors',
                        newName === n ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50 dark:bg-transparent',
                      )}
                    >
                      {n}
                    </button>
                  ))}
                </div>
                {canNotify && (
                  <Toggle checked={notify} onChange={setNotify} label="Öğretmenlere bildirim gönder" description="Bildirim gelince telefonlardaki nöbet hatırlatmaları da kaldırılır." />
                )}
                {newDate && !canNotify && <p className="text-xs text-slate-500">Geçmiş günler için bildirim gönderilmez; tatil yalnızca kayıtlara işlenir.</p>}
                {impact.data && (impact.data.transport > 0 || impact.data.covers > 0) && (
                  <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-amber-200">
                    Bu günlere girilmiş{' '}
                    {[impact.data.transport && `${impact.data.transport} taşımalı nöbet`, impact.data.covers && `${impact.data.covers} ders görevlendirmesi`].filter(Boolean).join(' ve ')}{' '}
                    kaydı var. Tatil eklenince bu kayıtlar istatistiklere sayılmaz.
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" variant="secondary" icon={editing ? undefined : <Plus className="size-4" />} loading={add.isPending} disabled={!newDate || newName.trim().length < 2}>
                    {editing ? 'Kaydet' : 'Tatil ekle'}
                  </Button>
                  {editing && (
                    <Button type="button" variant="ghost" onClick={resetForm}>
                      Vazgeç
                    </Button>
                  )}
                </div>
              </form>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}

/** Kısaltmasız: "16 Kasım 2026" */
const dm = formatDate;

/**
 * Eğitim yılının MEB takvimi (bu ve varsa gelecek yıl): ders başlangıcı, ara tatiller, yarıyıl, ders yılı sonu.
 * Okul "MEB takvimini uygula"yı kapatırsa MEB takvimindeki tatiller (ara tatil, yarıyıl, yaz) okulda tatil sayılmaz.
 */
function AcademicYearBox({ canSettings }: { canSettings: boolean }) {
  const { schoolId } = useAuth();
  const path = useSchoolPath('academic-calendar');
  const schoolPath = useSchoolPath();
  const qc = useQueryClient();
  const toast = useToast();
  const cal = useQuery({ queryKey: [schoolId, 'holidays', 'academic'], queryFn: () => api<SchoolAcademic>(path), enabled: Boolean(schoolId) });
  const years = cal.data?.years ?? [];
  if (!cal.data) return null;
  return (
    <div className="rounded-xl bg-emerald-50 p-3 ring-1 ring-emerald-200">
      <div className="flex items-center gap-2 text-sm font-semibold text-emerald-900">
        <GraduationCap className="size-4" /> MEB çalışma takvimi
      </div>
      {years.length ? (
        years.map((y) => {
          const d = y.data;
          const rows: [string, string][] = [
            ['Dersler başlar', dm(d.lessonsStart)],
            ...d.breaks.map((b): [string, string] => [b.name, `${dm(b.start)} – ${dm(b.end)}`]),
            ['Yarıyıl tatili', `${dm(semesterBreak(d).start)} – ${dm(semesterBreak(d).end)}`],
            ['Ders yılı biter', dm(d.lessonsEnd)],
          ];
          return (
            <div key={y.startYear} className="mt-2">
              <div className="text-xs font-bold text-emerald-800">
                {y.label} eğitim yılı{y.status === 'review' && ' · kontrol ediliyor'}
              </div>
              <dl className="mt-1 space-y-1 text-xs">
                {rows.map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-slate-600">{k}</dt>
                    <dd className="font-semibold text-ink tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          );
        })
      ) : (
        <p className="mt-2 text-xs text-slate-600">Bu eğitim yılının takvimi henüz yayımlanmadı. MEB yayımlayınca kendiliğinden eklenir.</p>
      )}
      <div className="mt-3 border-t border-emerald-200 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-emerald-900">
          <span>{cal.data.follow ? 'MEB takvimindeki tatiller uygulanıyor' : 'MEB takvimindeki tatiller uygulanmıyor'}</span>
          {canSettings && <SettingsLink tab="takvim" label="Değiştir" />}
        </div>
      </div>
      <p className="mt-1 text-[11px] text-slate-500">Takvim her yıl haziran ortasından itibaren MEB'in sitesinden otomatik alınır.</p>
    </div>
  );
}
