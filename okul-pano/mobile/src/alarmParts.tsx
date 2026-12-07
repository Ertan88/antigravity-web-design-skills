import { Pressable, View } from 'react-native';
import { DAY_LONG, DAY_SHORT, type MyAlarm } from './alarms.ts';
import { centeredText, Text } from './text.tsx';
import { colors } from './theme.ts';
import { Icon, type IconName } from './ui.tsx';

/** Başlığın sağındaki koyu kare düğme (ör. "+" alarm ekle) */
export function HeaderSquare({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 14, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.85 : 1 })}
    >
      <Icon name={icon} size={24} color={colors.onPrimary} strokeWidth={2.4} />
    </Pressable>
  );
}

/** Grubun zil düğmesi: dolu marka rengi = en az bir alarm açık; kesik çerçeveli üstü çizili zil = hepsi kapalı */
export function GroupBell({ on, name, onPress, size = 48 }: { on: boolean; name: string; onPress: () => void; size?: number }) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel={`${name} grubunun bütün alarmları`}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.3),
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: on ? colors.brand : colors.primarySoft,
        borderWidth: on ? 0 : 1.5,
        borderStyle: on ? undefined : 'dashed',
        borderColor: colors.borderStrong,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Icon name={on ? 'notifications-outline' : 'notifications-off-outline'} size={Math.round(size * 0.46)} color={on ? colors.onBrand : colors.subtle} />
    </Pressable>
  );
}

/** Alarm saatinin hapı: açık marka zemininde, kapalı soluk ve üstü çizili */
export function TimePill({ alarm }: { alarm: MyAlarm }) {
  return (
    <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 99, backgroundColor: alarm.on ? colors.brandSoft : colors.primarySoft }}>
      <Text style={{ fontSize: 13.5, fontWeight: '800', color: alarm.on ? colors.brand : colors.subtle, textDecorationLine: alarm.on ? 'none' : 'line-through', fontVariant: ['tabular-nums'] }}>
        {alarm.time}
      </Text>
    </View>
  );
}

/** Gün seçimi: kısa adlar tek satırda, cumartesi ve pazar kırmızı; istenirse en sağda takvim düğmesi */
export function DayRow({ days, onToggle, calendar }: { days: number[]; onToggle: (d: number) => void; calendar?: { on: boolean; onPress: () => void } }) {
  return (
    <View style={{ flexDirection: 'row', gap: 5 }}>
      {[1, 2, 3, 4, 5, 6, 7].map((d) => {
        const on = days.includes(d);
        return (
          <Pressable
            key={d}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            accessibilityLabel={DAY_LONG[d]}
            onPress={() => onToggle(d)}
            style={{
              flex: 1,
              height: 40,
              borderRadius: 12,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: on ? colors.primary : colors.card,
              borderWidth: 1,
              borderColor: on ? colors.primary : colors.border,
            }}
          >
            <Text style={{ ...centeredText(13), fontWeight: '800', color: on ? colors.onPrimary : d >= 6 ? colors.danger : colors.ink }}>{DAY_SHORT[d]}</Text>
          </Pressable>
        );
      })}
      {calendar && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: calendar.on }}
          accessibilityLabel="Takvimden özel gün seç"
          onPress={calendar.onPress}
          style={{
            width: 44,
            height: 40,
            marginLeft: 3,
            borderRadius: 12,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: calendar.on ? colors.brand : colors.card,
            borderWidth: 1,
            borderColor: calendar.on ? colors.brand : colors.borderStrong,
          }}
        >
          <Icon name="calendar-event" size={20} color={calendar.on ? colors.onBrand : colors.ink} />
        </Pressable>
      )}
    </View>
  );
}
