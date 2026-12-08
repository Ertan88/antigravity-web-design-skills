import { classLabel } from '../../lib/classLabel.ts';
import { gradeOf } from '@okulpano/shared';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowUpRight, ClipboardCheck, Users } from '../../components/icons.tsx';
import { useEffect, useState } from 'react';
import { Badge, Button, Card, EmptyState, PageHeader, Segmented, Spinner, Table, Td } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { useSchoolPath } from '../../lib/data.ts';
import { type ConductClass, type ClassScreen, isPassive, thisMonth, NetPill, MonthInput, Avatar } from './shared.tsx';
import { BulkGive, StudentCard } from './StudentCard.tsx';

/* ---------- Öğrenci Gözlemleri ---------- */

/** Seçilen sınıf Öğrenci Gözlemleri ve Dönem Göstergesi arasında hatırlanır */
export function useConductClass(schoolId: string | null, classes: ConductClass[] | undefined) {
  const key = `conduct-class:${schoolId ?? ''}`;
  const [picked, setPicked] = useState<string | null>(() => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  });
  const valid = picked && classes?.some((c) => c.id === picked) ? picked : null;
  const active = valid ?? classes?.find((c) => c.students > 0)?.id ?? classes?.[0]?.id ?? null;
  const choose = (id: string) => {
    setPicked(id);
    try {
      localStorage.setItem(key, id);
    } catch {
      /* tarayıcı depolaması kapalı */
    }
  };
  return [active, choose] as const;
}

/**
 * Sınıf seçimi: üstte düzey sekmeleri (9, 10, 11, 12…), altında yalnızca seçili düzeyin şubeleri. Çok şubeli okulda da
 * tek satır kalır. Düzeyi okunamayan sınıflar "Diğer" sekmesinde.
 */
