import { PASSWORD_LEVELS, passwordLevel, passwordRules, schoolFullName, type PasswordRule } from '@okulpano/shared';
import { View } from 'react-native';
import { colors, font } from './theme.ts';
import { Icon, T } from './ui.tsx';

type Context = (string | null | undefined)[];

/** Kişinin şifresinde geçerse kolay tahmin edilen bilgiler: ad, e-posta, okul adları */
export const passwordContext = (me: { user: { fullName: string; email: string }; schools: { name: string; schoolType?: string | null }[] } | null | undefined): Context =>
  me ? [me.user.fullName, me.user.email, ...me.schools.map((s) => schoolFullName(s.name, s.schoolType))] : [];

/** Yeni şifre kutularının altında: güç çubuğu ve kural listesi (paneldeki PasswordRules ile aynı) */
export function PasswordRules({ password, context, extra = [] }: { password: string; context?: Context; extra?: { label: string; ok: boolean | null }[] }) {
  const level = passwordLevel(password, context);
  const fill = ['', colors.danger, colors.warning, colors.success, colors.success][level];
  const list: (Omit<PasswordRule, 'ok'> & { ok: boolean | null })[] = [...passwordRules(password, context), ...extra];
  return (
    <View style={{ gap: 10 }}>
      <View accessible accessibilityRole="image" accessibilityLabel={level ? `Şifre gücü: ${PASSWORD_LEVELS[level]}` : 'Şifre gücü'} style={{ flexDirection: 'row', gap: 6 }}>
        {[1, 2, 3, 4].map((n) => (
          <View key={n} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: n <= level ? fill : colors.borderStrong }} />
        ))}
      </View>
      <View style={{ gap: 5 }}>
        {list.map((r) => {
          const color = r.ok ? colors.success : r.bad ? colors.danger : colors.muted;
          return (
            <View key={r.label} accessible accessibilityLabel={`${r.label}${r.ok ? ' (tamam)' : ''}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              {r.ok || r.bad ? <Icon name={r.ok ? 'checkmark' : 'close'} size={15} color={color} /> : <View style={{ width: 6, height: 6, borderRadius: 3, marginHorizontal: 4.5, backgroundColor: color }} />}
              <T size={font.sm} weight="700" color={color}>
                {r.label}
              </T>
            </View>
          );
        })}
      </View>
    </View>
  );
}
