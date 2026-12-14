import { BOARD_FAULT_LABELS, buildPlan, doorSize, errorText, type BoardFaultKind, planBoxText, planState, PLAN_ASPECT, PLAN_BOX_H, PLAN_COLORS, PLAN_STATE_COLOR, PLAN_STATE_LABEL, roomDoorGap, type BuiltArea, type PlanItem, type PlanArea, type PlanColor } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useKeepAwake } from 'expo-keep-awake';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { Fullscreen } from './fullscreenHost.tsx';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from './api.ts';
import { useAuth, useSchoolPath } from './auth.tsx';
import type { BoardRow, UnlockResult } from './boards.tsx';
import { classLabel } from './day.ts';
import { Text } from './text.tsx';
import { colors, font } from './theme.ts';
import { Button, Card, Chip, Icon, Loading, T } from './ui.tsx';

/*
 * Kat planı (telefon): üstte alan çipleri (sorunlu sayısıyla), altında seçilen alanın krokisi. Kutuda büyük yazı yer
 * adı, altında sınıf ve durum; durum köşedeki noktadır. Kutuya dokununca tahtanın alt sayfası açılır. Düzenleme
 * yalnızca web panelinde.
 *
 * Tam ekran (tasarım A): plan kartındaki düğmeyle ya da telefon yan çevrilince (otomatik döndürme açıksa) plan yatay
 * ekranı kaplar. Uygulama dikeye kilitlidir; yalnızca Kat planı görünümündeyken telefonla döner. Tam ekranda ekran
 * kararmaz. Kapat'a basılınca yan çevirme bu görünümde bir daha tam ekranı açmaz (telefon hâlâ yan tutuluyorsa ekran
 * yeniden açılmasın diye); Kat planına yeniden girilince yine çalışır.
 */

export type PlanRow = BoardRow & { placeName?: string | null; plan?: { areaId: string; x: number; y: number; vertical: boolean } | null; planPos?: { row: 'top' | 'bottom'; order: number } | null };

const hex = (c: PlanColor) => PLAN_COLORS[c] ?? PLAN_COLORS.indigo;
const native = Platform.OS !== 'web';
const LEGEND = ['locked', 'open', 'exam', 'offline', 'trouble'] as const;
const hhmm = (iso: string) => new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

