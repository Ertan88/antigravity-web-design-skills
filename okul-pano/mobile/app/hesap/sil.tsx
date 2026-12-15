import { errorText, schoolFullName } from '@okulpano/shared';
import { useState } from 'react';
import { Linking, Platform, View } from 'react-native';
import { api } from '../../src/api.ts';
import { useAuth } from '../../src/auth.tsx';
import { colors, font } from '../../src/theme.ts';
import { Banner, Button, Card, Field, Icon, Screen, T, confirm } from '../../src/ui.tsx';

const GOES = ['Giriş hesabınız (e-posta ve şifre)', 'Oturumlarınız, bildirimleriniz ve kayıtlı cihazlarınız', 'Duyuru taslaklarınız ve kişisel ayarlarınız'];
const STAYS = ['Okulun kayıtları (öğretmen kaydı, ders programı, nöbet, duyurular)', 'Okulun işlem geçmişi'];

/** Hesabım › Güvenlik › Hesabı sil: şifreyle ve basılı tutarak. Müdür önce müdürlüğü web panelinden devreder. */
export default function HesapSil() {
  const { me, server, signOut } = useAuth();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const owned = (me?.schools ?? []).filter((s) => s.role === 'owner' && !s.support);

  const remove = async () => {
    const ok = await confirm({
      title: 'Hesabınız silinsin mi?',
      message: 'Giriş hesabınız ve kişisel kayıtlarınız silinir. Bu işlem geri alınamaz.',
      tone: 'danger',
      hold: true,
      holdLabel: 'Silmek için basılı tutun',
    });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    try {
      await api('/api/me', { method: 'DELETE', body: { password } });
      await signOut();
    } catch (err) {
      setMessage(errorText(err, 'Hesap silinemedi'));
      setBusy(false);
    }
  };

  const openPanel = () => {
    const url = `${server.replace(/\/$/, '')}/admin/kullanicilar`;
    if (Platform.OS === 'web') window.location.assign('/admin/kullanicilar');
    else void Linking.openURL(url);
  };

  return (
    <Screen
      back
      title="Hesabı sil"
      footer={
        owned.length ? undefined : (
          <>
            {message && (
              <T size={font.md} weight="600" color={colors.danger} style={{ textAlign: 'center' }}>
                {message}
              </T>
            )}
            <Button size="lg" variant="delete" loading={busy} disabled={!password} onPress={() => void remove()}>
              Hesabı sil
            </Button>
          </>
        )
      }
    >
      <Card style={{ gap: 8 }}>
        {GOES.map((t) => (
          <View key={t} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
            <Icon name="close" size={18} color={colors.danger} />
            <T style={{ flex: 1 }}>Silinir: {t}</T>
          </View>
        ))}
        {STAYS.map((t) => (
          <View key={t} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
            <Icon name="checkmark-circle-outline" size={18} color={colors.success} />
            <T style={{ flex: 1 }}>Okulda kalır: {t}</T>
          </View>
        ))}
      </Card>
      {owned.length ? (
        <>
          <Banner
            icon="swap-horizontal-outline"
            tone="warning"
            title="Önce müdürlüğü devredin"
            text={`${owned.map((s) => schoolFullName(s.name, s.schoolType)).join(', ')}. Devir web panelinde Kişiler ve Yetkiler sayfasında yapılır.`}
          />
          <Button variant="secondary" onPress={openPanel}>
            Devret
          </Button>
        </>
      ) : (
        <Field label="Şifreniz" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" help="Bu işlem geri alınamaz." />
      )}
    </Screen>
  );
}
