import { atClock } from '@okulpano/shared/time';
import type { Period } from '@okulpano/shared';
import { shortTitle } from '@okulpano/shared';
import { isLessonFree } from '@okulpano/shared/academicCalendar';
import { shortSchoolName } from '@okulpano/shared/schoolName';
import { router, useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useId, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useNow, type MeToday } from './data.ts';
import { classLabel, dayTitle, greeting, isGapPeriod, localIso, teacherDay } from './day.ts';
import { CoverTag, duration, liveLesson, toMin } from './lesson.tsx';
import { SpecialDayStrip } from './specialDay.tsx';
import { Text } from './text.tsx';
import { colors, dark, font } from './theme.ts';
import { EmergencyButton, heroTop, Icon, initials, type IconName } from './ui.tsx';

/*
 * Ana sayfaların renkli başlık alanı (tasarım B): üstte marka renginde geniş alan; içinde kişi, karşılama, tarih ve
 * günün özeti (saydam kart). Altındaki ilk kart bu alanın üstüne biner (Lift). Koyu temada alan daha koyu bir tona döner.
 */

/** Başlık alanının iki tonu (yukarıdan aşağı): üst ton durum çubuğunun rengiyle aynıdır, aralarında ek yeri görünmez */
export { heroTop };
const heroBottom = () => (dark ? '#0c2a2e' : '#0a4249');

/** Saydam kartın altındaki ilk kartın başlık alanına binme payı */
const LIFT = 44;

const W = '#ffffff';
const W70 = 'rgba(255,255,255,0.74)';

export function HomeHero({
  name,
  school,
  schoolType,
  role,
  right,
  children,
}: {
  name?: string | null;
  school?: string | null;
  schoolType?: string | null;
  role: string;
  /** Sağ üstteki düğmeler (bildirim) */
  right?: ReactNode;
  /** Günün özeti (saydam kart) */
  children?: ReactNode;
}) {
  const focused = useIsFocused();
  const now = new Date();
  const iso = localIso(now);
  const date = `${dayTitle(iso, { weekday: 'long' })}, ${dayTitle(iso, { day: 'numeric', month: 'long', year: 'numeric' })}`;
  const first = name?.trim().split(/\s+/)[0];
  // Android'de yüzde boyutlu Svg ilk ölçüde kalıyor (alan büyüyünce renk yarıda bitiyordu): boyut ölçülüp sayı verilir.
  // Zemin rengi de verilir: ölçü gelmeden önce de alan tamamen renkli görünür.
  const gid = `hero${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (!size || Math.abs(size.w - width) > 0.5 || Math.abs(size.h - height) > 0.5) setSize({ w: width, h: height });
  };
  return (
    <View
      onLayout={onLayout}
      style={{ marginHorizontal: -16, marginTop: -4, paddingHorizontal: 16, paddingTop: 8, paddingBottom: LIFT + 12, gap: 14, overflow: 'hidden', backgroundColor: heroTop() }}
    >
      {/* Ana sayfa görünürken durum çubuğu yazıları beyaz (renkli alanın üstünde okunsun) */}
      {focused && <StatusBar style="light" />}
      {size && (
        <Svg style={{ position: 'absolute', left: 0, top: 0 }} width={size.w} height={size.h}>
          <Defs>
            <LinearGradient id={gid} x1="0" y1="0" x2="0" y2={size.h} gradientUnits="userSpaceOnUse">
              <Stop offset="0" stopColor={heroTop()} />
              <Stop offset="1" stopColor={heroBottom()} />
            </LinearGradient>
          </Defs>
          <Rect x={0} y={0} width={size.w} height={size.h} fill={`url(#${gid})`} />
        </Svg>
      )}
      <SpecialDayStrip />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: W, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: heroTop(), fontWeight: '800', fontSize: font.lg }}>{initials(name)}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          {school ? (
            <Text style={{ fontSize: font.md, color: W70, fontWeight: '600' }} numberOfLines={2}>
              {shortSchoolName(school, schoolType)}
            </Text>
          ) : null}
          <Text style={{ fontSize: font.lg, color: W, fontWeight: '800', letterSpacing: -0.2 }} numberOfLines={1}>
            {shortTitle(role)}
          </Text>
        </View>
        <View style={{ marginLeft: -8 }}>
          <EmergencyButton compact />
        </View>
        {right ? <View style={{ flexDirection: 'row', gap: 8 }}>{right}</View> : null}
      </View>
      <View style={{ gap: 2 }}>
        <Text style={{ fontSize: 24, lineHeight: 30, fontWeight: '800', letterSpacing: -0.6, color: W }} accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
          {greeting(now.getHours())}
          {first ? `, ${first}` : ''}
        </Text>
        <Text style={{ fontSize: font.base, fontWeight: '600', color: W70 }} numberOfLines={1}>
          {date}
        </Text>
      </View>
      {children}
    </View>
  );
}

