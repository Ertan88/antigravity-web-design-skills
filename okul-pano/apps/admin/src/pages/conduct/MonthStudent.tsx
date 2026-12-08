import { classLabel } from '../../lib/classLabel.ts';
import { CONDUCT_MIN_TEACHERS, CONDUCT_TEACHER_CAP, SCHOOL_LEVELS } from '@okulpano/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Star, Undo2 } from '../../components/icons.tsx';
import { useState } from 'react';
import { useToast } from '../../components/Toast.tsx';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  IconButton,
  Input,
  Modal,
  PageHeader,
  Segmented,
  Select,
  Spinner,
  Textarea,
} from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { useSchoolPath } from '../../lib/data.ts';
import { type ConductClass, type Candidates, thisMonth, monthLabel, MonthInput, Avatar } from './shared.tsx';
import { StudentCard } from './StudentCard.tsx';

/* ---------- Ayın Öğrencisi ---------- */

export function MonthStudent() {
  const { schoolId, can } = useAuth();
  const path = useSchoolPath('conduct');
  const qc = useQueryClient();
  const toast = useToast();
  const [month, setMonth] = useState(thisMonth());
  const [scope, setScope] = useState<'school' | 'level' | 'class'>('school');
  const [key, setKey] = useState('');
  const [choosing, setChoosing] = useState<Candidates['candidates'][number] | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const classes = useQuery({ queryKey: [schoolId, 'conduct', 'classes'], queryFn: () => api<ConductClass[]>(`${path}/classes`) });
  const levels = [...new Set((classes.data ?? []).map((c) => c.level))];
  const effectiveKey = scope === 'school' ? '' : key || (scope === 'level' ? (levels[0] ?? '') : (classes.data?.[0]?.id ?? ''));
  const data = useQuery({
    queryKey: [schoolId, 'conduct', 'candidates', month, scope, effectiveKey],
    queryFn: () => api<Candidates>(`${path}/awards/candidates?month=${month}&scope=${scope}&key=${encodeURIComponent(effectiveKey)}`),
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: [schoolId] });
  const choose = useMutation({
    mutationFn: () => api(`${path}/awards`, { method: 'POST', body: { month, studentId: choosing!.studentId, title: title || null, description: description || null } }),
    onSuccess: () => {
      toast.success(`${choosing!.student.fullName} ayın öğrencisi seçildi; panoda Başarılar'da görünür`);
      setChoosing(null);
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const undo = useMutation({
    mutationFn: (id: string) => api(`${path}/awards/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Seçim geri alındı; panodan da kaldırıldı');
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const d = data.data;
  const manager = can('conduct.manage');

  return (
    <>
      <PageHeader
        title={`Ayın Öğrencisi · ${monthLabel(month)}`}
        description={
          manager
            ? 'Öğretmenlerin gözlem kayıtlarından ilk 5 öneri. Seçtiğiniz öğrenci panoya yalnızca adı ve sınıfıyla “Ayın öğrencisi” olarak çıkar; puanlar ve sıralama hiçbir zaman panoda görünmez.'
            : 'Öğretmenlerin gözlem kayıtlarından ilk 5 öneri. Ayın öğrencisini idare seçer; panoya yalnızca adı ve sınıfıyla çıkar, puanlar ve sıralama panoda görünmez.'
        }
      />
      {/* Araç satırı: kapsam, (gerekirse) sınıf/düzey ve ay tek satırda; satırda yer olduğu için sekme değişince kayma olmaz */}
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <Segmented
          value={scope}
          onChange={(v) => {
            setScope(v);
            setKey('');
          }}
          // Düzey yalnızca okulda birden çok düzey varsa (ör. ilkokul ve ortaokul aynı binada); düzey sınıf adından anlaşılır
          options={[
            { value: 'school', label: 'Okul' },
            ...(levels.length > 1 ? [{ value: 'level' as const, label: 'Düzey' }] : []),
            { value: 'class', label: 'Sınıf' },
          ]}
        />
        {scope === 'level' && (
          <div className="w-44 shrink-0">
          <Select value={effectiveKey} onChange={(e) => setKey(e.target.value)} aria-label="Düzey">
            {levels.map((l) => (
              <option key={l} value={l}>
                {SCHOOL_LEVELS[l]}
              </option>
            ))}
          </Select>
          </div>
        )}
        {scope === 'class' && (
          <div className="w-44 shrink-0">
          <Select value={effectiveKey} onChange={(e) => setKey(e.target.value)} aria-label="Sınıf">
            {(classes.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {classLabel(c.name)}
              </option>
            ))}
          </Select>
          </div>
        )}
        <div className="ml-auto">
          <MonthInput value={month} onChange={setMonth} />
        </div>
      </div>
      {!d ? (
        <Spinner />
      ) : (
        <div className="space-y-5">
          {d.awards.length > 0 && (
            <Card className="p-5">
              <div className="mb-3 text-lg font-extrabold tracking-tight">Bu ay seçilenler</div>
              <div className="flex flex-wrap gap-2">
                {d.awards.map((a) => (
                  <span key={a.id} className="inline-flex items-center gap-2 rounded-full bg-tile-sun py-1.5 pr-1.5 pl-3 text-sm font-bold text-tile-sun-ink">
                    <Star className="size-4" />
                    {a.fullName}
                    <span className="opacity-60">{a.className}</span>
                    {manager && (
                      <IconButton label="Seçimi geri al" className="size-7 hover:bg-white/50" onClick={() => undo.mutate(a.id)}>
                        <Undo2 className="size-3.5" />
                      </IconButton>
                    )}
                  </span>
                ))}
              </div>
            </Card>
          )}
          {!d.candidates.length ? (
            <Card>
              <EmptyState
                icon={<Star className="size-6" />}
                title="Bu ay için öneri yok"
                description={`Öneriye girmek için öğrencinin bu ay en az ${CONDUCT_MIN_TEACHERS} farklı öğretmenden artı almış olması gerekir.`}
              />
            </Card>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {d.candidates.map((c, i) => {
                const first = i === 0;
                const chosen = d.awards.some((a) => a.studentId === c.studentId);
                const earlier = c.awardedIn.filter((m) => m !== d.month);
                return (
                  <div key={c.studentId} className={clsx('flex flex-col rounded-3xl p-4', first ? 'bg-tile-dark text-white' : 'bg-surface ring-1 ring-slate-200')}>
                    <div className="text-xs font-extrabold opacity-60">{i + 1}. ÖNERİ</div>
                    <button type="button" className="mt-3 flex items-center gap-3 text-left" onClick={() => setOpen(c.studentId)}>
                      <Avatar name={c.student.fullName} size="size-11" />
                      <span className="min-w-0">
                        <span className="block truncate font-extrabold">{c.student.fullName}</span>
                        <span className="text-xs font-semibold opacity-60">
                          {c.student.className ? classLabel(c.student.className) : 'Sınıfsız'} · No {c.student.schoolNo}
                        </span>
                      </span>
                    </button>
                    <div className="mt-3 flex flex-wrap gap-1.5 text-2xs font-extrabold">
                      <span className={clsx('rounded-lg px-2 py-0.5', first ? 'bg-white/10 text-emerald-300' : 'bg-tile-mint text-tile-mint-ink')}>
                        +{c.plus} / −{c.minus}
                      </span>
                      <span className={clsx('rounded-lg px-2 py-0.5', first ? 'bg-white/10' : 'bg-slate-100 text-slate-600')}>dengeli puan {c.balanced}</span>
                    </div>
                    <div className="mt-2 text-xs font-semibold opacity-70">
                      {c.teachers} öğretmen{c.topLabel ? ` · en çok: ${c.topLabel}` : ''}
                    </div>
                    {earlier.length > 0 && <div className="mt-1 text-xs font-semibold opacity-70">Daha önce seçildi: {earlier.map(monthLabel).join(', ')}</div>}
                    <div className="mt-auto pt-4">
                      {chosen ? (
                        <Badge tone="green">Seçildi</Badge>
                      ) : manager ? (
                        <button
                          type="button"
                          onClick={() => {
                            setChoosing(c);
                            setTitle('');
                            setDescription('');
                          }}
                          className={clsx('h-9 w-full rounded-full text-xs font-extrabold whitespace-nowrap', first ? 'bg-tile-sun text-tile-sun-ink' : 'bg-slate-100 hover:bg-slate-200')}
                        >
                          Seç · panoya gönder
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <Alert tone="blue">
            Sıralama dengelidir: bir öğretmenin bir öğrenciye etkisi en fazla ±{CONDUCT_TEACHER_CAP} sayılır ve öneriye girmek için en az {CONDUCT_MIN_TEACHERS} farklı öğretmenden artı gerekir. Böylece tek bir
            öğretmenin puanları sıralamayı belirleyemez.
          </Alert>
        </div>
      )}
      <Modal
        open={Boolean(choosing)}
        onClose={() => setChoosing(null)}
        title="Ayın öğrencisi seçilsin mi?"
        description={choosing ? `${choosing.student.fullName} · ${classLabel(choosing.student.className)}` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setChoosing(null)}>
              Vazgeç
            </Button>
            <Button loading={choose.isPending} icon={<Star className="size-4" />} onClick={() => choose.mutate()}>
              Seç ve panoya gönder
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Başlık" help={`Boş bırakılırsa “${monthLabel(month)} ayının öğrencisi” yazılır.`}>
            {(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder={`${monthLabel(month)} ayının öğrencisi`} />}
          </Field>
          <Field label="Açıklama (isteğe bağlı)">
            {(id) => <Textarea id={id} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} placeholder="Ör. Derslere katılımı ve arkadaşlarına yardımseverliği için" />}
          </Field>
          <p className="text-xs text-slate-500">Panoda bir ay boyunca Başarılar kartında ve duyuru alanında görünür. Fotoğraf eklemek ya da süresini değiştirmek için Başarılar sayfasını kullanın.</p>
        </div>
      </Modal>
      <StudentCard studentId={open} month={month} criteria={[]} onClose={() => setOpen(null)} />
    </>
  );
}