/** İki rengi karıştırır (alanın soluk zemini) */
function mix(a: string, b: string, t: number) {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  if (!/^#[0-9a-f]{6}$/i.test(a) || !/^#[0-9a-f]{6}$/i.test(b)) return b;
  const x = p(a);
  const y = p(b);
  return `#${x.map((v, i) => Math.round(v * t + y[i]! * (1 - t)).toString(16).padStart(2, '0')).join('')}`;
}

const EXIT = '#16a34a';

/** Çizim öğeleri (oda, koridor, merdiven…): yalnızca gösterilir, düzenleme panelde. Tahta kutuları üstte durur. */
function Items({ items, w, h, k }: { items: PlanItem[]; w: number; h: number; k: number }) {
  return (
    <>
      {items.map((it) => {
        const iw = (it.w / 100) * w;
        const ih = (it.h / 100) * h;
        const tall = ih > iw;
        const name = it.name?.trim() || null;
        const fs = Math.max(7, Math.min(13, w * 0.016)) * k;
        const box = { position: 'absolute' as const, left: (it.x / 100) * w, top: (it.y / 100) * h, width: iw, height: ih, alignItems: 'center' as const, justifyContent: 'center' as const };
        const line = { borderWidth: 1.5, borderColor: colors.muted, backgroundColor: colors.card };
        let body: React.ReactNode = null;
        let style: object = {};
        switch (it.type) {
          case 'room': {
            const d = it.door;
            const side = d && ({ top: 'borderTopWidth', right: 'borderRightWidth', bottom: 'borderBottomWidth', left: 'borderLeftWidth' } as const)[d.side];
            style = { borderWidth: 2, borderColor: colors.ink, backgroundColor: colors.card, ...(side ? { [side]: 0 } : {}) };
            // Kapı: duvardaki boşluk (duvar iki parça çizilir)
            if (d) {
              const flat = d.side === 'top' || d.side === 'bottom';
              const gap = roomDoorGap(it, d.side);
              const at = Math.min(100 - gap / 2, Math.max(gap / 2, d.at));
              const len = (flat ? iw : ih) - 4; // dik duvarların içi (çerçeveler 2'şer)
              const a = ((at - gap / 2) / 100) * len;
              const b = ((at + gap / 2) / 100) * len;
              const seg = (from: number, to: number) => {
                const start = from === 0 ? -2 : from;
                return flat ? { position: 'absolute' as const, [d.side]: 0, height: 2, left: start, width: to - start } : { position: 'absolute' as const, [d.side]: 0, width: 2, top: start, height: to - start };
              };
              const wall = { backgroundColor: colors.ink };
              body = (
                <>
                  <View style={[seg(0, a), wall]} />
                  <View style={[seg(b, len + 2), wall]} />
                  {name && <Text numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.5} style={{ fontSize: fs * 1.15, fontWeight: '700', color: colors.ink, textAlign: 'center', paddingHorizontal: 2 }}>{name}</Text>}
                </>
              );
              break;
            }
            body = name && <Text numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.5} style={{ fontSize: fs * 1.15, fontWeight: '700', color: colors.ink, textAlign: 'center', paddingHorizontal: 2 }}>{name}</Text>;
            break;
          }
          case 'hall':
            style = { backgroundColor: colors.borderStrong };
            body = name && !tall && <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} style={{ fontSize: fs, color: colors.muted }}>{name}</Text>;
            break;
          case 'stairs':
            style = { ...line, overflow: 'hidden' };
            body = (
              <>
                {Array.from({ length: 6 }, (_, i) => (
                  <View key={i} style={tall ? { position: 'absolute', left: 0, right: 0, top: ((i + 1) * ih) / 7, height: 1, backgroundColor: colors.muted } : { position: 'absolute', top: 0, bottom: 0, left: ((i + 1) * iw) / 7, width: 1, backgroundColor: colors.muted }} />
                ))}
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} style={{ fontSize: fs, fontWeight: '700', color: colors.ink, backgroundColor: colors.card, paddingHorizontal: 2 }}>{name ?? 'Merdiven'}</Text>
              </>
            );
            break;
          case 'lift':
            style = line;
            body = <Text style={{ fontSize: fs, color: colors.ink }}>▲▼</Text>;
            break;
          case 'wc':
            style = line;
            body = (
              <>
                <Text style={{ fontSize: fs * 1.15, fontWeight: '800', color: colors.ink }}>WC</Text>
                {name && <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} style={{ fontSize: fs * 0.9, color: colors.muted }}>{name}</Text>}
              </>
            );
            break;
          case 'exit':
            body = (
              <>
                <View style={tall ? { width: 5, height: '100%', borderRadius: 3, backgroundColor: EXIT } : { height: 5, width: '100%', borderRadius: 3, backgroundColor: EXIT }} />
                {!tall && <Text numberOfLines={1} style={{ position: 'absolute', top: ih / 2 + 4, fontSize: fs * 0.85, fontWeight: '800', color: EXIT, width: 90, textAlign: 'center' }}>ACİL ÇIKIŞ</Text>}
              </>
            );
            break;
          case 'text':
            body = name && <Text numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.5} style={{ fontSize: fs * 1.15, fontWeight: '700', color: colors.muted, textAlign: 'center' }}>{name}</Text>;
            break;
        }
        return (
          <View key={it.id} pointerEvents="none" accessibilityLabel={name ?? undefined} style={[box, style]}>
            {body}
          </View>
        );
      })}
    </>
  );
}

/** Yön kilidi: hata (web, desteklemeyen cihaz) yutulur */
const orient = (lock: ScreenOrientation.OrientationLock | null) => {
  if (!native) return;
  void (lock ? ScreenOrientation.lockAsync(lock) : ScreenOrientation.unlockAsync()).catch(() => {});
};