/** Başlık alanının altındaki ilk kart: renkli alanın üstüne biner */
export function Lift({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ marginTop: -LIFT - 12 }, style]}>{children}</View>;
}

/** Renkli alanın içindeki saydam kart */
export function Glass({ children, style, onPress, label }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; label?: string }) {
  const box: ViewStyle = { backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', borderRadius: 20, padding: 14 };
  if (!onPress) return <View style={[box, style]}>{children}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [box, style, pressed && { backgroundColor: 'rgba(255,255,255,0.18)' }]}>
      {children}
    </Pressable>
  );
}

/** Saydam karttaki halka: kalan süre kadar dolu, ortada kalan dakika */
export function HeroRing({ left, center, caption, size = 64 }: { left: number; center: string; caption: string; size?: number }) {
  const stroke = 6;
  const r = size / 2 - stroke / 2 - 1;
  const c = size / 2;
  const len = 2 * Math.PI * r;
  const f = Math.max(0, Math.min(1, left));
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Circle cx={c} cy={c} r={r} stroke="rgba(255,255,255,0.22)" strokeWidth={stroke} fill="none" />
        {f > 0 && <Circle cx={c} cy={c} r={r} stroke={W} strokeWidth={stroke} fill="none" strokeLinecap="round" strokeDasharray={`${len * f} ${len}`} transform={`rotate(-90 ${c} ${c})`} />}
      </Svg>
      <Text style={{ fontSize: center.length > 3 ? font.base : font.xl, lineHeight: 21, fontWeight: '800', color: W }}>{center}</Text>
      <Text style={{ fontSize: 8.5, lineHeight: 10, fontWeight: '700', color: W70 }}>{caption}</Text>
    </View>
  );
}

/** Halka yerine simge (ör. derslerden önce, tatilde) */
function HeroIcon({ name }: { name: IconName }) {
  return (
    <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={name} size={26} color={W} />
    </View>
  );
}

/** Kalan dakika: halkanın ortası ve altındaki yazı (bir saatten uzunsa saat) */
function leftText(min: number, caption = 'dk kaldı') {
  const m = Math.max(0, min);
  return m < 100 ? { center: String(m), caption } : { center: `${Math.floor(m / 60)} sa`, caption: caption.replace(/^dk /, '') };
}