export function ClassPicker({ classes, active, onPick }: { classes: ConductClass[]; active: string | null; onPick: (id: string) => void }) {
  const levelOf = (c: ConductClass) => {
    const g = gradeOf(c.name);
    return g === null ? 'other' : String(g);
  };
  const levels = [...new Set(classes.map(levelOf))];
  const activeLevel = classes.find((c) => c.id === active);
  const [level, setLevel] = useState<string>(activeLevel ? levelOf(activeLevel) : (levels[0] ?? 'other'));
  // Seçili sınıf dışarıdan değişirse (ör. hatırlanan sınıf yüklenince) düzey sekmesi de ona geçer
  useEffect(() => {
    if (activeLevel) setLevel(levelOf(activeLevel));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  const shown = classes.filter((c) => levelOf(c) === level);
  return (
    <div className="space-y-2.5">
      {levels.length > 1 && (
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            value={level}
            onChange={(v) => {
              setLevel(v);
              const first = classes.find((c) => levelOf(c) === v && c.students > 0) ?? classes.find((c) => levelOf(c) === v);
              if (first) onPick(first.id);
            }}
            options={levels.map((l) => ({ value: l, label: l === 'other' ? 'Diğer' : `${l}. sınıflar` }))}
          />
          <span className="text-sm font-semibold text-slate-500">{shown.length} şube</span>
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {shown.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => onPick(c.id)}
            className={clsx(
              'h-9 rounded-full px-4 text-sm font-bold transition',
              c.id === active ? 'bg-brand-600 text-white' : 'bg-surface text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100',
            )}
          >
            {classLabel(c.name)}
            <span className="ml-1.5 text-xs opacity-60">{c.students}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function ConductStudents() {
  const { schoolId } = useAuth();
  const path = useSchoolPath('conduct');
  const [month, setMonth] = useState(thisMonth());
  const [open, setOpen] = useState<string | null>(null);
  const classes = useQuery({ queryKey: [schoolId, 'conduct', 'classes'], queryFn: () => api<ConductClass[]>(`${path}/classes`) });
  const [active, setClassIdRaw] = useConductClass(schoolId, classes.data);
  // Birkaç öğrenci ya da bütün sınıf seçilip birlikte puan verilir (mobildeki gibi)
  const [selected, setSelected] = useState<string[]>([]);
  const [bulk, setBulk] = useState(false);
  const setClassId = (id: string) => {
    setClassIdRaw(id);
    setSelected([]);
  };
  const screen = useQuery({
    queryKey: [schoolId, 'conduct', 'class', active, month],
    queryFn: () => api<ClassScreen>(`${path}/classes/${active}/students?month=${month}`),
    enabled: Boolean(active),
  });
  const s = screen.data;
  const activeStudents = (s?.students ?? []).filter((x) => !isPassive(x));
  return (
    <>
      <PageHeader
        title="Öğrenci Gözlemleri"
        description="Öğretmenlerin mobil uygulamadan verdiği artı ve eksiler. Bir öğrenciye tıklayınca kartı açılır. Bu sayfayı idare ve rehber öğretmenler görür; veliler ve pano görmez."
        actions={<MonthInput value={month} onChange={setMonth} />}
      />
      {classes.isLoading ? (
        <Spinner />
      ) : !classes.data?.length ? (
        <Card>
          <EmptyState icon={<ClipboardCheck className="size-6" />} title="Sınıf yok" description="Önce Öğrenciler sayfasından öğrencileri sınıflarıyla birlikte ekleyin." />
        </Card>
      ) : (
        <div className="space-y-4">
          <ClassPicker classes={classes.data} active={active} onPick={setClassId} />
          <Card>
            {!s ? (
              <Spinner />
            ) : !s.students.length ? (
              <EmptyState icon={<ClipboardCheck className="size-6" />} title="Bu sınıfta öğrenci yok" />
            ) : (
              <>
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-3">
                <Button
                  size="sm"
                  icon={<Users className="size-4" />}
                  onClick={() => {
                    setSelected(activeStudents.map((x) => x.id));
                    setBulk(true);
                  }}
                >
                  Tüm sınıfa puan ver
                </Button>
                <span className="text-sm text-slate-500">
                  {selected.length
                    ? `${selected.length} öğrenci seçili`
                    : 'Birkaç öğrenciye birlikte puan vermek için soldaki kutuları işaretleyin.'}
                </span>
                {selected.length > 0 && (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => setSelected([])}>
                      Seçimi temizle
                    </Button>
                    <Button size="sm" className="ml-auto" onClick={() => setBulk(true)}>
                      {selected.length} öğrenciye puan ver
                    </Button>
                  </>
                )}
              </div>
              <Table
                head={[
                  <input
                    key="all"
                    type="checkbox"
                    aria-label="Bütün sınıfı seç"
                    className="size-4 accent-ink"
                    checked={selected.length > 0 && selected.length === activeStudents.length}
                    ref={(el) => {
                      if (el) el.indeterminate = selected.length > 0 && selected.length < activeStudents.length;
                    }}
                    onChange={(e) => setSelected(e.target.checked ? activeStudents.map((x) => x.id) : [])}
                  />,
                  'Okul no',
                  'Ad soyad',
                  'Artı',
                  'Eksi',
                  'Net',
                  '',
                ]}
              >
                {s.students.map((st) => {
                  const off = isPassive(st);
                  return (
                  <tr key={st.id} className={clsx('cursor-pointer hover:bg-slate-50', selected.includes(st.id) && 'bg-slate-50', off && 'opacity-45')} onClick={() => setOpen(st.id)}>
                    <td className="w-10 py-3 pl-5 align-middle" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`${st.fullName} seç`}
                        className="size-4 accent-ink"
                        disabled={off}
                        checked={selected.includes(st.id)}
                        onChange={() => setSelected((cur) => (cur.includes(st.id) ? cur.filter((x) => x !== st.id) : [...cur, st.id]))}
                      />
                    </td>
                    <Td className="font-semibold text-slate-500 tabular-nums">{st.schoolNo}</Td>
                    <Td>
                      <span className="flex items-center gap-3 font-bold text-ink">
                        <Avatar name={st.fullName} size="size-8" />
                        {st.fullName}
                        {st.status === 'absent' ? (
                          <Badge tone="amber">Sürekli devamsız</Badge>
                        ) : st.hidden ? (
                          <Badge tone="slate">Listemden çıkarıldı</Badge>
                        ) : null}
                      </span>
                    </Td>
                    <Td className="font-semibold text-emerald-700 tabular-nums">{st.plus ? `+${st.plus}` : '—'}</Td>
                    <Td className="font-semibold text-rose-700 tabular-nums">{st.minus ? `−${st.minus}` : '—'}</Td>
                    <Td>
                      <NetPill n={st.net} />
                    </Td>
                    <Td className="text-right">
                      <ArrowUpRight className="ml-auto size-4 text-slate-400" />
                    </Td>
                  </tr>
                  );
                })}
              </Table>
              </>
            )}
          </Card>
        </div>
      )}
      {bulk && s && (
        <BulkGive
          names={s.students.filter((x) => selected.includes(x.id)).map((x) => x.fullName)}
          studentIds={selected}
          className={s.class.name}
          criteria={s.criteria}
          onClose={() => setBulk(false)}
          onDone={() => {
            setBulk(false);
            setSelected([]);
          }}
        />
      )}
      <StudentCard studentId={open} month={month} criteria={s?.criteria ?? []} onClose={() => setOpen(null)} />
    </>
  );
}