function Room({ area, byId, onBox, selected, big }: { area: BuiltArea; byId: Map<string, PlanRow>; onBox: (b: PlanRow) => void; selected?: string | null; big?: boolean }) {
  const [w, setW] = useState(0);
  const h = w / PLAN_ASPECT;
  const c = hex(area.color);
  // Tam ekranda yazılar alanla birlikte büyür
  const k = big ? Math.min(1.7, Math.max(1, w / 360)) : 1;
  return (
    <View
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      style={{ width: '100%', aspectRatio: PLAN_ASPECT, borderWidth: 3, borderColor: colors.ink, borderRadius: 8, backgroundColor: mix(c, colors.card, 0.08), overflow: 'hidden' }}
    >
      {w > 0 && (
        <>
          <Items items={area.items ?? []} w={w} h={h} k={k} />
          {!area.items?.length && !area.doors.some((d) => d.x > 30 && d.x < 70 && d.y > 25 && d.y < 75) && (
            <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', paddingHorizontal: w * 0.3 }}>
              <Text style={{ fontSize: font.xs * k, color: colors.faint, textAlign: 'center' }}>{area.name}</Text>
            </View>
          )}
          {area.doors.map((d, i) => {
            const dw = d.vertical ? 6 : (w * doorSize(d)) / 100;
            const dh = d.vertical ? (h * doorSize(d)) / 100 : 6;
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
            const on = selected === b.id;
            return (
              <Pressable
                key={s.boardId}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${t.main}${t.sub ? `, ${t.sub}` : ''}, ${PLAN_STATE_LABEL[st]}`}
                onPress={() => onBox(b)}
                hitSlop={4}
                style={({ pressed }) => ({ position: 'absolute', left, top, width: bw, height: bh, borderRadius: 7, borderWidth: on ? 3 : 2, borderColor: c, backgroundColor: on ? mix(c, colors.elevated, 0.16) : colors.elevated, opacity: pressed ? 0.7 : 1, alignItems: 'center', justifyContent: 'center' })}
              >
                <View style={s.vertical ? { position: 'absolute', right: 3, top: '10%', bottom: '10%', width: 3, borderRadius: 2, backgroundColor: c } : { position: 'absolute', left: '10%', right: '10%', top: 3, height: 3, borderRadius: 2, backgroundColor: c }} />
                {/* Dik kutuda yazı aşağıdan yukarı okunur */}
                <View style={s.vertical ? { width: bh, alignItems: 'center', transform: [{ rotate: '-90deg' }] } : { width: bw, alignItems: 'center', paddingHorizontal: 2 }}>
                  <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} style={{ fontSize: font.xs * k, fontWeight: '700', color: colors.ink }}>
                    {t.main}
                  </Text>
                  <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} style={{ fontSize: 8.5 * k, color: colors.faint }}>
                    {sub}
                  </Text>
                </View>
                <View style={{ position: 'absolute', ...(s.vertical ? { left: -6, bottom: -6 } : { right: -6, top: -6 }), width: 12 * k, height: 12 * k, borderRadius: 6 * k, borderWidth: 2, borderColor: colors.card, backgroundColor: PLAN_STATE_COLOR[st] }} />
              </Pressable>
            );
          })}
        </>
      )}
    </View>
  );
}

function Legend({ size = 11.5 }: { size?: number }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 4 }}>
      {LEGEND.map((s) => (
        <View key={s} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: PLAN_STATE_COLOR[s], borderWidth: s === 'offline' ? 1 : 0, borderColor: '#94a3b8' }} />
          <T size={size} color={colors.muted}>
            {PLAN_STATE_LABEL[s]}
          </T>
        </View>
      ))}
    </View>
  );
}

const areaTitle = (a: BuiltArea) => (a.building ? `${a.building} · ${a.name}` : a.name).toLocaleUpperCase('tr');

export function PlanPanel({ boards, workshopLabel, onBox, paused }: { boards: PlanRow[]; workshopLabel: string; onBox: (b: PlanRow) => void; /** Üstte alt sayfa açıkken telefon dönmez */ paused?: boolean }) {
  const path = useSchoolPath('boards');
  const { school } = useAuth();
  const q = useQuery({ queryKey: [school?.id, 'boards', 'plan'], queryFn: () => api<PlanArea[]>(`${path}/plan`) });
  const built = useMemo(() => buildPlan(q.data ?? [], boards, { workshop: workshopLabel, noFloor: 'Katı seçilmemiş', unplaced: 'Plana yerleştirilmemiş', other: 'Diğer' }), [q.data, boards, workshopLabel]);
  const byId = useMemo(() => new Map(boards.map((b) => [b.id, b])), [boards]);
  const [pick, setPick] = useState<string | null>(null);
  const area = built.find((a) => a.id === pick) ?? built[0];
  const trouble = (a: BuiltArea) => a.spots.filter((s) => byId.get(s.boardId) && planState(byId.get(s.boardId)!) === 'trouble').length;

  // Tam ekran: 'button' düğmeyle (yatay kilitli), 'rotate' telefon yan çevrilince (telefonla döner)
  const [full, setFull] = useState<'button' | 'rotate' | null>(null);
  const [rotateOk, setRotateOk] = useState(true);
  const { width, height } = useWindowDimensions();
  const landscape = width > height;
  useEffect(() => {
    if (!native) return;
    if (full === 'button') orient(ScreenOrientation.OrientationLock.LANDSCAPE);
    else if (full === 'rotate' || (rotateOk && !paused)) orient(null);
    else orient(ScreenOrientation.OrientationLock.PORTRAIT_UP);
  }, [full, rotateOk, paused]);
  // Görünümden çıkınca uygulama yine dikey
  useEffect(() => () => orient(ScreenOrientation.OrientationLock.PORTRAIT_UP), []);
  useEffect(() => {
    if (!native) return;
    if (landscape && !full && rotateOk && !paused) setFull('rotate');
    else if (!landscape && full === 'rotate') setFull(null);
  }, [landscape, full, rotateOk, paused]);
  const close = () => {
    setRotateOk(false);
    setFull(null);
  };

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
          <Text style={{ flex: 1, fontSize: font.md, fontWeight: '800', color: colors.ink }} numberOfLines={1}>
            {areaTitle(area)}
          </Text>
          <T size={font.sm} color={trouble(area) ? colors.danger : colors.muted}>
            {`${area.spots.length} tahta${trouble(area) ? ` · ${trouble(area)} sorunlu` : ''}`}
          </T>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Tam ekran"
            hitSlop={8}
            onPress={() => setFull('button')}
            style={({ pressed }) => ({ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: c, backgroundColor: mix(c, colors.card, 0.1), opacity: pressed ? 0.7 : 1 })}
          >
            <Icon name="maximize" size={18} color={c} />
          </Pressable>
        </View>
        <Room area={area} byId={byId} onBox={onBox} />
        {/* Alandaki tahtalar adlarıyla (planda kutular küçük kalır); dokununca tahtanın bilgisi açılır */}
        {area.spots.length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {area.spots
              .map((sp) => byId.get(sp.boardId))
              .filter((b): b is PlanRow => Boolean(b))
              .sort((x, y) => x.name.localeCompare(y.name, 'tr', { numeric: true }))
              .map((b) => {
                const st = planState(b);
                return (
                  <Pressable
                    key={b.id}
                    accessibilityRole="button"
                    onPress={() => onBox(b)}
                    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 99, borderWidth: 1, borderColor: colors.border, opacity: pressed ? 0.7 : 1 })}
                  >
                    <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: PLAN_STATE_COLOR[st], borderWidth: st === 'offline' ? 1 : 0, borderColor: '#94a3b8' }} />
                    <Text style={{ fontSize: font.sm, fontWeight: '700', color: colors.ink }}>{b.name}</Text>
                  </Pressable>
                );
              })}
          </View>
        )}
        <Legend />
        {area.auto && (
          <T size={font.sm} color={colors.faint}>
            Tahtalar katlarına göre kendiliğinden dizildi. Krokiye göre yerleştirme web panelinden yapılır.
          </T>
        )}
        {native && (
          <T size={font.sm} color={colors.faint}>
            Tam ekran için düğmeye dokunun ya da telefonu yan çevirin.
          </T>
        )}
      </Card>
      {full && (
        <FullPlan
          built={built}
          areaId={area.id}
          onArea={setPick}
          byId={byId}
          onClose={close}
          onDetail={(b) => {
            close();
            onBox(b);
          }}
        />
      )}
    </>
  );
}

/** Tam ekran plan (tasarım A): plan ekranı kaplar, sol üstte alan ve oklar, kutuya dokununca sağda panel */
function FullPlan({ built, areaId, onArea, byId, onClose, onDetail }: { built: BuiltArea[]; areaId: string; onArea: (id: string) => void; byId: Map<string, PlanRow>; onClose: () => void; onDetail: (b: PlanRow) => void }) {
  useKeepAwake('okulyayin-plan', { suppressDeactivateWarnings: true });
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [sel, setSel] = useState<string | null>(null);
  const i = Math.max(0, built.findIndex((a) => a.id === areaId));
  const area = built[i]!;
  const c = hex(area.color);
  const n = area.spots.filter((s) => byId.get(s.boardId) && planState(byId.get(s.boardId)!) === 'trouble').length;
  const go = (d: number) => {
    setSel(null);
    onArea(built[(i + d + built.length) % built.length]!.id);
  };
  const board = sel ? byId.get(sel) : undefined;
  const roomW = Math.max(0, Math.min(box.w, box.h * PLAN_ASPECT));
  const panelW = Math.min(300, Math.max(220, width * 0.28));
  const arrow = (d: number, label: string, name: 'chevron-back' | 'chevron-forward') => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={6} disabled={built.length < 2} onPress={() => go(d)} style={({ pressed }) => ({ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.elevatedBorder, opacity: built.length < 2 ? 0.35 : pressed ? 0.6 : 1 })}>
      <Icon name={name} size={18} />
    </Pressable>
  );
  return (
    <Fullscreen onClose={onClose}>
      <View style={{ flex: 1, flexDirection: 'row', backgroundColor: colors.card }}>
        <View style={{ flex: 1, paddingLeft: insets.left + 14, paddingRight: board ? 14 : insets.right + 14, paddingTop: 10, paddingBottom: insets.bottom + 8, gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6, paddingVertical: 4, borderRadius: 99, backgroundColor: colors.elevated, borderWidth: 1, borderColor: colors.elevatedBorder }}>
              {arrow(-1, 'Önceki alan', 'chevron-back')}
              <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c }} />
              <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: font.md, fontWeight: '800', color: colors.ink }}>
                {areaTitle(area)}
              </Text>
              <T size={font.sm} color={colors.muted}>{`${area.spots.length} tahta`}</T>
              {n > 0 && (
                <T size={font.sm} weight="700" color={colors.danger}>
                  {`${n} sorunlu`}
                </T>
              )}
              <T size={font.sm} color={colors.faint}>{`${i + 1}/${built.length}`}</T>
              {arrow(1, 'Sonraki alan', 'chevron-forward')}
            </View>
            <View style={{ flex: 1 }} />
            <Pressable accessibilityRole="button" accessibilityLabel="Tam ekranı kapat" hitSlop={8} onPress={onClose} style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.elevated, borderWidth: 1, borderColor: colors.elevatedBorder, opacity: pressed ? 0.6 : 1 })}>
              <Icon name="close" size={20} />
            </Pressable>
          </View>
          {/* Boş yere dokununca seçim kalkar */}
          <Pressable accessible={false} onPress={() => setSel(null)} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })} style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            {roomW > 0 && (
              <View style={{ width: roomW }}>
                <Room area={area} byId={byId} big selected={sel} onBox={(b) => setSel(b.id === sel ? null : b.id)} />
              </View>
            )}
          </Pressable>
          <Legend size={12} />
        </View>
        {board && <SidePanel key={board.id} board={board} width={panelW + insets.right} padRight={insets.right} onClose={() => setSel(null)} onDetail={() => onDetail(board)} />}
      </View>
    </Fullscreen>
  );
}

/** Seçilen tahta: durum, Uzaktan aç / Kilitle, Ayrıntılar (dikey ekrandaki alt sayfayı açar) */
function SidePanel({ board, width, padRight, onClose, onDetail }: { board: PlanRow; width: number; padRight: number; onClose: () => void; onDetail: () => void }) {
  const base = useSchoolPath('boards');
  const { school } = useAuth();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; tone: 'ok' | 'bad'; code?: string | null } | null>(null);
  const t = planBoxText(board, classLabel);
  const st = planState(board);
  // Sorunun nedeni (listedeki durum yazısıyla aynı)
  const faults = (board.openFaults ?? []).map((f) => BOARD_FAULT_LABELS[f as BoardFaultKind] ?? f);
  const why = board.removeRequested
    ? 'Kaldırılıyor'
    : board.needsSetup
      ? 'Kurulum bekliyor'
      : board.condition === 'ui'
        ? 'Kilit ekranı çalışmıyor'
        : board.condition === 'unlocked'
          ? 'Kilitlenmedi'
          : faults.length
            ? `Arıza bildirildi: ${faults.join(', ')}`
            : null;
  const lines = [t.sub, board.floor, board.unlocked?.by ? `Açan: ${board.unlocked.by}` : null].filter(Boolean).join(' · ');
  const act = async (op: 'unlock' | 'lock') => {
    setBusy(true);
    setNote(null);
    try {
      const r = await api<UnlockResult | { ok: true }>(`${base}/${board.id}/${op}`, { method: 'POST', body: {} });
      if (op === 'unlock') {
        const u = r as UnlockResult;
        if (u.ok) setNote({ text: `Açıldı. Zil çalınca kendiliğinden kilitlenir (en geç ${hhmm(u.until)}).`, tone: 'ok', code: u.offlineCode });
        else setNote({ text: u.reason, tone: 'bad' });
      } else setNote({ text: 'Kilitlendi.', tone: 'ok' });
      await qc.invalidateQueries({ queryKey: [school?.id, 'boards'] });
    } catch (e) {
      setNote({ text: errorText(e, 'Olmadı'), tone: 'bad' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <ScrollView style={{ width, flexGrow: 0, backgroundColor: colors.elevated, borderLeftWidth: 1, borderLeftColor: colors.elevatedBorder }} contentContainerStyle={{ padding: 16, paddingRight: padRight + 16, gap: 10, flexGrow: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <Text style={{ flex: 1, fontSize: font.lg, fontWeight: '800', color: colors.ink }} numberOfLines={2}>
          {t.main}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Paneli kapat" hitSlop={10} onPress={onClose}>
          <Icon name="close" size={18} color={colors.muted} />
        </Pressable>
      </View>
      {lines ? (
        <T size={font.sm} color={colors.muted}>
          {lines}
        </T>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: PLAN_STATE_COLOR[st] }} />
        <T size={font.md} weight="700" color={st === 'trouble' ? colors.danger : colors.ink}>
          {PLAN_STATE_LABEL[st].replace(/^./, (x) => x.toLocaleUpperCase('tr'))}
        </T>
      </View>
      {st === 'trouble' && why && (
        <T size={font.sm} color={colors.danger}>
          {why}
        </T>
      )}
      {note && (
        <T size={font.sm} color={note.tone === 'bad' ? colors.danger : colors.muted}>
          {note.text}
        </T>
      )}
      {note?.code && (
        <View style={{ backgroundColor: colors.warningSoft, borderRadius: 12, padding: 10, gap: 4, alignItems: 'center' }}>
          <T size={font.sm} weight="700" color={colors.warning}>
            Tahta internete bağlı değil. Tahtada “İnternet yoksa: kod gir”e dokunup bu kodu yazın:
          </T>
          <Text style={{ fontSize: 26, fontWeight: '800', letterSpacing: 5, color: colors.ink }}>{note.code}</Text>
        </View>
      )}
      <View style={{ flex: 1, minHeight: 6 }} />
      {board.unlocked ? (
        <Button size="sm" loading={busy} onPress={() => void act('lock')}>
          Kilitle
        </Button>
      ) : (
        <Button size="sm" loading={busy} onPress={() => void act('unlock')}>
          Uzaktan aç
        </Button>
      )}
      <Button size="sm" variant="secondary" onPress={onDetail}>
        Ayrıntılar
      </Button>
    </ScrollView>
  );
}
