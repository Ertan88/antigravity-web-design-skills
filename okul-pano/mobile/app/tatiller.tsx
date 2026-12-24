import { isLessonFree, SUMMER_BREAK } from '@okulpano/shared/academicCalendar';
import { errorText } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { View } from 'react-native';
import { api } from '../src/api.ts';
import { useAuth, useSchoolPath } from '../src/auth.tsx';
import { useSchoolQuery, useUpcomingHolidays, type HolidayList } from '../src/data.ts';
import { RangeCalendar } from '../src/rangeCalendar.tsx';
import { Sheet, SheetScroll } from '../src/sheet.tsx';
import { addDays, dateSpan, dayTitle, fullDate, localIso } from '../src/day.ts';
import { Text } from '../src/text.tsx';
import { colors, radius, tiles, font } from '../src/theme.ts';
import { Badge, Button, Card, Chip, confirm, DeleteIconButton, EditIconButton, Empty, ErrorNote, Field, Loading, Screen, SectionTitle, T, ToggleRow } from '../src/ui.tsx';

type Entry =
  // manual: idarenin elle eklediği tatil. Yalnızca bu "Okul" etiketiyle görünür, düzenlenir ve silinir; resmî tatil,
  // çalışma takvimi ve Excel'den tanınan tatiller etiketsiz ve salt okunurdur
  | { kind: 'holiday'; name: string; start: string; end: string; source: HolidayList['holidays'][number]['source']; manual: boolean; ids: string[] }
  | { kind: 'half'; name: string; start: string }
  | { kind: 'bridge'; near: string; start: string };

/** "Kurban Bayramı 2. Gün" → "Kurban Bayramı": aynı tatilin ardışık günleri tek satırda */
const groupName = (name: string) => name.replace(/ \d+\. Gün$/, '');

function group(list: HolidayList['holidays']) {
  const out: Extract<Entry, { kind: 'holiday' }>[] = [];
  for (const h of list) {
    // Yaz tatili listede gösterilmez (ders yılı bitince bütün yaz tatildir; günler hesapta tatil sayılmaya devam eder)
    if (h.name === SUMMER_BREAK || isLessonFree(h.name)) continue;
    const last = out[out.length - 1];
    const manual = Boolean(h.manual);
    if (last && last.source === h.source && last.manual === manual && groupName(last.name) === groupName(h.name) && addDays(last.end, 1) === h.date) {
      last.end = h.date;
      last.name = groupName(h.name);
      if (h.id && manual) last.ids.push(h.id);
    } else out.push({ kind: 'holiday', name: h.name, start: h.date, end: h.date, source: h.source, manual, ids: h.id && manual ? [h.id] : [] });
  }
  return out;
}

const dayCount = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400_000) + 1;
/** Aralıktaki iş günleri (Pazartesi–Cuma) */
const workDays = (a: string, b: string) => {
  let n = 0;
  for (let d = a; d <= b; d = addDays(d, 1)) {
    const w = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (w !== 0 && w !== 6) n++;
  }
  return n;
};
const lengthText = (a: string, b: string) => {
  const all = dayCount(a, b);
  if (all === 1) return '1 gün';
  const work = workDays(a, b);
  return work && work !== all ? `${all} gün · ${work} iş günü` : `${all} gün`;
};
const monthKey = (iso: string) => iso.slice(0, 7);
const monthTitle = (iso: string) => dayTitle(`${iso.slice(0, 7)}-01`, { month: 'long', year: 'numeric' });
const weekdayShort = (iso: string) => dayTitle(iso, { weekday: 'short' }).toLocaleUpperCase('tr-TR');

