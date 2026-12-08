import { errorText, mondayOf, MONTH_NAMES, trDate } from '@okulpano/shared';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { openChoice } from './confirm.tsx';
import { printPdf, sharePdf } from './download.ts';
import { useSchoolPath } from './auth.tsx';
import { useSchoolQuery } from './data.ts';
import { Sheet, SheetScroll } from './sheet.tsx';
import { Text } from './text.tsx';
import { colors, font } from './theme.ts';
import { userStorage } from './storage.ts';
import { Button, Chip, Icon, Loading, Segmented, T, ToggleRow } from './ui.tsx';

/*
 * İşletmelerde mesleki eğitim formları (mobil): görev günü seçimi ve form yazdırma sayfası. PDF sunucuda hazırlanır;
 * aylık formlarda kâğıt seçilir (bir A4'e iki A5, tek A4, tek A5). Telefonda paylaşım menüsüyle kaydedilir ya da
 * yazdırılır. Kâğıt ve rapor seçenekleri bu telefonda hatırlanır.
 */

type Paper = 'a5x2' | 'a4' | 'a5';
type TopicMode = 'auto' | 'pick' | 'none';
interface FormPrefs {
  paper: Paper;
  fill: boolean;
  topicMode: TopicMode;
  topics: number[];
}
const PREFS_KEY = 'okulpano.internshipFormPrefs';
const DEFAULT_PREFS: FormPrefs = { paper: 'a5x2', fill: true, topicMode: 'auto', topics: [] };

export const VISIT_DAYS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma'];
const VISIT_SHORT = ['Pt', 'Sa', 'Ça', 'Pe', 'Cu'];
const MONTHS = MONTH_NAMES;

