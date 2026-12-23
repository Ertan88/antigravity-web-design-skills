import { errorText } from '@okulpano/shared';
import { CONDUCT_GROUPS } from '@okulpano/shared/conduct';
import { classLabel } from '../../src/day.ts';
import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { api } from '../../src/api.ts';
import { useSchoolPath } from '../../src/auth.tsx';
import { useConductStudent, type StudentStatus } from '../../src/data.ts';
import { clock } from '../../src/day.ts';
import { Text } from '../../src/text.tsx';
import { colors, font } from '../../src/theme.ts';
import { BentoRow, Button, Card, confirm, DeleteIconButton, Empty, ErrorNote, Icon, Loading, Screen, SectionTitle, Segmented, T, Tile } from '../../src/ui.tsx';

const shortStamp = (iso: string) => `${new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short' }).format(new Date(iso))} ${clock(iso)}`;

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const shift = (m: string, by: number) => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  const d = new Date(y, mo - 1 + by, 15);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const monthLabel = (m: string) => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric' }).format(new Date(y, mo - 1, 15));
};

/** Öğrenci kartı: ayın dengesi, kriter dağılımı, kimin ne zaman ne verdiği (öğretmenler, rehber ve idare görür) */
export default function StudentCard() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [month, setMonth] = useState(thisMonth());
  const card = useConductStudent(id, month);
  const path = useSchoolPath('conduct');
  const studentsPath = useSchoolPath('students');
  const qc = useQueryClient();
  const d = card.data;
  const top = d ? Math.max(1, ...d.byCriterion.map((c) => Math.abs(c.points))) : 1;

  const refresh = () => void qc.invalidateQueries({ predicate: (q) => String(q.queryKey[1] ?? '').startsWith('conduct/') });
  const [busy, setBusy] = useState(false);
  // Başarısız işlemin nedeni tek yerde yazar: kayıt silmede o kaydın altında, diğerlerinde üstte; kısa süre sonra kalkar
  const [error, setError] = useState<{ text: string; entryId?: string } | null>(null);
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 8000);
    return () => clearTimeout(t);
  }, [error]);
  const attempt = async (what: string, run: () => Promise<unknown>, entryId?: string): Promise<boolean> => {
    setError(null);
    try {
      await run();
      return true;
    } catch (e) {
      setError({ text: `${what} ${errorText(e, 'Yeniden deneyin.')}`, entryId });
      return false;
    }
  };
  // Öğretmenin kendi listesi: yalnızca kendisinde soluk görünür, artı/eksi verilemez; diğer kullanıcıları etkilemez
  const toggleHidden = async () => {
    if (!d) return;
    setBusy(true);
    const ok = await attempt(d.student.hidden ? 'Öğrenci listenize geri alınamadı.' : 'Öğrenci listenizden çıkarılamadı.', () => api(`${path}/students/${id}/hide`, { method: d.student.hidden ? 'DELETE' : 'POST' }));
    setBusy(false);
    if (ok) refresh();
  };
  // İdare: bütün kullanıcılarda geçerli durum
  const setStatus = async (status: StudentStatus) => {
    if (!d || status === (d.student.status ?? 'active')) return;
    if (status === 'left' && !(await confirm('Okuldan ayrıldı olarak işaretlensin mi?', "Öğrenci bütün kullanıcıların listelerinden çıkar. Kayıtları silinmez; Öğrenci Listesi'nden geri alınabilir.", 'İşaretle'))) return;
    setBusy(true);
    const ok = await attempt('Öğrencinin durumu değiştirilemedi.', () => api(`${studentsPath}/${id}/status`, { method: 'PUT', body: { status } }));
    setBusy(false);
    if (ok) void qc.invalidateQueries();
  };

  const remove = async (entryId: string) => {
    if (!(await confirm('Kayıt silinsin mi?', 'Bu gözlem kaydı silinir.', 'Sil'))) return;
    if (await attempt('Kayıt silinemedi.', () => api(`${path}/entries/${entryId}`, { method: 'DELETE' }), entryId)) void qc.invalidateQueries({ predicate: (q) => String(q.queryKey[1] ?? '').startsWith('conduct/') });
  };

  return (
    <Screen
      title={d?.student.fullName ?? 'Öğrenci'}
      subtitle={d ? `${d.student.className ? classLabel(d.student.className) : 'Sınıfsız'} · No ${d.student.schoolNo}` : undefined}
      back
      refreshing={card.isRefetching}
      onRefresh={() => void card.refetch()}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Önceki ay" onPress={() => setMonth(shift(month, -1))} style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border }}>
          <Icon name="chevron-back" size={18} />
        </Pressable>
        <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.ink }}>{monthLabel(month)}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sonraki ay"
          disabled={month >= thisMonth()}
          onPress={() => setMonth(shift(month, 1))}
          style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, opacity: month >= thisMonth() ? 0.4 : 1 }}
        >
          <Icon name="chevron-forward" size={18} />
        </Pressable>
      </View>
      <ErrorNote error={error ? (error.entryId ? null : new Error(error.text)) : card.error} />
      {!d ? (
        <Loading />
      ) : (
        <>
          <BentoRow>
            <Tile tone="ink" icon="analytics-outline" label="Bu ay net" value={signed(d.totals.net)} caption={`${d.totals.teachers} öğretmenden`} style={{ flex: 1.2 }} big>
              <View style={{ marginTop: 12, gap: 8 }}>
                {d.byCriterion.slice(0, 4).map((c) => (
                  <View key={`${c.label}${c.points}`}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <Text style={{ color: '#fff', fontSize: font.xs, fontWeight: '600', flex: 1 }} numberOfLines={1}>
                        {c.label}
                      </Text>
                      <Text style={{ color: '#fff', fontSize: font.xs, fontWeight: '800' }}>{signed(c.points)}</Text>
                    </View>
                    <View style={{ height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.15)', marginTop: 3 }}>
                      <View style={{ width: `${(Math.abs(c.points) / top) * 100}%`, height: 6, borderRadius: 3, backgroundColor: c.points > 0 ? '#fde68a' : '#fb7185' }} />
                    </View>
                  </View>
                ))}
              </View>
            </Tile>
            <View style={{ flex: 1, gap: 10 }}>
              <Tile tone="mint" icon="add-circle-outline" label="Artı" value={d.totals.plus} caption={`kayıt · +${d.totals.plusPoints}`} style={{ flex: 1 }} />
              <Tile tone="rose" icon="remove-circle-outline" label="Eksi" value={d.totals.minus} caption={`kayıt · −${d.totals.minusPoints}`} style={{ flex: 1 }} />
            </View>
          </BentoRow>
          <Card style={{ gap: 10 }}>
            <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.ink }}>Öğrencinin durumu</Text>
            <T size={font.md} color={colors.muted}>
              {d.student.status === 'absent'
                ? 'İdare "Sürekli devamsız" olarak işaretledi: bütün kullanıcılarda soluk, artı ve eksi verilemez.'
                : d.student.status === 'left'
                  ? 'İdare "Okuldan ayrıldı" olarak işaretledi: listelerde görünmez.'
                  : d.student.hidden
                    ? 'Listenizden çıkardınız: yalnızca sizde soluk, artı ve eksi veremezsiniz.'
                    : 'Etkin'}
            </T>
            {/* İdarenin işaretlediği öğrencide "Listeme geri al" olmaz (11): durumu yalnızca idare değiştirir */}
            {(d.student.status ?? 'active') === 'active' ? (
              <Button variant="secondary" icon={d.student.hidden ? 'eye-outline' : 'eye-off-outline'} loading={busy} onPress={() => void toggleHidden()}>
                {d.student.hidden ? 'Listeme geri al' : 'Listemden çıkar'}
              </Button>
            ) : (
              !d.canSetStatus && (
                <T size={font.sm} color={colors.faint}>
                  Durumu yalnızca idare değiştirebilir.
                </T>
              )
            )}
            {d.canSetStatus && (
              <>
                <T size={font.sm} color={colors.faint}>
                  İdare için: bütün kullanıcılarda geçerli
                </T>
                <Segmented
                  value={d.student.status ?? 'active'}
                  onChange={(v) => void setStatus(v)}
                  options={[
                    { value: 'active', label: 'Etkin' },
                    { value: 'absent', label: 'Sürekli devamsız' },
                    { value: 'left', label: 'Ayrıldı' },
                  ]}
                />
              </>
            )}
          </Card>
          <SectionTitle>Kayıtlar</SectionTitle>
          {d.entries.length ? (
            <Card style={{ paddingVertical: 4, gap: 0 }}>
              {d.entries.map((e, i) => {
                const good = e.points > 0;
                return (
                  <View key={e.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: i === d.entries.length - 1 ? 0 : 1, borderBottomColor: colors.divider }}>
                    <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: good ? colors.successSoft : colors.dangerSoft }}>
                      <Text style={{ fontWeight: '800', fontSize: font.md, color: good ? colors.success : colors.danger }}>{signed(e.points)}</Text>
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ fontSize: font.md, fontWeight: '700', color: colors.ink }}>{e.label}</Text>
                      <Text style={{ fontSize: font.sm, color: colors.faint }} numberOfLines={2}>
                        {e.mine ? <Text style={{ fontWeight: '900', color: colors.ink }}>SİZ · </Text> : e.userName ? `${e.userName} · ` : ''}
                        {CONDUCT_GROUPS[e.group]}
                        {e.note ? ` · “${e.note}”` : ''}
                      </Text>
                      {error?.entryId === e.id && (
                        <T size={font.sm} weight="600" color={colors.danger}>
                          {error.text}
                        </T>
                      )}
                    </View>
                    {e.createdAt && <Text style={{ fontSize: font.xs, color: colors.faint, fontWeight: '600' }}>{shortStamp(e.createdAt)}</Text>}
                    {e.mine && (
                      <DeleteIconButton label="Kaydı sil" onPress={() => void remove(e.id)} />
                    )}
                  </View>
                );
              })}
            </Card>
          ) : (
            <Empty icon="clipboard-outline" title="Bu ay kayıt yok" />
          )}
          <T size={font.sm} color={colors.faint} style={{ textAlign: 'center' }}>
            Bu bilgileri yalnızca öğretmenler, rehber öğretmenler ve okul idaresi görür; veliler ve pano görmez.
          </T>
        </>
      )}
    </Screen>
  );
}
