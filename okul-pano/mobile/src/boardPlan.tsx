import { buildPlan, planBoxText, planState, PLAN_ASPECT, PLAN_BOX_H, PLAN_COLORS, PLAN_STATE_COLOR, PLAN_STATE_LABEL, type BuiltArea, type PlanArea, type PlanColor } from '@okulpano/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { api } from './api.ts';
import { useAuth, useSchoolPath } from './auth.tsx';
import type { BoardRow } from './boards.tsx';
import { classLabel } from './day.ts';
import { Text } from './text.tsx';
import { colors } from './theme.ts';
import { Card, Chip, Loading, T } from './ui.tsx';

/*
 * Kat planı (telefon): üstte alan çipleri (sorunlu sayısıyla), altında seçilen alanın krokisi. Kutuda büyük yazı yer
 * adı, altında sınıf ve durum; durum köşedeki noktadır. Kutuya dokununca tahtanın alt sayfası açılır. Düzenleme
 * yalnızca web panelinde.
 */

export type PlanRow = BoardRow & { placeName?: string | null; plan?: { areaId: string; x: number; y: number; vertical: boolean } | null; planPos?: { row: 'top' | 'bottom'; order: number } | null };

const hex = (c: PlanColor) => PLAN_COLORS[c] ?? PLAN_COLORS.indigo;

