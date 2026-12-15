import { errorText } from '@okulpano/shared';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { loginPasswordHint, setInitialPassword } from '../src/api.ts';
import { useAuth } from '../src/auth.tsx';
import { colors, font } from '../src/theme.ts';
import { Button, Field, Icon, Screen, T } from '../src/ui.tsx';

/** Şifre kuralları (sunucudaki initialPasswordSchema ile aynı) */
function rules(password: string, temp: string | null) {
  return [
    { label: 'En az 8 karakter', ok: password.length >= 8 },
    { label: 'Rakam var', ok: /\d/.test(password) },
    // Geçici şifre bilinmiyorsa (uygulama yeniden açıldı) bu madde kaydederken sunucuda denetlenir
    { label: 'Geçici şifreden farklı', ok: temp === null ? null : password.length > 0 && password !== temp },
  ];
}

/**
 * Geçici şifreyle (idarenin verdiği ya da sıfırladığı şifreyle) giriş yapan kişi, uygulama açılmadan önce yalnızca
 * kendisinin bildiği bir şifre belirler. Geri dönülemez; yalnızca çıkış yapılabilir.
 */
export default function SifreBelirle() {
  const { me, reloadMe, signOut } = useAuth();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = rules(password, loginPasswordHint());
  const mismatch = repeat.length > 0 && repeat !== password;

  const save = async () => {
    setError(null);
    if (list.some((r) => r.ok === false)) return setError('Şifre aşağıdaki kurallara uymuyor.');
    if (password !== repeat) return setError('İki şifre aynı değil.');
    setBusy(true);
    try {
      await setInitialPassword(password);
      // Açılış denetimi (app/_layout.tsx) bayrak kalkınca ana ekrana geçirir
      await reloadMe();
    } catch (err) {
      setError(errorText(err, 'Şifre kaydedilemedi'));
      setBusy(false);
    }
  };

  return (
    <Screen
      title="Kendi şifrenizi belirleyin"
      subtitle="Hesabınız geçici şifreyle açıldı. Devam etmek için yalnızca sizin bildiğiniz bir şifre belirleyin."
      footer={
        <>
          {error && (
            <T size={font.md} weight="600" color={colors.danger} style={{ textAlign: 'center' }}>
              {error}
            </T>
          )}
          <Button size="lg" loading={busy} disabled={!password || !repeat} onPress={() => void save()}>
            Şifreyi kaydet ve devam et
          </Button>
          <Pressable accessibilityRole="button" onPress={() => void signOut()} hitSlop={8} style={{ alignSelf: 'center', paddingVertical: 8 }}>
            <T size={font.md} weight="700" color={colors.muted} style={{ textDecorationLine: 'underline' }}>
              Çıkış yap
            </T>
          </Pressable>
        </>
      }
    >
      {me && (
        <T size={font.sm} weight="600" color={colors.muted}>
          {me.user.email}
        </T>
      )}
      <Field label="Yeni şifre" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" autoFocus />
      <Field label="Yeni şifre (tekrar)" value={repeat} onChangeText={setRepeat} secureTextEntry autoComplete="new-password" error={mismatch ? 'İki şifre aynı değil.' : undefined} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 6 }} accessibilityLabel="Şifre kuralları">
        {list.map((r) => (
          <View key={r.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            {r.ok ? <Icon name="checkmark" size={15} color={colors.success} /> : <View style={{ width: 6, height: 6, borderRadius: 3, marginHorizontal: 4, backgroundColor: colors.muted }} />}
            <T size={font.sm} weight="700" color={r.ok ? colors.success : colors.muted}>
              {r.label}
            </T>
          </View>
        ))}
      </View>
    </Screen>
  );
}
