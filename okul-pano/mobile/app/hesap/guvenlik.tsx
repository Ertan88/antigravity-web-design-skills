import { errorText, mfaGuide } from '@okulpano/shared';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { AccountCard } from '../../src/accountCard.tsx';
import { api } from '../../src/api.ts';
import { useAuth } from '../../src/auth.tsx';
import { timeAgo } from '../../src/day.ts';
import { PasskeyCard } from '../../src/passkey.tsx';
import { SECURITY_KEY, useSecurity } from '../../src/security.ts';
import { colors, font, tiles } from '../../src/theme.ts';
import { Badge, Banner, Button, Card, ErrorNote, Icon, ListRow, Loading, Screen, SectionTitle, T, confirm } from '../../src/ui.tsx';

/** Güvenlik sayfası (eski bağlantılar ve bildirimler için): içerik Hesabım'daki ile aynı */
export default function Guvenlik() {
  return (
    <Screen back title="Güvenlik">
      <AccountCard />
      <SecurityContent />
    </Screen>
  );
}

const GUIDE_ICONS = { app: ['phone-portrait-outline', 'sky'], add: ['qr-code-outline', 'sun'], code: ['shield-checkmark-outline', 'mint'] } as const;

/** İki adımlı doğrulama satırının altında açılır kapanır kısa kullanım (tasarım B) */
function MfaGuide({ last }: { last: boolean }) {
  const [open, setOpen] = useState(false);
  const guide = mfaGuide('phone');
  return (
    <View style={{ borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.divider }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 48, opacity: pressed ? 0.7 : 1 })}
      >
        <T weight="700">{guide.title}</T>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.faint} />
      </Pressable>
      {open && (
        <View style={{ gap: 10, paddingBottom: 14 }}>
          {guide.steps.map((s) => {
            const [icon, tone] = GUIDE_ICONS[s.key];
            return (
              <View key={s.key} style={{ flexDirection: 'row', gap: 12, padding: 12, borderRadius: 16, backgroundColor: colors.primarySoft }}>
                <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: tiles[tone].bg }}>
                  <Icon name={icon} size={20} color={tiles[tone].fg} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <T weight="700">{s.title}</T>
                  <T size={font.md} color={colors.muted}>
                    {s.text}
                  </T>
                </View>
              </View>
            );
          })}
          <T size={font.md} color={colors.muted}>
            <T size={font.md} weight="700">
              {guide.lost.title}
            </T>{' '}
            {guide.lost.text}
          </T>
        </View>
      )}
    </View>
  );
}

/** Hesabım › Güvenlik: şifre, iki adımlı doğrulama ve açık oturumlar bir arada */
export function SecurityContent() {
  const { me } = useAuth();
  const q = useSecurity();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const mfa = q.data?.mfa;
  const sessions = q.data?.sessions ?? [];
  const others = sessions.filter((s) => !s.current);

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setMessage(null);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: SECURITY_KEY });
    } catch (err) {
      setMessage(errorText(err, 'İşlem yapılamadı'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      {me?.user.mfaRequired && !me.user.mfaEnabled && (
        <Banner icon="shield-checkmark-outline" tone="warning" title="İki adımlı doğrulama zorunlu" text="Platform hesabında açana kadar platform ekranları kapalı kalır." />
      )}
      <Card style={{ paddingVertical: 4, gap: 0 }}>
        <ListRow tile={{ icon: 'lock-closed-outline', tone: 'lilac' }} title="Şifre" subtitle="Değiştirince diğer cihazlardaki oturumlar kapanır" onPress={() => router.push('/hesap/sifre')} />
        <ListRow
          tile={{ icon: 'shield-checkmark-outline', tone: 'mint' }}
          title="İki adımlı doğrulama"
          subtitle={!mfa ? '…' : mfa.enabled ? `Açık · ${mfa.recoveryLeft} yedek kod` : mfa.required ? 'Kapalı · bu hesapta zorunlu' : 'Kapalı'}
          onPress={() => router.push('/hesap/dogrulama')}
        />
        <MfaGuide last={Boolean(me?.user.isSuperAdmin)} />
        {!me?.user.isSuperAdmin && <ListRow tile={{ icon: 'trash-outline', tone: 'rose' }} title="Hesabı sil" subtitle="Giriş hesabınız silinir; okul kayıtları kalır" onPress={() => router.push('/hesap/sil')} last />}
      </Card>

      <PasskeyCard />

      <View style={{ gap: 6 }}>
        <SectionTitle>Açık oturumlar</SectionTitle>
        {q.isLoading ? (
          <Loading />
        ) : q.error ? (
          <ErrorNote error={q.error} />
        ) : (
          <Card style={{ paddingVertical: 4, gap: 0 }}>
            {sessions.map((s, i) => (
              <View key={s.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderColor: colors.border }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <T weight="700">{s.device}</T>
                    {s.current && <Badge tone="success">Bu cihaz</Badge>}
                  </View>
                  <T size={font.md} color={colors.muted}>
                    {s.current ? 'Şu an kullanılıyor' : `Son kullanım: ${timeAgo(s.lastUsedAt)}`}
                  </T>
                </View>
                {!s.current && (
                  <Button size="sm" variant="delete" loading={busy === s.id} disabled={Boolean(busy)} onPress={() => void run(s.id, () => api(`/api/me/sessions/${s.id}`, { method: 'DELETE' }))}>
                    Kapat
                  </Button>
                )}
              </View>
            ))}
          </Card>
        )}
        {others.length > 0 && (
          <View style={{ gap: 6, marginTop: 6 }}>
            <Button
              variant="delete"
              loading={busy === 'others'}
              disabled={Boolean(busy)}
              onPress={() =>
                void confirm({ title: 'Diğer cihazlardan çıkılsın mı?', message: 'Bu telefon dışındaki bütün oturumlar kapanır; hatırlanan cihazlar da unutulur.', confirmLabel: 'Çık' }).then(
                  async (ok) => {
                    if (ok) await run('others', () => api('/api/me/sessions/others', { method: 'POST', body: {} }));
                  },
                )
              }
            >
              Diğer bütün cihazlardan çık
            </Button>
            <T size={font.sm} color={colors.muted}>
              Konum ve internet adresi tutulmaz; cihaz adı tarayıcı ya da uygulama bilgisinden çıkarılır.
            </T>
          </View>
        )}
        {message && (
          <T size={font.md} weight="600" color={colors.danger}>
            {message}
          </T>
        )}
      </View>
    </>
  );
}
