import { useEffect, useRef, useState } from 'react';
import { errorText } from '@okulpano/shared';
import { ApiError, deviceAccount } from './api.ts';
import { AccessibilityInfo, Animated, Easing, Modal, Platform, Pressable, View } from 'react-native';
import { maskEmail, type SavedAccount } from './accounts.ts';
import { useAuth } from './auth.tsx';
import { Sheet } from './sheet.tsx';
import { Text } from './text.tsx';
import { colors, radius, font } from './theme.ts';
import { Avatar, confirm, DeleteIconButton, Icon, T } from './ui.tsx';

/** Hesap türü rozeti: platform ve okul hesabı (KVKK: ikisi ayrı hesaptır) */
export function AccountKind({ kind }: { kind: SavedAccount['kind'] }) {
  const platform = kind === 'platform';
  return (
    <View style={{ backgroundColor: platform ? colors.infoSoft : colors.successSoft, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2 }}>
      <Text style={{ fontSize: font.xs, fontWeight: '800', color: platform ? colors.info : colors.success }}>{platform ? 'Platform' : 'Okul'}</Text>
    </View>
  );
}

/** Tek hesap satırı: dokununca o hesaba geçilir; etkin hesap işaretli */
export function AccountRow({
  a,
  active,
  busy,
  unread,
  compact,
  onPress,
  onForget,
}: {
  a: SavedAccount;
  active: boolean;
  busy?: boolean;
  unread?: number;
  /** Giriş ekranı: e-posta yarı gizli, okul ve görev yazmaz */
  compact?: boolean;
  onPress: () => void;
  onForget?: () => void;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: active, busy }}
        accessibilityLabel={`${a.fullName}, ${a.kind === 'platform' ? 'platform hesabı' : 'okul hesabı'}${compact ? '' : `, ${a.email}`}${active ? ', etkin hesap' : ''}`}
        onPress={onPress}
        disabled={active || busy}
        style={({ pressed }) => ({
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          padding: 10,
          borderRadius: radius.md,
          borderWidth: 1,
          borderColor: active ? colors.borderStrong : 'transparent',
          backgroundColor: active ? colors.card : pressed ? colors.primarySoft : 'transparent',
          opacity: busy ? 0.6 : 1,
        })}
      >
        <Avatar name={a.fullName} size={44} />
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.ink, flexShrink: 1 }} numberOfLines={1}>
              {a.fullName}
            </Text>
            <AccountKind kind={a.kind} />
          </View>
          <T size={font.sm} color={colors.muted} lines={1}>
            {compact ? maskEmail(a.email) : a.email}
          </T>
          {!compact && a.kind === 'school' && a.detail ? (
            <T size={font.sm} color={colors.faint} lines={2}>
              {a.detail}
            </T>
          ) : null}
          {!active && !a.refresh && (
            <T size={font.sm} weight="700" color={colors.warning}>
              Oturum kapalı · şifreyle giriş gerekir
            </T>
          )}
        </View>
        {!active && unread ? (
          <View accessibilityLabel={`${unread} okunmamış bildirim`} style={{ minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: font.xs, fontWeight: '800', color: '#fff' }}>{unread > 99 ? '99+' : String(unread)}</Text>
          </View>
        ) : null}
        {active && <Icon name="checkmark" size={20} color={colors.ink} strokeWidth={3} />}
      </Pressable>
      {!active && onForget && <DeleteIconButton label={`${a.email} bu telefondan kaldırılsın`} onPress={onForget} />}
    </View>
  );
}

/**
 * Hesaplar (hızlı hesap geçişi A): bu telefonda kayıtlı hesaplar. Birine dokununca şifre sormadan geçilir;
 * "Hesap ekle" etkin hesabı saklayıp giriş ekranını açar.
 */