/** Çalışma takvimi (A): sıradaki tatile geri sayım; altında aylara ayrılmış tatiller, arifeler ve olası köprü günleri */
export default function Tatiller() {
  const q = useUpcomingHolidays();
  const { can, school } = useAuth();
  const path = useSchoolPath('holidays');
  const qc = useQueryClient();
  const canEdit = can('duties.manage');
  // Pencere: null kapalı, 'new' yeni tatil, ya da düzenlenen tatil
  const [adding, setAdding] = useState<null | 'new' | Extract<Entry, { kind: 'holiday' }>>(null);
  const [done, setDone] = useState<{ ok: boolean; text: string } | null>(null);
  const today = localIso();
  // Son 30 günde okulun eklediği tatiller (ör. dün işlenen kar tatili): yanlışlıkla eklendiyse kaldırılabilsin
  const past = useSchoolQuery<HolidayList>(`holidays/upcoming?from=${addDays(today, -30)}&days=29`, { enabled: canEdit });
  const pastOwn = (past.data?.holidays ?? []).filter((h) => h.manual && h.date < today);
  const holidays = group([...pastOwn, ...(q.data?.holidays ?? []).filter((h) => !pastOwn.some((p) => p.date === h.date))]);
  const remove = async (e: Extract<Entry, { kind: 'holiday' }>) => {
    // Tek kayıt silme (KURALLAR 3.5): ortak onay penceresi
    const ok = await confirm(`${e.name} kaldırılsın mı?`, 'Bu günler yeniden ders günü sayılır; nöbet çizelgesi ve pano buna göre değişir. Öğretmenlere bildirim gitmez.', 'Kaldır');
    if (!ok) return;
    try {
      for (const id of e.ids) await api(`${path}/${id}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: [school?.id] });
      setDone({ ok: true, text: `${e.name} kaldırıldı.` });
    } catch (err) {
      setDone({ ok: false, text: errorText(err, 'Kaldırılamadı') });
    }
  };
  const entries: Entry[] = [
    ...holidays,
    ...(q.data?.halfDays ?? []).map((h): Entry => ({ kind: 'half', name: h.name, start: h.date })),
    ...(q.data?.bridges ?? []).map((b): Entry => ({ kind: 'bridge', near: b.near, start: b.date })),
  ].sort((a, b) => a.start.localeCompare(b.start));
  // Sıradaki tatil: devam eden ya da ilk gelecek tatil (arife ve köprü sayılmaz)
  const next = holidays.find((h) => h.end >= today);
  const months: { key: string; items: Entry[] }[] = [];
  for (const e of entries) {
    const k = monthKey(e.start);
    if (months[months.length - 1]?.key !== k) months.push({ key: k, items: [] });
    months[months.length - 1]!.items.push(e);
  }

  return (
    <Screen
      back
      title="Çalışma takvimi"
      refreshing={q.isRefetching}
      onRefresh={() => void q.refetch()}
      footer={
        can('duties.manage') ? (
          <Button icon="add" onPress={() => (setDone(null), setAdding('new'))}>
            Tatil ekle
          </Button>
        ) : undefined
      }
    >
      <ErrorNote error={q.error} />
      {done && (
        <Card style={{ backgroundColor: done.ok ? colors.successSoft : colors.dangerSoft }}>
          <T weight="700" color={colors.ink}>
            {done.text}
          </T>
        </Card>
      )}
      {q.isLoading ? (
        <Loading />
      ) : !entries.length ? (
        <Card>
          <Empty icon="sunny-outline" title="Yaklaşan tatil yok" />
        </Card>
      ) : (
        <>
          {next && <NextHoliday name={next.name} start={next.start} end={next.end} today={today} />}
          {months.map((m) => (
            <View key={m.key} style={{ gap: 6 }}>
              <SectionTitle>{monthTitle(m.key)}</SectionTitle>
              <Card style={{ paddingVertical: 4, paddingHorizontal: 10, gap: 0 }}>
                {m.items.map((e, i) => (
                  <Row
                    key={`${e.kind}-${e.start}`}
                    entry={e}
                    first={i === 0}
                    onEdit={canEdit && e.kind === 'holiday' && e.manual && e.ids.length ? () => (setDone(null), setAdding(e)) : undefined}
                    onRemove={canEdit && e.kind === 'holiday' && e.manual && e.ids.length ? () => void remove(e) : undefined}
                  />
                ))}
              </Card>
            </View>
          ))}
        </>
      )}
      {adding && (
        <Sheet open onClose={() => setAdding(null)}>
          <AddHoliday
            edit={adding === 'new' ? undefined : adding}
            onDone={(text) => {
              setAdding(null);
              setDone({ ok: true, text });
            }}
          />
        </Sheet>
      )}
    </Screen>
  );
}

const NAMES = ['Kar tatili', 'İdari izin'];

/**
 * Okulun tatili (ör. kar tatili): tarih aralığı, ad ve isteğe bağlı öğretmen bildirimi. Geçmiş günler de işlenebilir
 * (son 30 gün; kayıt ve istatistik için), bildirim yalnızca bugün ve sonrası için gider.
 */
function AddHoliday({ edit, onDone }: { edit?: Extract<Entry, { kind: 'holiday' }>; onDone: (text: string) => void }) {
  const { school } = useAuth();
  const path = useSchoolPath('holidays');
  const qc = useQueryClient();
  const today = localIso();
  const [start, setStart] = useState(edit?.start ?? '');
  const [end, setEnd] = useState(edit && edit.end !== edit.start ? edit.end : '');
  const [preset, setPreset] = useState<string>(!edit || NAMES.includes(edit.name) ? (edit?.name ?? NAMES[0]!) : 'other');
  const [other, setOther] = useState(edit && !NAMES.includes(edit.name) ? edit.name : '');
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const last = end || start;
  const name = preset === 'other' ? other.trim() : preset;
  // Düzenlemede tatil kısalınca açılan ileri günler de bildirilir
  const canNotify = Boolean(start) && (last >= today || (Boolean(edit) && edit!.end >= today));
  const impact = useQuery({
    queryKey: [school?.id, 'holidays', 'impact', start, last],
    queryFn: () => api<{ transport: number; covers: number }>(`${path}/impact?from=${start}&to=${last}`),
    enabled: Boolean(start),
  });
  const counts = impact.data ? [impact.data.transport && `${impact.data.transport} taşımalı nöbet`, impact.data.covers && `${impact.data.covers} ders görevlendirmesi`].filter(Boolean) : [];

  const save = async () => {
    if (!start || name.length < 2) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ days: number; notified: number }>(path, {
        method: edit ? 'PUT' : 'POST',
        body: { date: start, ...(last !== start ? { end: last } : {}), name, notify: canNotify && notify, ...(edit ? { replace: edit.ids } : {}) },
      });
      // Tatil; program, nöbet ve hatırlatmaları etkiler: okulun bütün verileri yenilenir
      await qc.invalidateQueries({ queryKey: [school?.id] });
      const what = edit ? 'güncellendi' : 'eklendi';
      onDone(res.notified ? `${name} ${what}. ${res.notified} kişiye bildirim gönderildi.` : `${name} ${what}.`);
    } catch (e) {
      setError(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SheetScroll contentContainerStyle={{ gap: 12 }}>
      <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>{edit ? 'Tatili düzenle' : 'Tatil ekle'}</Text>
      <RangeCalendar
        min={addDays(today, -30)}
        initial={today}
        start={start}
        end={end}
        onChange={(a, b) => {
          setStart(a);
          setEnd(b);
        }}
      />
      <T size={font.sm} color={colors.faint}>
        {!start ? 'Başlangıç gününe dokunun.' : !end ? 'Bitiş gününe dokunun. Tek gün için aynı güne yeniden dokunun.' : `${dateSpan(start, end)} · ${lengthText(start, end)}`}
      </T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {NAMES.map((n) => (
          <Chip key={n} label={n} selected={preset === n} onPress={() => setPreset(n)} />
        ))}
        <Chip label="Diğer" selected={preset === 'other'} onPress={() => setPreset('other')} />
      </View>
      {preset === 'other' && <Field label="Tatil adı" placeholder="ör. Okul gezisi" value={other} onChangeText={setOther} maxLength={120} />}
      {canNotify ? (
        <ToggleRow label="Öğretmenlere bildirim gönder" description="Bildirim gelince telefonlardaki nöbet hatırlatmaları da kaldırılır." value={notify} onChange={setNotify} />
      ) : start ? (
        <T size={font.sm} color={colors.muted}>
          Geçmiş günler için bildirim gönderilmez; tatil yalnızca kayıtlara işlenir.
        </T>
      ) : null}
      {counts.length > 0 && (
        <View style={{ backgroundColor: tiles.sun.bg, borderRadius: radius.md, padding: 12 }}>
          <T size={font.sm} color={tiles.sun.fg}>
            Bu günlere girilmiş {counts.join(' ve ')} kaydı var. Tatil eklenince bu kayıtlar istatistiklere sayılmaz.
          </T>
        </View>
      )}
      {error && (
        <T size={font.md} color={colors.danger}>
          {error}
        </T>
      )}
      <Button icon="checkmark" loading={busy} disabled={!start || name.length < 2} onPress={() => void save()}>
        Kaydet
      </Button>
    </SheetScroll>
  );
}

function NextHoliday({ name, start, end, today }: { name: string; start: string; end: string; today: string }) {
  const t = tiles.ink;
  const ongoing = start <= today;
  const left = dayCount(today, start) - 1;
  return (
    <View style={{ backgroundColor: t.bg, borderRadius: radius.xl, padding: 18, gap: 4 }} accessible accessibilityLabel={`Sıradaki tatil ${name}, ${ongoing ? 'şu an tatildesiniz' : `${left} gün kaldı`}`}>
      <Text style={{ fontSize: font.md, fontWeight: '700', color: t.sub }}>{ongoing ? 'Şu an tatil' : 'Sıradaki tatil'}</Text>
      <Text style={{ fontSize: font.xl, fontWeight: '800', color: t.fg }} numberOfLines={2}>
        {name}
      </Text>
      {ongoing ? (
        <Text style={{ fontSize: font.lg, fontWeight: '800', color: t.fg, marginTop: 6 }}>
          {end === today ? 'Bugün son gün' : `${dayCount(today, end) - 1} gün daha sürüyor`}
        </Text>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 4 }}>
          <Text style={{ fontSize: 52, lineHeight: 58, fontWeight: '800', letterSpacing: -2, color: t.fg }}>{left === 0 ? 'Yarın' : String(left)}</Text>
          {left > 0 && <Text style={{ fontSize: font.lg, fontWeight: '800', color: t.fg }}>gün kaldı</Text>}
        </View>
      )}
      <Text style={{ fontSize: font.md, color: t.sub }}>
        {dateSpan(start, end)} · {lengthText(start, end)}
      </Text>
    </View>
  );
}

function Row({ entry: e, first, onEdit, onRemove }: { entry: Entry; first: boolean; onEdit?: () => void; onRemove?: () => void }) {
  const bar = e.kind === 'holiday' ? (e.source === 'official' ? colors.danger : e.source === 'meb' ? colors.success : colors.info) : e.kind === 'half' ? colors.gold : colors.warningBorder;
  const title = e.kind === 'holiday' ? e.name : e.kind === 'half' ? e.name : 'Olası köprü günü';
  const sub =
    e.kind === 'holiday'
      ? e.start === e.end
        ? fullDate(e.start)
        : `${dateSpan(e.start, e.end)} · ${lengthText(e.start, e.end)}`
      : e.kind === 'half'
        ? `${fullDate(e.start)} · öğleden sonra tatil`
        : `${e.near} ile tatil arasında kalıyor. İdari izin ilan edilirse tatil olur.`;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderTopColor: colors.divider }}>
      <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: bar }} />
      <View style={{ width: 50, alignItems: 'center', paddingVertical: 6, borderRadius: radius.sm, backgroundColor: colors.bg }}>
        <Text style={{ fontSize: font.xl, lineHeight: 22, fontWeight: '800', color: colors.ink }}>{Number(e.start.slice(8, 10))}</Text>
        <Text style={{ fontSize: font.xs, fontWeight: '800', color: colors.faint }}>{weekdayShort(e.start)}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <T weight="800" color={e.kind === 'bridge' ? colors.warning : colors.ink}>
          {title}
        </T>
        <T size={font.sm} color={colors.muted}>
          {sub}
        </T>
      </View>
      {e.kind === 'holiday' ? e.manual ? <Badge tone="primary">Okul</Badge> : null : e.kind === 'half' ? <Badge tone="warning">Yarım gün</Badge> : null}
      {onEdit && e.kind === 'holiday' && <EditIconButton size={32} label={`${e.name} tatilini düzenle`} onPress={onEdit} />}
      {onRemove && e.kind === 'holiday' && <DeleteIconButton size={32} label={`${e.name} tatilini kaldır`} onPress={onRemove} />}
    </View>
  );
}