/** İki rengi karıştırır (alanın soluk zemini) */
function mix(a: string, b: string, t: number) {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  if (!/^#[0-9a-f]{6}$/i.test(a) || !/^#[0-9a-f]{6}$/i.test(b)) return b;
  const x = p(a);
  const y = p(b);
  return `#${x.map((v, i) => Math.round(v * t + y[i]! * (1 - t)).toString(16).padStart(2, '0')).join('')}`;
}

function Room({ area, byId, onBox }: { area: BuiltArea; byId: Map<string, PlanRow>; onBox: (b: PlanRow) => void }) {
  const [w, setW] = useState(0);
  const h = w / PLAN_ASPECT;
  const c = hex(area.color);
  return (
    <View
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      style={{ width: '100%', aspectRatio: PLAN_ASPECT, borderWidth: 3, borderColor: colors.ink, borderRadius: 8, backgroundColor: mix(c, colors.card, 0.08), overflow: 'hidden' }}
    >
      {w > 0 && (
        <>
          {!area.doors.some((d) => d.x > 30 && d.x < 70 && d.y > 25 && d.y < 75) && (
            <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', paddingHorizontal: w * 0.3 }}>
              <Text style={{ fontSize: 11, color: colors.faint, textAlign: 'center' }}>{area.name}</Text>
            </View>
          )}
          {area.doors.map((d, i) => {
            const dw = d.vertical ? 6 : w * 0.3;
            const dh = d.vertical ? h * 0.36 : 6;
            return <View key={i} pointerEvents="none" style={{ position: 'absolute', left: (d.x / 100) * w - dw / 2, top: (d.y / 100) * h - dh / 2, width: dw, height: dh, borderRadius: 3, backgroundColor: '#e11d48' }} />;
          })}
          {area.spots.map((s) => {
            const b = byId.get(s.boardId);
            if (!b) return null;
            const t = planBoxText(b, classLabel);
            const st = planState(b);
            const bw = s.vertical ? (h * PLAN_BOX_H) / 100 : (w * area.boxW) / 100;
            const bh = s.vertical ? (w * area.boxW) / 100 : (h * PLAN_BOX_H) / 100;
            const left = (s.x / 100) * w - bw / 2;
            const top = (s.y / 100) * h - bh / 2;
            const sub = [t.sub, PLAN_STATE_LABEL[st]].filter(Boolean).join(' · ');
            return (
              <Pressable
                key={s.boardId}
                accessibilityRole="button"
                accessibilityLabel={`${t.main}${t.sub ? `, ${t.sub}` : ''}, ${PLAN_STATE_LABEL[st]}`}
                onPress={() => onBox(b)}
                hitSlop={4}
                style={({ pressed }) => ({ position: 'absolute', left, top, width: bw, height: bh, borderRadius: 7, borderWidth: 2, borderColor: c, backgroundColor: colors.elevated, opacity: pressed ? 0.7 : 1, alignItems: 'center', justifyContent: 'center' })}
              >
                <View style={s.vertical ? { position: 'absolute', right: 3, top: '10%', bottom: '10%', width: 3, borderRadius: 2, backgroundColor: c } : { position: 'absolute', left: '10%', right: '10%', top: 3, height: 3, borderRadius: 2, backgroundColor: c }} />
                {/* Dik kutuda yazı aşağıdan yukarı okunur */}
                <View style={s.vertical ? { width: bh, alignItems: 'center', transform: [{ rotate: '-90deg' }] } : { width: bw, alignItems: 'center', paddingHorizontal: 2 }}>
                  <Text numberOfLines={1} style={{ fontSize: 11, fontWeight: '700', color: colors.ink }}>
                    {t.main}
                  </Text>
                  <Text numberOfLines={1} style={{ fontSize: 8.5, color: colors.faint }}>
                    {sub}
                  </Text>
                </View>
                <View style={{ position: 'absolute', ...(s.vertical ? { left: -6, bottom: -6 } : { right: -6, top: -6 }), width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: colors.card, backgroundColor: PLAN_STATE_COLOR[st] }} />
              </Pressable>
            );
          })}
        </>
      )}
    </View>
  );
}

export function PlanPanel({ boards, workshopLabel, onBox }: { boards: PlanRow[]; workshopLabel: string; onBox: (b: PlanRow) => void }) {
  const path = useSchoolPath('boards');
  const { school } = useAuth();
  const q = useQuery({ queryKey: [school?.id, 'boards', 'plan'], queryFn: () => api<PlanArea[]>(`${path}/plan`) });
  const built = useMemo(() => buildPlan(q.data ?? [], boards, { workshop: workshopLabel, noFloor: 'Katı seçilmemiş', unplaced: 'Plana yerleştirilmemiş', other: 'Diğer' }), [q.data, boards, workshopLabel]);
  const byId = useMemo(() => new Map(boards.map((b) => [b.id, b])), [boards]);
  const [pick, setPick] = useState<string | null>(null);
  const area = built.find((a) => a.id === pick) ?? built[0];
  const trouble = (a: BuiltArea) => a.spots.filter((s) => byId.get(s.boardId) && planState(byId.get(s.boardId)!) === 'trouble').length;
  if (q.isLoading) return <Loading />;
  if (!area) return null;
  const c = hex(area.color);
  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8 }}>
        {built.map((a) => {
          const n = trouble(a);
          return <Chip key={a.id} label={`${a.building ? `${a.building} · ` : ''}${a.name}${n ? ` · ${n} sorunlu` : ''}`} selected={a.id === area.id} onPress={() => setPick(a.id)} />;
        })}
      </ScrollView>
      <Card style={{ gap: 10, borderRadius: 22 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: c }} />
          <Text style={{ flex: 1, fontSize: 14, fontWeight: '800', color: colors.ink }} numberOfLines={1}>
            {(area.building ? `${area.building} · ${area.name}` : area.name).toLocaleUpperCase('tr')}
          </Text>
          <T size={12} color={trouble(area) ? colors.danger : colors.muted}>
            {`${area.spots.length} tahta${trouble(area) ? ` · ${trouble(area)} sorunlu` : ''}`}
          </T>
        </View>
        <Room area={area} byId={byId} onBox={onBox} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 4 }}>
          {(['locked', 'open', 'exam', 'offline', 'trouble'] as const).map((s) => (
            <View key={s} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: PLAN_STATE_COLOR[s], borderWidth: s === 'offline' ? 1 : 0, borderColor: '#94a3b8' }} />
              <T size={11.5} color={colors.muted}>
                {PLAN_STATE_LABEL[s]}
              </T>
            </View>
          ))}
        </View>
        {area.auto && (
          <T size={12} color={colors.faint}>
            Tahtalar katlarına göre kendiliğinden dizildi. Krokiye göre yerleştirme web panelinden yapılır.
          </T>
        )}
      </Card>
    </>
  );
}