export function AccountsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { me, accounts, switchAccount, addAccount, forgetAccount } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);
  const activeId = me?.user.id;
  // Açık olmayan hesapların okunmamış bildirim sayısı (sayfa her açıldığında)
  const [unread, setUnread] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!open) return;
    for (const a of accounts) {
      if (a.userId === activeId || !a.refresh) continue;
      void deviceAccount(a.server, a.refresh, 'summary')
        .then((r) => setUnread((m) => ({ ...m, [a.userId]: r.unread ?? 0 })))
        .catch(() => undefined);
    }
  }, [open, accounts, activeId]);
  const list = [...accounts].sort((a, b) => (a.userId === activeId ? -1 : b.userId === activeId ? 1 : 0));

  const go = async (a: SavedAccount) => {
    if (!a.refresh) {
      onClose();
      // Oturumu gerçekten kapanmış hesap: giriş ekranında e-posta dolu gelir, yalnızca şifre yazılır
      await addAccount(a.email);
      return;
    }
    setBusy(a.userId);
    // Geçiş ekranı hemen kaplar; liste onun altında kapanır. (Önceden liste geçiş boyunca açık kalıyor, geçiş bitince
    // yeni hesabın ana sayfasının üstünde bir an görünüp aşağı kayıyordu.)
    const run = switchAccount(a.userId);
    onClose();
    try {
      await run;
    } catch (e) {
      const offline = e instanceof ApiError && e.status === 0;
      // Geçiş ekranı kapanırken ikinci pencere açılmasın (iOS aynı anda ikisini göstermez)
      await new Promise((r) => setTimeout(r, 350));
      void confirm({
        title: 'Hesaba geçilemedi',
        message: offline ? 'Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin. Şu anki hesabınız açık kaldı.' : errorText(e, 'Lütfen yeniden deneyin.'),
        tone: 'danger',
        icon: offline ? 'wifi-off' : 'warning-outline',
        info: true,
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Sheet open={open} onClose={onClose}>
      <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink, marginBottom: 8 }}>Hesaplar</Text>
      <View style={{ gap: 4 }}>
        {list.map((a) => (
          <AccountRow
            key={`${a.server}|${a.userId}`}
            a={a}
            active={a.userId === activeId}
            busy={busy === a.userId}
            unread={unread[a.userId]}
            onPress={() => void go(a)}
            onForget={() =>
              void confirm('Hesap bu telefondan kaldırılsın mı?', `${a.email} listeden çıkar. Hesap silinmez; yeniden eklemek için şifreyle giriş yapılır.`, 'Kaldır').then(
                (ok) => {
                  if (ok) void forgetAccount(a.userId);
                },
              )
            }
          />
        ))}
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            onClose();
            void addAccount();
          }}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: radius.md, backgroundColor: pressed ? colors.primarySoft : 'transparent' })}
        >
          <View style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 2, borderStyle: 'dashed', borderColor: colors.subtle, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="add" size={22} color={colors.muted} />
          </View>
          <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.ink }}>Hesap ekle</Text>
        </Pressable>
      </View>
      <T size={font.sm} color={colors.faint} style={{ marginTop: 10 }}>
        Hesaplar yalnızca bu telefonda kayıtlıdır. Platform ve okul işlemleri birbirine karışmaz. Telefonunuzda ekran kilidi açık olsun.
      </T>
    </Sheet>
  );
}

/** Hesap değişirken ekranı kaplayan kısa bilgi: hangi hesaba geçildiği açıkça görünür */
/**
 * Hesap geçişinde profil resminin çevresinde dönen halka (tasarım A): ekran donmuş gibi görünmesin. Hareket azaltma
 * açıksa halka dönmez, yavaşça yanıp söner.
 */
function SpinRing({ children }: { children: React.ReactNode }) {
  const t = useRef(new Animated.Value(0)).current;
  const [still, setStill] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled()
      .then(setStill)
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    const native = Platform.OS !== 'web';
    const loop = still
      ? Animated.loop(
          Animated.sequence([
            Animated.timing(t, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: native }),
            Animated.timing(t, { toValue: 0, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: native }),
          ]),
        )
      : Animated.loop(Animated.timing(t, { toValue: 1, duration: 1000, easing: Easing.linear, useNativeDriver: native }));
    t.setValue(0);
    loop.start();
    return () => loop.stop();
  }, [still, t]);
  const SIZE = 90;
  return (
    <View style={{ width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' }} accessibilityRole="progressbar" accessibilityLabel="Yükleniyor">
      <View style={{ position: 'absolute', width: SIZE, height: SIZE, borderRadius: SIZE / 2, borderWidth: 3, borderColor: colors.border }} />
      <Animated.View
        style={{
          position: 'absolute',
          width: SIZE,
          height: SIZE,
          borderRadius: SIZE / 2,
          borderWidth: 3,
          borderColor: 'transparent',
          borderTopColor: colors.primary,
          borderRightColor: colors.primary,
          ...(still ? { opacity: t.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }) } : { transform: [{ rotate: t.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }),
        }}
      />
      {children}
    </View>
  );
}

export function SwitchingOverlay() {
  const { switching } = useAuth();
  if (!switching) return null;
  return (
    // Anında kaplar: altında kapanan hesap listesi görünmez
    <Modal visible transparent animationType="none" statusBarTranslucent>
      <SwitchingView switching={switching} />
    </Modal>
  );
}

/** Geçiş ekranının içi */
export function SwitchingView({ switching }: { switching: NonNullable<ReturnType<typeof useAuth>['switching']> }) {
  return (
      <View accessibilityLiveRegion="polite" style={{ flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24 }}>
        <SpinRing>
          <Avatar name={switching.fullName} size={72} />
        </SpinRing>
        <Text style={{ fontSize: font.xl, fontWeight: '800', color: colors.ink, textAlign: 'center' }}>{switching.fullName}</Text>
        <AccountKind kind={switching.kind} />
        <T color={colors.muted} style={{ textAlign: 'center' }}>
          {switching.kind === 'platform' ? 'Platform hesabına geçiliyor…' : 'Okul hesabına geçiliyor…'}
        </T>
        {/* Okul hesabı: okul adı (türüyle) belirgin, altında ünvan ve branş */}
        {switching.kind === 'school' && switching.school ? (
          <View style={{ alignItems: 'center', gap: 4, marginTop: 4 }}>
            <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink, textAlign: 'center' }}>{switching.school}</Text>
            {switching.role ? (
              <T size={font.base} weight="600" color={colors.muted} style={{ textAlign: 'center' }}>
                {switching.role}
              </T>
            ) : null}
          </View>
        ) : switching.kind === 'school' && switching.detail ? (
          <T size={font.base} weight="600" color={colors.muted} style={{ textAlign: 'center' }}>
            {switching.detail}
          </T>
        ) : null}
      </View>
  );
}
