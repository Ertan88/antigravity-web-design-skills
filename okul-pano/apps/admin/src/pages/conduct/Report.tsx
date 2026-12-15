import { CONDUCT_BANDS, CONDUCT_HIGH_SHARE, CONDUCT_MIN_TEACHERS, CONDUCT_TEACHER_CAP, type ConductBand, type ConductTerm } from '@okulpano/shared';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ChevronDown, Download, FileSpreadsheet, Gauge } from '../../components/icons.tsx';
import { useEffect, useRef, useState } from 'react';
import { useToast } from '../../components/Toast.tsx';
import { Alert, Button, Card, EmptyState, PageHeader, Segmented, Spinner, Table, Td } from '../../components/ui.tsx';
import { api, downloadFile, excelFileName } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { useSchool, useSchoolPath } from '../../lib/data.ts';
import { type ConductClass, Avatar } from './shared.tsx';
import { useConductClass, ClassPicker } from './Students.tsx';

/* ---------- Dönem Göstergesi ---------- */

export interface TermReport {
  startYear: number;
  term: ConductTerm;
  term2Start: string;
  range: { from: string; to: string };
  mine: boolean;
  /** Kişinin bu dönem okulda kendi gözlem kaydı var mı */
  hasOwn?: boolean;
  class: {
    id: string;
    name: string;
    counts: Record<ConductBand, number>;
    entries: number;
    students: {
      id: string;
      schoolNo: string;
      fullName: string;
      plus: number;
      minus: number;
      teachers: number;
      topPlus: string | null;
      topMinus: string | null;
      band: ConductBand;
    }[];
  };
}

export const BAND_STYLE: Record<ConductBand, string> = {
  high: 'bg-tile-mint text-tile-mint-ink',
  mid: 'bg-slate-100 text-slate-600',
  low: 'bg-tile-peach text-tile-peach-ink',
  none: 'bg-transparent text-slate-400 ring-1 ring-slate-200',
};

export function BandPill({ band }: { band: ConductBand }) {
  return <span className={clsx('inline-flex rounded-full px-3 py-1 text-xs font-extrabold whitespace-nowrap', BAND_STYLE[band])}>{CONDUCT_BANDS[band]}</span>;
}


