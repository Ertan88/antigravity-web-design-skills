import { bellStarts, dialLabels, dialPick, dialPos, type DialMode } from '@okulpano/shared/clockDial';
import { useEffect, useRef, useState } from 'react';
import { Pressable, View, type GestureResponderEvent } from 'react-native';
import Svg, { Circle, Line, Text as SvgText } from 'react-native-svg';
import { useMeToday } from './data.ts';
import { Sheet } from './sheet.tsx';
import { Text } from './text.tsx';
import { colors, dark, font } from './theme.ts';
import { Button, Icon, styles } from './ui.tsx';

/*
 * Saat seçimi (tasarım B): kutuya dokununca alttan kadran açılır. Önce saat (dış halka 1–12, iç halka 13–00),
 * sonra kadran kendiliğinden dakikaya geçer (dokununca 5'er, sürükleyince 1'er). Üstte okulun ders başı saatleri
 * tek dokunuşla seçilir. Bütün projede saat alanları bunu kullanır.
 */

const SIZE = 264;
const R = SIZE / 2 - 6;
const two = (n: number) => String(n).padStart(2, '0');
const parse = (v: string | null | undefined) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v ?? '');
  return m ? { h: Math.min(23, Number(m[1])), m: Math.min(59, Number(m[2])) } : null;
};

function Dial({ mode, value, onChange, onDone }: { mode: DialMode; value: number; onChange: (v: number) => void; onDone: () => void }) {
  const moved = useRef(false);
  const pick = (e: GestureResponderEvent, step: number) => {
    const { locationX, locationY } = e.nativeEvent;
    onChange(dialPick(locationX - SIZE / 2, locationY - SIZE / 2, R, mode, step));
  };
  const sel = dialPos(value, mode, R);
  return (
    <View
      style={{ width: SIZE, height: SIZE, alignSelf: 'center' }}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => {
        moved.current = false;
        pick(e, mode === 'minute' ? 5 : 1);
      }}
      onResponderMove={(e) => {
        moved.current = true;
        pick(e, 1);
      }}
      onResponderRelease={onDone}
    >
      <Svg width={SIZE} height={SIZE} pointerEvents="none">
        <Circle cx={SIZE / 2} cy={SIZE / 2} r={R} fill={colors.primarySoft} />
        <Line x1={SIZE / 2} y1={SIZE / 2} x2={SIZE / 2 + sel.x} y2={SIZE / 2 + sel.y} stroke={colors.info} strokeWidth={2} />
        <Circle cx={SIZE / 2} cy={SIZE / 2} r={3.5} fill={colors.info} />
        <Circle cx={SIZE / 2 + sel.x} cy={SIZE / 2 + sel.y} r={17} fill={colors.info} />
        {dialLabels(mode).map((l) => {
          const p = dialPos(l.value, mode, R);
          const on = l.value === value;
          return (
            <SvgText
              key={`${mode}${l.value}`}
              x={SIZE / 2 + p.x}
              y={SIZE / 2 + p.y + (p.inner ? 4 : 5)}
              fontSize={p.inner ? 11.5 : 14}
              fontWeight="800"
              textAnchor="middle"
              fill={on ? (dark ? '#0b1220' : '#fff') : p.inner ? colors.muted : colors.ink}
            >
              {l.label}
            </SvgText>
          );
        })}
      </Svg>
    </View>
  );
}

export function TimePickSheet({ open, title, value, onPick, onClose, bells = true }: { open: boolean; title: string; value: string | null; onPick: (v: string) => void; onClose: () => void; bells?: boolean }) {
  const today = useMeToday();
  const starts = bells ? bellStarts(today.data?.bellSchedules) : [];
  const [h, setH] = useState(8);
  const [m, setM] = useState(30);
  const [mode, setMode] = useState<DialMode>('hour');
  useEffect(() => {
    if (!open) return;
    const p = parse(value) ?? { h: 8, m: 30 };
    setH(p.h);
    setM(p.m);
    setMode('hour');
  }, [open, value]);
  const cur = `${two(h)}:${two(m)}`;
  const part = (label: string, on: boolean, press: () => void) => (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={press} style={{ paddingHorizontal: 12, paddingVertical: 2, borderRadius: 14, backgroundColor: on ? colors.infoSoft : colors.primarySoft }}>
      <Text style={{ fontSize: 44, fontWeight: '800', color: on ? colors.info : colors.ink, fontVariant: ['tabular-nums'] }}>{label}</Text>
    </Pressable>
  );
  return (
    <Sheet open={open} onClose={onClose}>
      <View style={{ gap: 10 }}>
        <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>{title}</Text>
        <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 }}>
          {part(two(h), mode === 'hour', () => setMode('hour'))}
          <Text style={{ fontSize: 40, fontWeight: '800', color: colors.ink }}>:</Text>
          {part(two(m), mode === 'minute', () => setMode('minute'))}
        </View>
        {starts.length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 }}>
            {starts.map((s) => {
              const on = s === cur;
              return (
                <Pressable
                  key={s}
                  accessibilityRole="button"
                  accessibilityLabel={`Ders başı ${s}`}
                  onPress={() => {
                    const p = parse(s)!;
                    setH(p.h);
                    setM(p.m);
                  }}
                  style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 99, backgroundColor: on ? colors.primary : colors.primarySoft }}
                >
                  <Text style={{ fontSize: font.sm, fontWeight: '800', color: on ? colors.onPrimary : colors.ink }}>{s}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
        <Dial mode={mode} value={mode === 'hour' ? h : m} onChange={mode === 'hour' ? setH : setM} onDone={() => mode === 'hour' && setMode('minute')} />
        {starts.length > 0 && <Text style={{ fontSize: font.sm, color: colors.faint, textAlign: 'center' }}>Üstteki saatler okulun ders başları</Text>}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button variant="secondary" onPress={onClose}>
            Vazgeç
          </Button>
          <Button onPress={() => onPick(cur)} style={{ flex: 1 }}>
            Tamam
          </Button>
        </View>
      </View>
    </Sheet>
  );
}

/** Saat kutusu: yazı kutusu gibi görünür, dokununca kadran açılır */
export function TimeField({ label, value, onChange, placeholder = 'Seçin', clearable, bells = true }: { label: string; value: string | null; onChange: (v: string | null) => void; placeholder?: string; clearable?: boolean; bells?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value ?? 'seçilmedi'}`}
        onPress={() => setOpen(true)}
        style={[styles.input, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}
      >
        <Text style={{ fontSize: font.lg, fontWeight: '700', color: value ? colors.ink : colors.subtle, fontVariant: ['tabular-nums'] }}>{value ?? placeholder}</Text>
        {clearable && value ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`${label} temizle`} hitSlop={10} onPress={() => onChange(null)}>
            <Icon name="close" size={18} color={colors.faint} />
          </Pressable>
        ) : (
          <Icon name="time-outline" size={18} color={colors.faint} />
        )}
      </Pressable>
      <TimePickSheet
        open={open}
        title={label}
        value={value}
        bells={bells}
        onClose={() => setOpen(false)}
        onPick={(v) => {
          onChange(v);
          setOpen(false);
        }}
      />
    </View>
  );
}
