import { errorText } from '@okulpano/shared';
import { useState } from 'react';
import { Image, Linking, Pressable, View } from 'react-native';
import { Text } from '../src/text.tsx';
import { router } from 'expo-router';
import { DEFAULT_SERVER, normalizeServer, session } from '../src/api.ts';
import { useAuth } from '../src/auth.tsx';
import { AccountRow } from '../src/accountsSheet.tsx';
import { switchAllowed } from '../src/accounts.ts';
import { Sheet } from '../src/sheet.tsx';
// Marka kutusu temadan bağımsızdır (koyu turkuaz); üzerindeki etiketler her iki temada açık pastel renklerle
import { colors, LIGHT_TILES, type TileTone, font } from '../src/theme.ts';
import { Button, Card, Field, Icon, Screen, T, ToggleRow, type IconName } from '../src/ui.tsx';

const FEATURES: { label: string; icon: IconName; tone: TileTone }[] = [
  { label: 'Duyurular', icon: 'megaphone', tone: 'sun' },
  { label: 'Nöbetler', icon: 'shield-checkmark', tone: 'mint' },
  { label: 'Panolar', icon: 'tv', tone: 'sky' },
];

/**
 * Giriş: yalnızca e-posta ve şifre. Sunucu adresi uygulamaya derlemede verilir (EXPO_PUBLIC_API_URL); web sürümünde
 * açıldığı adrestir. Kendi sunucusunu kuran okullar için "Farklı sunucu" ile değiştirilebilir.
 */