/** "Excel indir ▾": hangi listenin indirileceği açılır menüden seçilir */
export function DownloadMenu({ busy, items }: { busy: boolean; items: { label: string; disabled?: boolean; onClick: () => void }[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <Button icon={<FileSpreadsheet className="size-4" />} loading={busy} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Excel indir
        <ChevronDown className={clsx('ml-0.5 size-4 transition-transform', open && 'rotate-180')} />
      </Button>
      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-1.5 min-w-52 rounded-2xl border border-slate-200 bg-elevated p-1.5 shadow-[0_18px_40px_-16px_rgb(0_0_0/0.35)] dark:border-white/15">
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              disabled={it.disabled}
              onClick={() => {
                setOpen(false);
                it.onClick();
              }}
              className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-medium text-ink hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-white/8"
            >
              <Download className="size-4 text-slate-500" />
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ConductReport() {
  const { schoolId } = useAuth();
  const path = useSchoolPath('conduct');
  const school = useSchool();
  const toast = useToast();
  const [term, setTerm] = useState<ConductTerm | null>(null);
  // Sayfa her zaman "Yalnızca benim" ile açılır; kişinin kaydı yoksa uyarı çıkar
  const [mine, setMine] = useState(true);
  const [downloading, setDownloading] = useState<'class' | 'all' | null>(null);
  const classes = useQuery({
    queryKey: [schoolId, 'conduct', 'classes'],
    queryFn: () => api<ConductClass[]>(`${path}/classes`),
  });
  const [active, setClassId] = useConductClass(schoolId, classes.data);
  const query = (extra: Record<string, string> = {}) =>
    new URLSearchParams({
      ...(term ? { term: String(term) } : {}),
      ...(mine ? { mine: '1' } : {}),
      ...extra,
    }).toString();
  const report = useQuery({
    queryKey: [schoolId, 'conduct', 'report', active, term, mine],
    queryFn: () => api<TermReport>(`${path}/report?${query({ classId: active! })}`),
    enabled: Boolean(active),
  });
  const r = report.data;
  const shownTerm = term ?? r?.term ?? 1;
  const download = async (all: boolean) => {
    setDownloading(all ? 'all' : 'class');
    try {
      const name = all ? 'Dönem Göstergesi' : `Dönem Göstergesi ${r?.class.name ?? ''}`;
      await downloadFile(`${path}/report.xlsx?${query(all || !active ? {} : { classId: active })}`, excelFileName(school.data?.name, `${name} ${shownTerm}. Dönem`));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDownloading(null);
    }
  };

  return (
    <>
      <PageHeader
        title={`Dönem Göstergesi${r ? ` · ${r.class.name}` : ''}`}
        description="Dönem sonu performans notunu verirken yardımcı gösterge. Not önermez; öğrencinin dönem boyunca aldığı gözlemleri üç banda ayırır. Veliler ve pano görmez."
      />
      {classes.isLoading ? (
        <Spinner />
      ) : !classes.data?.length ? (
        <Card>
          <EmptyState icon={<Gauge className="size-6" />} title="Sınıf yok" description="Önce Öğrenciler sayfasından öğrencileri sınıflarıyla birlikte ekleyin." />
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Segmented
              value={shownTerm}
              onChange={(v) => setTerm(v)}
              options={[
                { value: 1 as ConductTerm, label: '1. Dönem' },
                { value: 2 as ConductTerm, label: '2. Dönem' },
              ]}
            />
            <Segmented
              value={mine ? 'mine' : 'all'}
              onChange={(v) => setMine(v === 'mine')}
              options={[
                { value: 'mine', label: 'Yalnızca benim' },
                { value: 'all', label: 'Tüm öğretmenler' },
              ]}
            />
            <div className="ml-auto">
              <DownloadMenu
                busy={downloading !== null}
                items={[
                  { label: r ? `Bu sınıf (${r.class.name})` : 'Bu sınıf', disabled: !active, onClick: () => void download(false) },
                  { label: 'Tüm sınıflar', onClick: () => void download(true) },
                ]}
              />
            </div>
          </div>
          <ClassPicker classes={classes.data} active={active} onPick={setClassId} />
          {r && r.mine && r.hasOwn === false && (
            <Alert tone="blue">Bu dönem gözlem kaydınız yok. Bütün öğretmenlerin kayıtlarını görmek için "Tüm öğretmenler"i seçin.</Alert>
          )}
          {!r ? (
            <Spinner />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {(
                  [
                    [CONDUCT_BANDS.high, `${r.class.counts.high} öğrenci`, 'bg-tile-mint text-tile-mint-ink'],
                    [CONDUCT_BANDS.mid, `${r.class.counts.mid} öğrenci`, 'bg-slate-100 text-ink'],
                    [CONDUCT_BANDS.low, `${r.class.counts.low} öğrenci`, 'bg-tile-peach text-tile-peach-ink'],
                    [mine ? 'Kayıtlarım' : 'Gözlem kaydı', String(r.class.entries), 'bg-tile-sun text-tile-sun-ink'],
                  ] as const
                ).map(([label, value, cls]) => (
                  <div key={label} className={clsx('rounded-3xl p-5', cls)}>
                    <div className="text-sm font-bold opacity-80">{label}</div>
                    <div className="mt-1 text-3xl font-extrabold tracking-tight tabular-nums">{value}</div>
                  </div>
                ))}
              </div>
              <Card>
                {!r.class.students.length ? (
                  <EmptyState icon={<Gauge className="size-6" />} title="Bu sınıfta öğrenci yok" />
                ) : (
                  <Table head={['No', 'Ad soyad', 'Artı', 'Eksi', 'Öğretmen', 'Öne çıkan', 'Gelişim alanı', 'Gösterge']}>
                    {r.class.students.map((s) => (
                      <tr key={s.id}>
                        <Td className="font-semibold text-slate-500 tabular-nums">{s.schoolNo}</Td>
                        <Td>
                          <span className="flex items-center gap-3 font-bold text-ink">
                            <Avatar name={s.fullName} size="size-8" />
                            {s.fullName}
                          </span>
                        </Td>
                        <Td className="font-semibold text-emerald-700 tabular-nums">{s.plus ? `+${s.plus}` : '—'}</Td>
                        <Td className="font-semibold text-rose-700 tabular-nums">{s.minus ? `−${s.minus}` : '—'}</Td>
                        <Td className="text-slate-500 tabular-nums">{s.teachers || '—'}</Td>
                        <Td className="text-slate-600">{s.topPlus ?? '—'}</Td>
                        <Td className="text-slate-600">{s.topMinus ?? '—'}</Td>
                        <Td>
                          <BandPill band={s.band} />
                        </Td>
                      </tr>
                    ))}
                  </Table>
                )}
              </Card>
              <Alert tone="blue">
                <b>Bant kuralı:</b> eksisi artısından fazla olan öğrenci <b>desteklenmeli</b>; artıları en az {CONDUCT_MIN_TEACHERS} öğretmenden gelen ve sınıfın üst %{Math.round(CONDUCT_HIGH_SHARE * 100)}
                'unda olan öğrenci <b>çok olumlu</b>, diğerleri <b>olumlu</b> grubundadır. Bir öğretmenin bir öğrenciye bir aydaki etkisi en fazla ±{CONDUCT_TEACHER_CAP} sayılır. “Yalnızca benim” seçilince sadece sizin
                kayıtlarınıza bakılır ve öğretmen sayısı şartı aranmaz.
              </Alert>
            </>
          )}
        </div>
      )}
    </>
  );
}