/** Görev günü: haftada bir gün; seçili güne yeniden dokununca kalkar */
export function VisitDayPicker({ value, editable, onChange }: { value: number | null; editable: boolean; onChange: (v: number | null) => void }) {
  return (
    <View style={{ flexDirection: 'row', gap: 6 }} accessibilityRole="radiogroup" accessibilityLabel="Görev günü">
      {VISIT_SHORT.map((d, i) => {
        const on = value === i + 1;
        return (
          <Pressable
            key={d}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled: !editable }}
            accessibilityLabel={VISIT_DAYS[i]}
            disabled={!editable}
            onPress={() => onChange(on ? null : i + 1)}
            style={{
              width: 40,
              height: 34,
              borderRadius: 10,
              borderWidth: 1,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: on ? colors.primary : colors.card,
              borderColor: on ? colors.primary : colors.borderStrong,
            }}
          >
            <Text style={{ fontSize: font.sm, fontWeight: '800', color: on ? colors.onPrimary : editable ? colors.muted : colors.subtle }}>{d}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

type FormType = 'daily' | 'attendance' | 'report';

interface FormItem {
  id: string;
  name: string;
  coordinatorName: string | null;
  /** İşletme adına imzalayan (işletme kaydındaki seçim) */
  signerName?: string | null;
  signerRole?: 'contact' | 'trainer';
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


const TITLES: Record<FormType, string> = {
  daily: 'Günlük rehberlik formu',
  attendance: 'Aylık devam-devamsızlık çizelgesi',
  report: 'Aylık rehberlik raporu',
};

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const localToday = () => {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
};
const addMonths = (month: string, n: number) => {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
const dayMonth = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

/** Formlar: tür, hafta ya da ay, işletmeler; PDF yazdırılır ya da paylaşım menüsüyle kaydedilir */
export function FormsSheet({ onClose }: { onClose: () => void }) {
  const path = useSchoolPath('internship');
  const [type, setType] = useState<FormType>('daily');
  const [week, setWeek] = useState(() => mondayOf(localToday()));
  const [month, setMonth] = useState(() => localToday().slice(0, 7));
  const daily = type === 'daily';
  const attendance = type === 'attendance';
  const q = useSchoolQuery<{
    items: FormItem[];
    monthOpen?: boolean;
    today?: string;
    settings: { programName: string; district: string; province: string; managerName?: string; coordinatorSign?: boolean; topics?: string[]; rowsPerForm?: number };
  }>(
    `internship/forms?type=${type}&${daily ? `week=${week}` : `month=${month}`}`,
  );
  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  // Devam çizelgesi görev gününe bağlı değildir: öğrencisi olan her işletme
  const usable = (b: FormItem) => (daily ? Boolean(b.date) : attendance ? b.students > 0 : Boolean(b.dates?.length));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  useEffect(() => {
    setPicked(new Set(items.filter((b) => usable(b) && !b.holiday).map((b) => b.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);
  // İdare: önce kendi işletmeleri, "Bütün işletmeler" ile hepsi. Öğretmen ve alan şefine sunucu yalnızca kendi
  // işletmelerini gönderir.
  const [view, setView] = useState<'mine' | 'all' | null>(null);
  const mineCount = items.filter((b) => usable(b) && b.mine).length;
  const allCount = items.filter(usable).length;
  const toggle = mineCount > 0 && mineCount < allCount;
  const scopeView = toggle ? (view ?? 'mine') : 'all';
  const shown = items.filter((b) => usable(b) && (scopeView === 'all' || b.mine)).sort((a, b) => (daily ? (a.date ?? '').localeCompare(b.date ?? '') : 0));
  const noDay = attendance ? 0 : items.filter((b) => !b.visitWeekday).length;
  const settings = q.data?.settings;
  const placeMissing = type === 'report' && settings && (!settings.province || !settings.district);
  const chosen = shown.filter((b) => picked.has(b.id));
  const perForm = settings?.rowsPerForm ?? 8;
  const formCount = type === 'attendance' ? chosen.reduce((n, b) => n + Math.max(1, Math.ceil(b.students / perForm)), 0) : chosen.length;
  const [prefs, setPrefsState] = useState<FormPrefs>(DEFAULT_PREFS);
  useEffect(() => {
    void userStorage
      .get(PREFS_KEY)
      .then((raw) => raw && setPrefsState({ ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<FormPrefs>) }))
      .catch(() => undefined);
  }, []);
  const setPrefs = (p: Partial<FormPrefs>) =>
    setPrefsState((old) => {
      const next = { ...old, ...p };
      void userStorage.set(PREFS_KEY, JSON.stringify(next)).catch(() => undefined);
      return next;
    });
  const topics = settings?.topics ?? [];
  const pickedTopics = prefs.topics.filter((i) => i < topics.length);
  const [busy, setBusy] = useState<'print' | 'share' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (mode: 'print' | 'share') => {
    // Devam çizelgesinde boş kalacak günler: kontrol edilmemişler ve ay bitmediyse bugünden sonrası
    if (attendance) {
      const halves = chosen.reduce((n, b) => n + (b.unchecked?.halves ?? 0), 0);
      const open = Boolean(q.data?.monthOpen);
      if (halves || open) {
        const days = String(halves / 2).replace('.', ',');
        const lines = [
          halves ? `${chosen.filter((b) => b.unchecked).length} işletmede ${days} gün kontrol edilmedi; bu günler çizelgede boş kalır.` : null,
          open && q.data?.today ? `Ay henüz bitmedi: ${dayMonth(q.data.today)} sonrası boş kalır.` : null,
        ].filter(Boolean);
        const c = await openChoice({
          title: 'Çizelgede boş günler kalacak',
          message: lines.join(' '),
          tone: 'warning',
          cancelLabel: 'Vazgeç',
          choices: [
            ...(halves ? [{ value: 'go' as const, label: "İşletmede Devam'a git", kind: 'secondary' as const }] : []),
            { value: 'print' as const, label: 'Yine de yazdır', kind: 'primary' as const },
          ],
        });
        if (c === 'go') {
          onClose();
          router.push('/isletme-devam');
          return;
        }
        if (c !== 'print') return;
      }
    }
    setBusy(mode);
    setError(null);
    try {
      const period = daily ? `week=${week}` : `month=${month}`;
      const label = daily ? `Günlük Rehberlik Formu ${trDate(week)}` : `${type === 'attendance' ? 'Aylık Devam Çizelgesi' : 'Aylık Rehberlik Raporu'} ${monthName(month)}`;
      const options =
        `&paper=${prefs.paper}` +
          (type === 'report'
            ? `&fill=${prefs.fill ? 1 : 0}&topics=${prefs.topicMode === 'pick' ? (pickedTopics.length ? pickedTopics.join(',') : 'none') : prefs.topicMode}`
            : '');
      const url = `${path}/forms.pdf?type=${type}&${period}&ids=${chosen.map((b) => b.id).join(',')}${options}`;
      if (mode === 'print') await printPdf(url);
      else await sharePdf(url, `${label}.pdf`);
    } catch (e) {
      setError(errorText(e, 'PDF hazırlanamadı'));
    } finally {
      setBusy(null);
    }
  };

  const fri = addDays(week, 4);
  const period = daily ? (week.slice(5, 7) === fri.slice(5, 7) ? `${Number(week.slice(8, 10))}–${dayMonth(fri)}` : `${dayMonth(week)} – ${dayMonth(fri)}`) : monthName(month);

  return (
    <Sheet open onClose={onClose}>
      <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>Formlar</Text>
      <T size={font.sm} color={colors.faint} style={{ marginTop: 2, marginBottom: 10 }}>
        Kâğıt seçilir: bir A4'e iki A5 form, tek A4 ya da tek A5. Yazdırırken ölçeği “Gerçek boyut” (%100) seçin.
      </T>
      <Segmented
        options={[
          { value: 'daily', label: 'Günlük' },
          { value: 'attendance', label: 'Devam' },
          { value: 'report', label: 'Rehberlik' },
        ]}
        value={type}
        onChange={setType}
      />
      <Text style={{ fontSize: font.md, fontWeight: '700', color: colors.muted, marginTop: 8 }}>{TITLES[type]}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 }}>
        <Button variant="secondary" size="sm" icon="chevron-back" accessibilityLabel={daily ? 'Önceki hafta' : 'Önceki ay'} onPress={() => (daily ? setWeek(addDays(week, -7)) : setMonth(addMonths(month, -1)))} />
        <Text style={{ flex: 1, textAlign: 'center', fontSize: font.base, fontWeight: '800', color: colors.ink }}>{period}</Text>
        <Button variant="secondary" size="sm" icon="chevron-forward" accessibilityLabel={daily ? 'Sonraki hafta' : 'Sonraki ay'} onPress={() => (daily ? setWeek(addDays(week, 7)) : setMonth(addMonths(month, 1)))} />
      </View>
      {toggle && (
        <View style={{ marginTop: 10 }}>
          <Segmented<'mine' | 'all'>
            value={scopeView}
            onChange={setView}
            options={[
              { value: 'mine', label: `Benim · ${mineCount}` },
              { value: 'all', label: `Bütünü · ${allCount}` },
            ]}
          />
        </View>
      )}
      <SheetScroll style={{ maxHeight: 340, marginTop: 10 }} contentContainerStyle={{ gap: 8 }}>
        {!q.data ? (
          <Loading />
        ) : !shown.length ? (
          <T size={font.md} color={colors.muted}>
            {items.length ? (daily ? 'Bu hafta görev günü olan işletme yok.' : 'Bu ayda görev tarihi olan işletme yok.') : 'Henüz işletme yok.'}
          </T>
        ) : (
          shown.map((b) => {
            const on = picked.has(b.id);
            return (
              <Pressable
                key={b.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                onPress={() =>
                  setPicked((s) => {
                    const n = new Set(s);
                    if (on) n.delete(b.id);
                    else n.add(b.id);
                    return n;
                  })
                }
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  padding: 12,
                  borderRadius: 14,
                  borderWidth: 1,
                  borderColor: b.holiday ? colors.danger : colors.borderStrong,
                  backgroundColor: colors.card,
                }}
              >
                <View
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 7,
                    borderWidth: 1.5,
                    borderColor: on ? colors.primary : colors.borderStrong,
                    backgroundColor: on ? colors.primary : 'transparent',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {on && <Icon name="checkmark" size={15} color={colors.onPrimary} strokeWidth={3} />}
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  {daily && b.date && (
                    <Text style={{ fontSize: font.sm, fontWeight: '800', color: colors.muted }}>
                      {VISIT_DAYS[(b.visitWeekday ?? 1) - 1]} {trDate(b.date)}
                    </Text>
                  )}
                  <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.ink }} numberOfLines={1}>
                    {b.name}
                  </Text>
                  <T size={font.sm} color={colors.faint}>
                    {b.coordinatorName ?? 'Koordinatör seçilmedi'} · {b.students} öğrenci
                  </T>
                  {attendance && b.unchecked && (
                    <T size={font.sm} weight="700" color={colors.warning}>
                      {b.unchecked.students} öğrencide {b.unchecked.halves} yarım gün kontrol edilmedi
                    </T>
                  )}
                  {type === 'report' && b.dates && (
                    <T size={font.sm} color={colors.faint}>
                      Görev tarihleri: {b.dates.map((d) => Number(d.slice(8, 10))).join(', ')} {MONTHS[Number(month.slice(5, 7)) - 1]}
                    </T>
                  )}
                  {b.holiday && (
                    <T size={font.sm} weight="700" color={colors.danger}>
                      Tatil: {b.holiday}
                    </T>
                  )}
                </View>
              </Pressable>
            );
          })
        )}
        {attendance && q.data?.monthOpen && q.data.today && (
          <T size={font.sm} weight="700" color={colors.warning}>
            Ay henüz bitmedi: {dayMonth(q.data.today)} sonrası çizelgede boş kalır.
          </T>
        )}
        {placeMissing && (
          <T size={font.sm} weight="700" color={colors.warning}>
            Genel ayarlar › Okul bölümünde il ve ilçe girilmemiş; raporda boş kalır.
          </T>
        )}
        {noDay > 0 && (
          <T size={font.sm} color={colors.faint}>
            Görev günü seçilmemiş {noDay} işletme listede yok. Görev günü işletmenin kartından seçilir.
          </T>
        )}
        {attendance && (
          <T size={font.sm} color={colors.faint}>
            Aynı işletmenin öğrencileri alt alta yazılır; bir çizelgeye {perForm} öğrenci sığar.
          </T>
        )}
        {settings && (
          <View style={{ gap: 8, marginTop: 4, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border }}>
            <T size={font.md} weight="700" color={colors.muted}>
              Kâğıt
            </T>
            <Segmented<Paper>
              value={prefs.paper}
              onChange={(paper) => setPrefs({ paper })}
              options={[
                { value: 'a5x2', label: "A4'e iki" },
                { value: 'a4', label: 'Tek A4' },
                { value: 'a5', label: 'Tek A5' },
              ]}
            />
            {type === 'report' && (
              <>
                <ToggleRow
                  label="Değerlendirme sütununu doldur"
                  description="Ayarlardaki cevaplar yazılır (ör. A-10 ve B-4 HAYIR, C-5 ve D boş, diğerleri EVET)."
                  value={prefs.fill}
                  onChange={(fill) => setPrefs({ fill })}
                />
                {prefs.fill && (
                  <>
                    <T size={font.md} weight="700" color={colors.muted}>
                      Rehberlik konuları (B-3)
                    </T>
                    <Segmented<TopicMode>
                      value={prefs.topicMode}
                      onChange={(topicMode) => setPrefs({ topicMode })}
                      options={[
                        { value: 'auto', label: 'Otomatik' },
                        { value: 'pick', label: 'Seçerek' },
                        { value: 'none', label: 'Boş' },
                      ]}
                    />
                    <T size={font.sm} color={colors.faint}>
                      {prefs.topicMode === 'auto'
                        ? 'Her işletmeye listeden iki konu yazılır; işletmeden işletmeye ve aydan aya değişir.'
                        : prefs.topicMode === 'pick'
                          ? 'Seçtiğiniz konular bütün işletmelerin raporuna yazılır.'
                          : 'Koordinatör konuları elle yazar.'}
                    </T>
                    {prefs.topicMode === 'pick' && (
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        {topics.map((t, i) => (
                          <Chip
                            key={t}
                            label={t}
                            selected={pickedTopics.includes(i)}
                            onPress={() =>
                              setPrefs({ topics: pickedTopics.includes(i) ? pickedTopics.filter((x) => x !== i) : [...pickedTopics, i].sort((a, b) => a - b) })
                            }
                          />
                        ))}
                      </View>
                    )}
                  </>
                )}
              </>
            )}
            <View style={{ gap: 3 }}>
              <T size={font.sm} weight="700" color={colors.muted}>
                İmzalayanlar
              </T>
              {signerLines(type, chosen, settings).map(([who, names]) => (
                <T key={who} size={font.sm} color={colors.faint}>
                  <Text style={{ fontWeight: '700', color: colors.muted }}>{who}: </Text>
                  {names.join(' · ')}
                </T>
              ))}
              <T size={font.sm} color={colors.faint}>
                Genel ayarlar › Mesleki eğitim ve işletmenin kaydından (Düzenle › Formları işletme adına imzalayan) değiştirilir; her yazdırmada yeniden seçilmez.
              </T>
            </View>
          </View>
        )}
      </SheetScroll>
      {error && (
        <T size={font.md} color={colors.danger} style={{ marginTop: 8 }}>
          {error}
        </T>
      )}
      <View style={{ marginTop: 12 }}>
        {formCount ? (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button variant="secondary" icon="share-outline" loading={busy === 'share'} disabled={Boolean(busy)} onPress={() => void run('share')} style={{ flex: 1 }}>
              PDF kaydet
            </Button>
            <Button icon="print-outline" loading={busy === 'print'} disabled={Boolean(busy)} onPress={() => void run('print')} style={{ flex: 1 }}>
              Yazdır
            </Button>
          </View>
        ) : (
          <Button disabled>Seçili form yok</Button>
        )}
      </View>
    </Sheet>
  );
}

/** İmzalayanlar adlarıyla: işletme tarafı her işletmenin kaydından, koordinatör işletmenin koordinatörü */
function signerLines(type: FormType, chosen: FormItem[], settings: { managerName?: string; coordinatorSign?: boolean }): [string, string[]][] {
  const role = (r?: 'contact' | 'trainer') => (r === 'trainer' ? 'usta öğretici' : 'yetkili');
  const business = chosen.map((b) => `${chosen.length > 1 ? `${b.name}: ` : ''}${b.signerName ? `${b.signerName} (${role(b.signerRole)})` : 'ad girilmemiş'}`);
  const coordinators = [...new Set(chosen.map((b) => b.coordinatorName ?? 'seçilmedi'))];
  const manager = settings.managerName || 'koordinatör müdür yardımcısı seçilmedi';
  return [
    ['İşletme', business.length ? business : ['işletme seçilmedi']],
    ...(type === 'attendance' && settings.coordinatorSign === false ? [] : [['Koordinatör öğretmen', coordinators.length ? coordinators : ['işletme seçilmedi']] as [string, string[]]]),
    ...(type === 'attendance' ? [['İncelendi', [manager]] as [string, string[]]] : type === 'daily' ? [['Koordinatör müdür yardımcısı', [manager]] as [string, string[]]] : []),
  ];
}