export default function Login() {
  const { signIn, signInWithCode, server: saved, accounts, switchAccount } = useAuth();
  // İki adımlı doğrulama (1C): şifreden sonra kod adımı; telefon kutu işaretlenirse 30 gün hatırlanır
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [remember, setRemember] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [server, setServer] = useState(saved || DEFAULT_SERVER);
  const [editServer, setEditServer] = useState(!(saved || DEFAULT_SERVER));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null);
    if (!email.trim() || !password) return setError('E-posta ve şifrenizi yazın.');
    if (!server.trim()) {
      setEditServer(true);
      return setError('Sunucu adresini yazın (Okulyayın panelini açtığınız adres).');
    }
    setBusy(true);
    try {
      const res = await signIn(server, email, password);
      if (res.mfaToken) {
        setMfaToken(res.mfaToken);
        setCode('');
      }
    } catch (err) {
      setError(errorText(err, 'Giriş yapılamadı'));
    } finally {
      setBusy(false);
    }
  };

  const submitCode = async () => {
    if (!mfaToken) return;
    setError(null);
    setBusy(true);
    try {
      await signInWithCode(email, mfaToken, { ...(useRecovery ? { recoveryCode: code.trim() } : { code: code.replace(/\s/g, '') }), remember });
    } catch (err) {
      const msg = errorText(err, 'Giriş yapılamadı');
      if (/yeniden giriş/i.test(msg)) setMfaToken(null);
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <View style={{ gap: 22, paddingTop: 16 }}>
        {/* Marka kutusu: açılış ekranıyla aynı renk; logo, slogan ve uygulamanın renkli etiketleri */}
        <View style={{ backgroundColor: '#0E5E66', borderRadius: 28, padding: 22, gap: 14, overflow: 'hidden' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Image source={require('../assets/icon.png')} style={{ width: 40, height: 40, borderRadius: 12 }} accessibilityIgnoresInvertColors />
            <Text style={{ fontSize: font.xl, fontWeight: '800', letterSpacing: -0.6, color: '#fff' }}>
              okul<Text style={{ color: '#F5B83D' }}>yayın</Text>
            </Text>
          </View>
          <Text style={{ fontSize: 26, lineHeight: 31, fontWeight: '800', letterSpacing: -0.9, color: '#fff' }}>
            Okulunuzun her anı,{'\n'}
            <Text style={{ color: 'rgba(255,255,255,0.6)' }}>tek ekranda.</Text>
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {FEATURES.map((f) => (
              <View key={f.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: LIGHT_TILES[f.tone].bg, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 }}>
                <Icon name={f.icon} size={13} color={LIGHT_TILES[f.tone].fg} />
                <Text style={{ fontSize: font.sm, fontWeight: '800', color: LIGHT_TILES[f.tone].fg }}>{f.label}</Text>
              </View>
            ))}
          </View>
        </View>

        {mfaToken ? (
          <Card style={{ gap: 14 }}>
            <View style={{ gap: 2 }}>
              <Text style={{ fontSize: font.xl, fontWeight: '800', color: colors.ink }} accessibilityRole="header">
                {useRecovery ? 'Yedek kod' : 'Doğrulama kodu'}
              </Text>
              <T color={colors.muted} size={font.md}>
                {useRecovery ? 'Kurulumda aldığınız yedek kodlardan birini girin. Her biri bir kez çalışır.' : 'Doğrulayıcı uygulamadaki 6 haneli kodu girin.'}
              </T>
            </View>
            <Field
              label={useRecovery ? 'Yedek kod' : 'Kod'}
              value={code}
              onChangeText={(v) => setCode(useRecovery ? v.toUpperCase() : v.replace(/[^\d]/g, ''))}
              keyboardType={useRecovery ? 'default' : 'number-pad'}
              autoCapitalize="characters"
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              maxLength={useRecovery ? 12 : 6}
              autoFocus
              onSubmitEditing={() => void submitCode()}
              placeholder={useRecovery ? 'ör. 7KQ2-M9XA' : '123456'}
              style={useRecovery ? undefined : { fontSize: 24, letterSpacing: 8, textAlign: 'center' }}
            />
            <ToggleRow label="Bu telefonu 30 gün hatırla" description="Başkasıyla ortak kullandığınız cihazda açmayın." value={remember} onChange={setRemember} />
            {error && (
              <T color={colors.danger} weight="600" size={font.md}>
                {error}
              </T>
            )}
            <Button size="lg" loading={busy} disabled={!code.trim()} onPress={() => void submitCode()}>
              Giriş yap
            </Button>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Pressable accessibilityRole="button" hitSlop={10} onPress={() => { setUseRecovery((v) => !v); setCode(''); setError(null); }}>
                <T weight="700" size={font.md} color={colors.muted} style={{ textDecorationLine: 'underline' }}>
                  {useRecovery ? 'Doğrulayıcı kodu kullan' : 'Yedek kod kullan'}
                </T>
              </Pressable>
              <Pressable accessibilityRole="button" hitSlop={10} onPress={() => { setMfaToken(null); setCode(''); setUseRecovery(false); setError(null); }}>
                <T weight="700" size={font.md} color={colors.muted} style={{ textDecorationLine: 'underline' }}>
                  Geri dön
                </T>
              </Pressable>
            </View>
          </Card>
        ) : (
        <Card style={{ gap: 14 }}>
          <View style={{ gap: 2 }}>
            <Text style={{ fontSize: font.xl, fontWeight: '800', color: colors.ink }} accessibilityRole="header">
              Giriş yapın
            </Text>
            <T color={colors.muted} size={font.md}>
              Okulunuzun verdiği e-posta ve şifreyle.
            </T>
          </View>
          {editServer && (
            <Field
              label="Sunucu adresi"
              value={server}
              onChangeText={setServer}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              placeholder="ör. pano.okulunuz.k12.tr"
              help="Okulyayın panelini açtığınız adres"
            />
          )}
          <Field
            label="E-posta"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            autoComplete="email"
            textContentType="username"
            returnKeyType="next"
          />
          <View>
            <Field
              label="Şifre"
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!show}
              autoComplete="password"
              textContentType="password"
              onSubmitEditing={() => void submit()}
              returnKeyType="go"
              style={{ paddingRight: 52 }}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={show ? 'Şifreyi gizle' : 'Şifreyi göster'}
              onPress={() => setShow((s) => !s)}
              style={{ position: 'absolute', right: 4, top: 26, width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}
            >
              <Icon name={show ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.muted} />
            </Pressable>
          </View>
          {error && (
            <T color={colors.danger} weight="600" size={font.md}>
              {error}
            </T>
          )}
          <Button size="lg" loading={busy} onPress={() => void submit()}>
            Giriş yap
          </Button>
          {/* İlk giriş: okul idaresinin verdiği tek kullanımlık kodla hesap açılır (kullanıcı adı ya da yazılı şifre yok) */}
          <Button
            variant="secondary"
            icon="key-outline"
            onPress={() => {
              if (server.trim()) void session.setServer(server);
              router.push('/katil');
            }}
          >
            Giriş kodum var
          </Button>
        </Card>
        )}

        {/* Kayıtlı hesaplar (B): giriş ekranında açıkta durmaz; düğmeyle alt sayfada açılır, e-posta yarı gizli, okul ve
            görev yazmaz. Dokununca şifresiz geçilir (oturumu kapanmış olanda e-posta doldurulur). */}
        {/* Yalnızca platform yöneticisinin telefonunda (kayıtlı platform hesabı varsa) görünür */}
        {accounts.length > 0 && switchAllowed(accounts, false) && (
          <Button variant="secondary" icon="people-outline" onPress={() => setAccountsOpen(true)}>
            {`Kayıtlı hesaplar (${accounts.length})`}
          </Button>
        )}
        <Sheet open={accountsOpen} onClose={() => setAccountsOpen(false)}>
          <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink, marginBottom: 8 }}>Kayıtlı hesaplar</Text>
          <View style={{ gap: 4 }}>
            {accounts.map((a) => (
              <AccountRow
                key={`${a.server}|${a.userId}`}
                a={a}
                active={false}
                compact
                busy={switching === a.userId}
                onPress={() => {
                  setError(null);
                  setAccountsOpen(false);
                  if (!a.refresh) {
                    setEmail(a.email);
                    return;
                  }
                  setSwitching(a.userId);
                  switchAccount(a.userId)
                    .catch((e: unknown) => {
                      setEmail(a.email);
                      setError(errorText(e, 'Hesaba geçilemedi'));
                    })
                    .finally(() => setSwitching(null));
                }}
              />
            ))}
          </View>
        </Sheet>

        <View style={{ alignItems: 'center', gap: 2 }}>
          {Boolean(server.trim()) && (
            <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(`${normalizeServer(server)}/admin/kayit`)} style={{ minHeight: 40, justifyContent: 'center', paddingHorizontal: 12 }}>
              <Text style={{ color: colors.muted, fontSize: font.md }}>
                Okulunuz için hesap yok mu? <Text style={{ color: colors.ink, fontWeight: '700' }}>Ücretsiz deneyin</Text>
              </Text>
            </Pressable>
          )}
          {!editServer && (
            <Pressable accessibilityRole="button" onPress={() => setEditServer(true)} style={{ minHeight: 40, justifyContent: 'center', paddingHorizontal: 12 }}>
              <Text style={{ color: colors.faint, fontSize: font.sm }}>Farklı sunucu</Text>
            </Pressable>
          )}
        </View>
      </View>
    </Screen>
  );
}