/** Saydam kartın satırları: halka ya da simge, üst etiket, büyük başlık, alt satır */
function HeroRow({ ring, icon, kicker, tag, title, sub }: { ring?: { left: number; center: string; caption: string }; icon?: IconName; kicker: string; tag?: boolean; title: string; sub?: string | null }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      {ring ? <HeroRing {...ring} /> : <HeroIcon name={icon ?? 'time-outline'} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={{ fontSize: font.sm, fontWeight: '700', color: W70, flexShrink: 1 }} numberOfLines={1}>
            {kicker}
          </Text>
          {tag && <CoverTag />}
        </View>
        <Text style={{ fontSize: font.xl, lineHeight: 27, fontWeight: '800', letterSpacing: -0.4, color: W }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
          {title}
        </Text>
        {sub ? (
          <Text style={{ fontSize: font.md, fontWeight: '600', color: W70 }} numberOfLines={2}>
            {sub}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** Tatil ve ders olmayan gün (öğretmen ve idare): saydam kartta kısa bilgi */
function HeroHoliday({ holiday }: { holiday: string }) {
  const free = isLessonFree(holiday);
  return (
    <Glass>
      <HeroRow icon={free ? 'school-outline' : 'sunny'} kicker={holiday} title={free ? 'Bugün ders yok' : 'Bugün tatil'} sub={free ? 'Zil çalmıyor, nöbet tutulmuyor.' : 'Zil çalmıyor.'} />
    </Glass>
  );
}

/**
 * Öğretmenin "Şu an" kartı (renkli alanda): kendi dersi varsa ders, sınıf ve kalan süre; yoksa okulun zili (ders saati,
 * teneffüs, derslerden önce). Altında sıradaki kendi dersi. Tatilde kısa bilgi; okul bitince görünmez.
 */
export function HeroLesson({ data }: { data: MeToday }) {
  const now = useNow(30_000);
  const day = teacherDay(data, now);
  if (day.holiday) return <HeroHoliday holiday={day.holiday} />;
  const live = liveLesson(data, now);
  const nowMin = Math.floor(day.now.secondsOfDay / 60);
  const bell = day.bell;
  const hasLessons = Boolean(data.teacher && data.lessons.length > 0);
  const span = (a: string, b: string) => Math.max(1, toMin(b) - toMin(a));
  let main: Parameters<typeof HeroRow>[0] | null = null;
  if (live?.current) {
    const { period, lesson } = live.current;
    const left = toMin(period.end) - nowMin;
    main = {
      ring: { left: left / span(period.start, period.end), ...leftText(left) },
      kicker: `Şu an · ${period.no}. ders · ${period.start} – ${period.end}`,
      tag: Boolean(lesson.coverFor),
      title: `${classLabel(lesson.className)} ${lesson.subject}`,
      sub: lesson.coverFor ? `${lesson.coverFor} yerine` : live.run!.total > 1 ? `${live.run!.total} saatlik dersin ${live.run!.index}. saati` : null,
    };
  } else if (bell.kind === 'lesson') {
    const left = Math.ceil(bell.remainingSec / 60);
    main = {
      ring: { left: bell.remainingSec / Math.max(1, bell.totalSec), ...leftText(left) },
      kicker: `Şu an · ${bell.period.no}. ders · ${bell.period.start} – ${bell.period.end}`,
      title: hasLessons && isGapPeriod(day.lessons, bell.period) ? 'Boş saatiniz' : 'Ders saati',
      sub: bell.next ? `Teneffüs ${atClock(bell.period.end)}` : `Dersler ${atClock(bell.period.end)} biter`,
    };
  } else if (bell.kind === 'break') {
    const left = Math.ceil(bell.remainingSec / 60);
    main = {
      ring: { left: bell.remainingSec / Math.max(1, bell.totalSec), ...leftText(left) },
      kicker: `Şu an · ${bell.prev.end} – ${bell.next.start}`,
      title: bell.isLunch ? 'Öğle arası' : 'Teneffüs',
      sub: `${bell.next.no}. ders ${atClock(bell.next.start)} başlar`,
    };
  } else if (bell.kind === 'before' && bell.remainingSec <= 3 * 3600) {
    main = { icon: 'time-outline', kicker: 'Derslerden önce', title: `İlk ders ${bell.next.start}`, sub: null };
  }
  const next = live?.next ?? null;
  if (!main && next) {
    const inMin = toMin(next.period.start) - nowMin;
    main = {
      icon: 'arrow-forward',
      kicker: `Sıradaki ders · ${next.period.no}. ders · ${duration(inMin)} sonra`,
      tag: Boolean(next.lesson.coverFor),
      title: `${classLabel(next.lesson.className)} ${next.lesson.subject}`,
      sub: next.lesson.coverFor ? `${next.lesson.coverFor} yerine · ${next.period.start}` : next.period.start,
    };
  } else if (main && next) {
    const nextLine = `Sıradaki: ${classLabel(next.lesson.className)} ${next.lesson.subject} · ${next.period.start}`;
    main = { ...main, sub: main.sub ? `${main.sub}\n${nextLine}` : nextLine };
  }
  if (!main) return null;
  return (
    <Glass onPress={hasLessons ? () => router.push('/programim') : undefined} label="Ders programım">
      <HeroRow {...main} />
    </Glass>
  );
}

const plabel = (p: Period) => p.label?.trim() || `${p.no}. ders`;

/**
 * İdarenin zil kartı (renkli alanda): o anki ders ya da teneffüs, saati ve kalan dakika; altında günün dersleri şerit
 * olarak (geçenler soluk, o anki beyaz). Tatilde kısa bilgi.
 */
export function HeroBell({ data }: { data: MeToday }) {
  const now = useNow(30_000);
  const day = teacherDay(data, now);
  if (day.holiday) return <HeroHoliday holiday={day.holiday} />;
  if (!day.periods.length) return null;
  const b = day.bell;
  const periods = day.periods;
  const last = periods[periods.length - 1]!;
  const m = (sec: number) => Math.max(1, Math.ceil(sec / 60));
  let title: string;
  let right: string;
  let current: number | null = null;
  if (b.kind === 'lesson') {
    title = `${plabel(b.period)} sürüyor`;
    right = `${b.period.start} – ${b.period.end} · ${m(b.remainingSec)} dk`;
    current = b.period.no;
  } else if (b.kind === 'break') {
    title = b.isLunch ? 'Öğle arası' : 'Teneffüs';
    right = `${plabel(b.next)} ${b.next.start} · ${m(b.remainingSec)} dk`;
  } else if (b.kind === 'before') {
    title = 'Dersler başlamadı';
    right = `İlk ders ${b.next.start}`;
  } else {
    title = 'Dersler bitti';
    right = `Son zil ${last.end}`;
  }
  const secNow = day.now.secondsOfDay;
  const done = (p: Period) => toMin(p.end) * 60 <= secNow;
  return (
    <Glass style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
        <Text style={{ flex: 1, fontSize: font.base, fontWeight: '800', color: W }} numberOfLines={1}>
          {title}
        </Text>
        <Text style={{ fontSize: font.md, fontWeight: '600', color: W70, fontVariant: ['tabular-nums'] }} numberOfLines={1}>
          {right}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {periods.map((p) => {
          const on = p.no === current;
          return (
            <View key={`${p.no}-${p.start}`} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
              <View style={{ alignSelf: 'stretch', height: 6, borderRadius: 3, backgroundColor: on ? W : done(p) ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.2)' }} />
              <Text style={{ fontSize: font.xs, fontWeight: on ? '800' : '600', color: on ? W : 'rgba(255,255,255,0.6)' }}>{p.no}</Text>
            </View>
          );
        })}
      </View>
    </Glass>
  );
}

/** Karttaki küçük renkli simge kutusu */
export function IconChip({ name, bg, fg, size = 38 }: { name: IconName; bg: string; fg: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: Math.round(size / 3.2), backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={name} size={Math.round(size * 0.5)} color={fg} />
    </View>
  );
}

/** Beyaz bilgi kartı: solda simge, başlık ve alt satır; dokununca ilgili ekran */
export function InfoCard({
  icon,
  chip,
  title,
  sub,
  onPress,
  compact,
  style,
  titleColor,
}: {
  icon: IconName;
  chip: { bg: string; fg: string };
  title: string;
  sub?: string | null;
  onPress?: () => void;
  /** Yan yana iki kart: simge üstte, yazılar altında */
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
  titleColor?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [
        { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 20, padding: 14, opacity: pressed ? 0.85 : 1 },
        compact ? { flex: 1, gap: 8 } : { flexDirection: 'row', alignItems: 'center', gap: 12 },
        style,
      ]}
    >
      <IconChip name={icon} bg={chip.bg} fg={chip.fg} size={compact ? 34 : 38} />
      <View style={{ flex: compact ? undefined : 1, minWidth: 0 }}>
        <Text style={{ fontSize: font.base, fontWeight: '800', color: titleColor ?? colors.ink }} numberOfLines={2}>
          {title}
        </Text>
        {sub ? (
          <Text style={{ fontSize: font.sm, color: colors.muted, marginTop: 1 }} numberOfLines={compact ? 2 : 3}>
            {sub}
          </Text>
        ) : null}
      </View>
      {!compact && onPress ? <Icon name="chevron-forward" size={18} color={colors.subtle} /> : null}
    </Pressable>
  );
}
