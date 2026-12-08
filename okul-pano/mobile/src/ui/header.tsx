import { shortTitle } from '@okulpano/shared';
import { router, usePathname } from 'expo-router';
import { useContext, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { centeredText, Text } from '../text.tsx';
import { type IconName } from '../icons.tsx';
import { SpecialDayStrip } from '../specialDay.tsx';
import { colors, font } from '../theme.ts';
import { shortSchoolName } from '@okulpano/shared/schoolName';
import { dayTitle, greeting, localIso } from '../day.ts';
import { useEmergencyInHeader } from '../tabs.ts';
import { Icon } from './icon.tsx';
import { OnHero } from './shared.tsx';
import { Avatar } from './avatar.tsx';

/**
 * Ana sayfaların başlığı (bütün rollerde aynı): solda baş harf rozeti, okul adı ve rol; sağda yuvarlak
 * düğmeler; altında iki satırlık büyük başlık (ikinci satır soluk).
 */
/**
 * Ana ekran başlığı (bütün roller): avatar, okul ve rol; altında vakte göre karşılama ile ad (kalın), onun altında tarih.
 * Yazılar ekranda az yer kaplasın diye orta boydadır.
 */
export function HomeHeader({ name, school, schoolType, role, children }: { name?: string | null; school?: string | null; schoolType?: string | null; role: string; children?: ReactNode }) {
  const now = new Date();
  const iso = localIso(now);
  const date = `${dayTitle(iso, { weekday: 'long' })}, ${dayTitle(iso, { day: 'numeric', month: 'long', year: 'numeric' })}`;
  const first = name?.trim().split(/\s+/)[0];
  return (
    <View style={{ gap: 14, paddingTop: 8 }}>
      <SpecialDayStrip />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Avatar name={name} />
        <View style={{ flex: 1, minWidth: 0 }}>
          {/* Uzun okul adı kesilmez, iki satıra iner (Acil düğmesi yalnızca simge olduğu için yer açılır) */}
          {school ? (
            <Text style={{ fontSize: font.md, color: colors.faint, fontWeight: '600' }} numberOfLines={2}>
              {shortSchoolName(school, schoolType)}
            </Text>
          ) : null}
          <Text style={{ fontSize: font.lg, color: colors.ink, fontWeight: '800', letterSpacing: -0.2 }} numberOfLines={1}>
            {shortTitle(role)}
          </Text>
        </View>
        <View style={{ marginLeft: -8 }}>
          <EmergencyButton compact />
        </View>
        {children ? <View style={{ flexDirection: 'row', gap: 8 }}>{children}</View> : null}
      </View>
      <View style={{ gap: 2 }}>
        <Text style={{ fontSize: 24, lineHeight: 30, fontWeight: '800', letterSpacing: -0.6, color: colors.ink }} accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
          {greeting(now.getHours())}
          {first ? `, ${first}` : ''}
        </Text>
        <Text style={{ fontSize: font.base, fontWeight: '600', color: colors.muted }} numberOfLines={1}>
          {date}
        </Text>
      </View>
    </View>
  );
}

/**
 * Acil durum düğmesi: alt menüde Acil sekmesi olmayan yetkili kişide (okul müdürü, müdür yardımcısı, görevli öğretmen)
 * her ekranın başlığında kırmızı, yuvarlak simge olarak durur (ana sayfada da; okul adına yer kalsın); Acil ekranının kendisinde görünmez.
 */
export function EmergencyButton({ compact }: { compact?: boolean }) {
  const show = useEmergencyInHeader();
  const pathname = usePathname();
  if (!show || pathname === '/acil') return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Acil durum"
      onPress={() => router.push('/acil')}
      style={({ pressed }) => ({
        height: 44,
        minWidth: 44,
        borderRadius: 22,
        backgroundColor: pressed ? '#be123c' : '#e11d48',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        paddingHorizontal: compact ? 0 : 14,
        marginLeft: compact ? 8 : 0,
      })}
    >
      <Icon name="warning-outline" size={20} color="#fff" />
      {compact ? null : <Text style={{ color: '#fff', fontSize: font.base, fontWeight: '800' }}>Acil</Text>}
    </Pressable>
  );
}

/** Başlıktaki yuvarlak düğme (bildirim, menü); okunmamış varsa sayılı kırmızı rozet */
export function HeaderButton({ icon, label, onPress, badge, glass: glassProp }: { icon: IconName; label: string; onPress: () => void; badge?: number; glass?: boolean }) {
  const glass = useContext(OnHero) || glassProp;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={badge ? `${label}, ${badge} yeni` : label}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: 22,
        borderWidth: 1,
        borderColor: glass ? 'rgba(255,255,255,0.2)' : colors.border,
        backgroundColor: glass ? (pressed ? 'rgba(255,255,255,0.24)' : 'rgba(255,255,255,0.14)') : pressed ? colors.primarySoft : colors.card,
        alignItems: 'center',
        justifyContent: 'center',
      })}
    >
      <Icon name={icon} size={21} color={glass ? '#ffffff' : colors.ink} />
      {badge ? (
        <View
          style={{
            position: 'absolute',
            top: -5,
            right: -5,
            minWidth: 22,
            height: 22,
            borderRadius: 11,
            backgroundColor: colors.danger,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 4,
            borderWidth: 2,
            borderColor: glass ? 'transparent' : colors.bg,
          }}
        >
          {/* Sayı tam ortada (centeredText: Android yazı boşluğu kapalı, yazı tipinin kayması telafi edilir) */}
          <Text style={[centeredText(12), { color: '#fff', fontWeight: '800' }]}>
            {badge > 9 ? '9+' : badge}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}
