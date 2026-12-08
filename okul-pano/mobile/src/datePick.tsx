import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Sheet } from './sheet.tsx';
import { centeredText, Text } from './text.tsx';
import { colors, font } from './theme.ts';
import { Button, Icon, styles } from './ui.tsx';

const WEEK = ['Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct', 'Pz'];
const monthFmt = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric' });

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * Takvimden gün seçimi (alt sayfa): ay ay ileri / geri, haftalar pazartesiyle başlar. `min` öncesi günler seçilemez.
 * Ek paket gerektirmez; uygulamada ve web sürümünde aynı görünür.
 */
export function DatePickSheet({
  open,
  title,
  value,
  min,
  max,
  hint,
  onPick,
  onClose,
  pickLabel,
}: {
  open: boolean;
  title: string;
  value: Date | null;
  min?: Date;
  /** Bu günden sonrası seçilemez (ör. geriye dönük gözlemde bugün) */
  max?: Date;
  hint?: string;
  onPick: (day: Date) => void;
  onClose: () => void;
  /** Verilirse gün önce işaretlenir, bu düğmeyle seçilir (Vazgeç ile yan yana); hafta sonu kırmızı yazılır */
  pickLabel?: string;
}) {
  const today = startOfDay(new Date());
  const [chosen, setChosen] = useState<Date | null>(value);
  const [month, setMonth] = useState(() => {
    const base = value ?? today;
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });
  const lead = (month.getDay() + 6) % 7;
  const daysIn = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (Date | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length: daysIn }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))];
  while (cells.length % 7) cells.push(null);
  const floor = min ? startOfDay(min) : null;
  const ceil = max ? startOfDay(max) : null;
  useEffect(() => {
    if (open) {
      setChosen(value);
      const base = value ?? today;
      setMonth(new Date(base.getFullYear(), base.getMonth(), 1));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));

  return (
    <Sheet open={open} onClose={onClose}>
      <View style={{ gap: 12 }}>
        {title ? <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>{title}</Text> : null}
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Önceki ay" onPress={() => shift(-1)} hitSlop={10} style={{ padding: 6 }}>
            <Icon name="chevron-back" size={22} />
          </Pressable>
          <Text style={{ flex: 1, textAlign: 'center', fontSize: font.lg, fontWeight: '800', color: colors.ink }}>{monthFmt.format(month)}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Sonraki ay" onPress={() => shift(1)} hitSlop={10} style={{ padding: 6 }}>
            <Icon name="chevron-forward" size={22} />
          </Pressable>
        </View>
        <View style={{ flexDirection: 'row' }}>
          {WEEK.map((d) => (
            <Text key={d} style={{ flex: 1, textAlign: 'center', fontSize: font.sm, fontWeight: '700', color: colors.faint }}>
              {d}
            </Text>
          ))}
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {cells.map((d, i) => {
            if (!d) return <View key={`e${i}`} style={{ width: `${100 / 7}%`, height: 44 }} />;
            const disabled = (floor ? d < floor : false) || (ceil ? d > ceil : false);
            const mark = pickLabel ? chosen : value;
            const selected = mark ? sameDay(d, mark) : false;
            const weekend = Boolean(pickLabel) && (d.getDay() === 0 || d.getDay() === 6);
            const isToday = sameDay(d, today);
            return (
              <View key={d.toISOString()} style={{ width: `${100 / 7}%`, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected, disabled }}
                  accessibilityLabel={d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' })}
                  disabled={disabled}
                  onPress={() => (pickLabel ? setChosen(d) : onPick(d))}
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 20,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: selected ? colors.primary : 'transparent',
                    borderWidth: isToday && !selected ? 1 : 0,
                    borderColor: colors.borderStrong,
                  }}
                >
                  <Text style={{ ...centeredText(15), fontWeight: selected ? '800' : '600', color: selected ? colors.onPrimary : disabled ? colors.subtle : weekend ? colors.danger : colors.ink, opacity: disabled ? 0.5 : 1 }}>{d.getDate()}</Text>
                </Pressable>
              </View>
            );
          })}
        </View>
        {hint ? <Text style={{ fontSize: font.sm, color: colors.faint }}>{hint}</Text> : null}
        {pickLabel ? (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button variant="secondary" style={{ flex: 1 }} onPress={onClose}>
              Vazgeç
            </Button>
            <Button style={{ flex: 1 }} disabled={!chosen} onPress={() => chosen && onPick(chosen)}>
              {pickLabel}
            </Button>
          </View>
        ) : (
          <Button variant="secondary" onPress={onClose}>
            Vazgeç
          </Button>
        )}
      </View>
    </Sheet>
  );
}

const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dateOf = (iso: string) => new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
const longFmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', weekday: 'short' });

/** Tarih kutusu (ISO "2026-10-29"): yazı kutusu gibi görünür, dokununca takvim açılır */
export function DateField({ label, value, onChange, min, max, clearable, placeholder = 'Seçin' }: { label: string; value: string | null; onChange: (v: string | null) => void; min?: string; max?: string; clearable?: boolean; placeholder?: string }) {
  const [open, setOpen] = useState(false);
  const valid = value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${valid ? longFmt.format(dateOf(valid)) : 'seçilmedi'}`}
        onPress={() => setOpen(true)}
        style={[styles.input, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}
      >
        <Text style={{ fontSize: font.lg, fontWeight: '700', color: valid ? colors.ink : colors.subtle }} numberOfLines={1}>
          {valid ? longFmt.format(dateOf(valid)) : placeholder}
        </Text>
        {clearable && valid ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`${label} temizle`} hitSlop={10} onPress={() => onChange(null)}>
            <Icon name="close" size={18} color={colors.faint} />
          </Pressable>
        ) : (
          <Icon name="calendar-outline" size={18} color={colors.faint} />
        )}
      </Pressable>
      <DatePickSheet
        open={open}
        title={label}
        value={valid ? dateOf(valid) : null}
        min={min ? dateOf(min) : undefined}
        max={max ? dateOf(max) : undefined}
        onClose={() => setOpen(false)}
        onPick={(d) => {
          onChange(isoOf(d));
          setOpen(false);
        }}
      />
    </View>
  );
}

export { isoOf as isoOfDate, dateOf as dateOfIso };
