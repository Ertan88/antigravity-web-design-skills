import { errorText, formalName, WEEKDAY_NAMES } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { api } from './api.ts';
import { useAuth, useSchoolPath } from './auth.tsx';
import { classLabel } from './day.ts';
import { Sheet, SheetScroll } from './sheet.tsx';
import { Text } from './text.tsx';
import { colors, font } from './theme.ts';
import { Button, Icon, T } from './ui.tsx';

export type RoomConflict = { weekday: number; periods: number[]; chosen: string | null; options: { classGroupId: string; className: string; subject: string; teachers: string[] }[] };

/** Atölye çakışmaları (tasarım B): aynı saatte birden çok sınıfın atölye dersi varsa hangisinin burada olduğu bir kez seçilir */
export function RoomConflictsSheet({ boardId, name, open, onClose }: { boardId: string; name: string; open: boolean; onClose: () => void }) {
  const { school } = useAuth();
  const base = useSchoolPath('boards');
  const qc = useQueryClient();
  const key = [school?.id, 'boards', 'room-conflicts', boardId];
  const q = useQuery({ queryKey: key, queryFn: () => api<{ conflicts: RoomConflict[] }>(`${base}/${boardId}/room-conflicts`), enabled: open });
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const list = q.data?.conflicts ?? [];
  const left = list.filter((c) => !c.chosen).length;
  const pick = async (c: RoomConflict, classGroupId: string) => {
    const k = `${c.weekday}-${c.periods[0]}`;
    setBusy(k);
    setErr(null);
    try {
      await api(`${base}/${boardId}/room-slots`, { method: 'PUT', body: { weekday: c.weekday, periods: c.periods, classGroupId: c.chosen === classGroupId ? null : classGroupId } });
      await Promise.all([qc.invalidateQueries({ queryKey: key }), qc.invalidateQueries({ queryKey: [school?.id, 'boards'] })]);
    } catch (e) {
      setErr(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Sheet open={open} onClose={onClose}>
      <View style={{ gap: 10, flexShrink: 1 }}>
        <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>Çakışan saatler</Text>
        <T size={font.sm} color={colors.muted}>
          {name}: aynı saatte birden çok sınıfın atölye dersi var. Bu atölyedeki sınıfı seçin.
        </T>
        {err && (
          <T size={font.sm} color={colors.danger}>
            {err}
          </T>
        )}
        <SheetScroll contentContainerStyle={{ gap: 8 }}>
          {q.isLoading ? (
            <T color={colors.muted}>Yükleniyor…</T>
          ) : !list.length ? (
            <T color={colors.muted}>Bu atölyede çakışan saat yok.</T>
          ) : (
            list.map((c) => {
              const k = `${c.weekday}-${c.periods[0]}`;
              const when = c.periods.length > 1 ? `${c.periods[0]}–${c.periods.at(-1)}. ders` : `${c.periods[0]}. ders`;
              const chosen = c.options.find((o) => o.classGroupId === c.chosen);
              return (
                <View
                  key={k}
                  style={{ gap: 6, borderRadius: 14, padding: 10, borderWidth: 1, borderColor: c.chosen ? colors.elevatedBorder : colors.warningBorder, backgroundColor: c.chosen ? colors.card : colors.warningSoft }}
                >
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.ink }}>
                      {WEEKDAY_NAMES[c.weekday]} · {when}
                    </Text>
                    <Text style={{ fontSize: font.xs, fontWeight: '800', color: chosen ? colors.success : colors.warning }}>{chosen ? `✓ ${classLabel(chosen.className)}` : 'Seçilmedi'}</Text>
                  </View>
                  {c.options.map((o) => {
                    const on = c.chosen === o.classGroupId;
                    return (
                      <Pressable
                        key={o.classGroupId}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: on, disabled: busy === k }}
                        disabled={busy === k}
                        onPress={() => void pick(c, o.classGroupId)}
                        style={({ pressed }) => ({
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 10,
                          borderRadius: 11,
                          paddingHorizontal: 11,
                          paddingVertical: 8,
                          backgroundColor: on ? colors.primarySoft : colors.card,
                          borderWidth: on ? 2 : 1,
                          borderColor: on ? colors.ink : colors.borderStrong,
                          opacity: pressed || busy === k ? 0.6 : 1,
                        })}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.ink }}>{classLabel(o.className)}</Text>
                          <Text style={{ fontSize: font.sm, color: colors.muted }}>{[o.subject, o.teachers.map((t) => formalName(t)).join(', ')].filter(Boolean).join(' · ')}</Text>
                        </View>
                        {on && <Icon name="checkmark" size={18} />}
                      </Pressable>
                    );
                  })}
                </View>
              );
            })
          )}
          {list.length > 0 && (
            <T size={font.sm} color={colors.muted}>
              Seçilmeyen saatte tahta, açan öğretmenin dersini gösterir; kilitliyken iki sınıfı da yazar. Seçili sınıfa yeniden dokunmak seçimi kaldırır.
            </T>
          )}
        </SheetScroll>
        <Button onPress={onClose}>{list.length && !left ? 'Tamam' : 'Kapat'}</Button>
      </View>
    </Sheet>
  );
}

/** Tahta kartındaki rozet: seçilmemiş çakışma sayısı */
export function ConflictPill({ count }: { count: number }) {
  if (!count) return null;
  return (
    <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 3, marginTop: 4, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 1, backgroundColor: colors.goldSoft }}>
      <Text style={{ fontSize: font.xs, fontWeight: '800', color: colors.gold }}>⚠ {count} çakışma</Text>
    </View>
  );
}
