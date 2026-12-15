import { errorText } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { api } from './api.ts';
import { useAuth } from './auth.tsx';
import { timeAgo } from './day.ts';
import { onStorageUserChange, userStorage } from './storage.ts';
import { colors, font } from './theme.ts';
import { Badge, Button, Card, DeleteIconButton, SectionTitle, T, confirm } from './ui.tsx';

/*
 * Telefonun web sürümünde (/app) Face ID ya da parmak iziyle tahta açma (tasarım 5A). Tarayıcı bir geçiş anahtarı
 * (WebAuthn) oluşturur; yüz ya da parmak izi telefondan çıkmaz, sunucu yalnızca cihazın imzasını doğrular.
 * Hangi anahtarın bu tarayıcıda olduğu sunucudan bilinemez: kimliği hesaba ait depoda tutulur.
 */
export const PASSKEY_KEY = 'okulpano.passkey';
const listeners = new Set<() => void>();

export const passkeySupported = () => Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function';

/** iPhone ve iPad'de "Face ID", diğerlerinde "Parmak izi" */
export function bioName(): string {
  if (typeof navigator === 'undefined') return 'Parmak izi';
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  return ios ? 'Face ID' : 'Parmak izi';
}

async function setLocalPasskey(id: string | null) {
  await userStorage.set(PASSKEY_KEY, id);
  listeners.forEach((l) => l());
}

/** Bu tarayıcıda tanıtılmış geçiş anahtarının kimliği (yoksa null) */
export function useLocalPasskey(): string | null {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    if (!passkeySupported()) return;
    const read = () => void userStorage.get(PASSKEY_KEY).then(setId);
    read();
    listeners.add(read);
    const off = onStorageUserChange(read);
    return () => {
      listeners.delete(read);
      off();
    };
  }, []);
  return id;
}

/** Tahtayı açarken: sunucudan istek al, tarayıcıya imzalat. Kullanıcı vazgeçerse null. */
export async function passkeyAssertion(optionsPath: string): Promise<Record<string, unknown> | null> {
  const { startAuthentication } = await import('@simplewebauthn/browser');
  const optionsJSON = await api<Parameters<typeof startAuthentication>[0]['optionsJSON']>(optionsPath, { method: 'POST', body: {} });
  try {
    return (await startAuthentication({ optionsJSON })) as unknown as Record<string, unknown>;
  } catch (e) {
    if (e instanceof Error && e.name === 'NotAllowedError') return null;
    throw e;
  }
}

type Passkey = { id: string; deviceName: string | null; createdAt: string; lastUsedAt: string | null };
const LIST_KEY = ['me', 'passkeys'];

/** Hesabım › Bu cihaz: yalnızca telefonun web sürümünde (uygulamada parmak izi zaten telefonun kendisiyle çalışır) */
export function PasskeyCard() {
  const { school } = useAuth();
  const qc = useQueryClient();
  const local = useLocalPasskey();
  const supported = passkeySupported();
  const list = useQuery({ queryKey: LIST_KEY, queryFn: () => api<Passkey[]>('/api/me/passkeys'), enabled: supported });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const name = bioName();

  // Şifre değişince ya da başka cihazdan silinince sunucudaki anahtar gider: bu tarayıcının kaydı da unutulur
  useEffect(() => {
    if (local && list.data && !list.isFetching && !list.data.some((p) => p.id === local)) void setLocalPasskey(null);
  }, [local, list.data, list.isFetching]);

  if (!supported || !school?.teacherId) return null;
  const known = Boolean(local && list.data?.some((p) => p.id === local));

  const register = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const { startRegistration } = await import('@simplewebauthn/browser');
      const optionsJSON = await api<Parameters<typeof startRegistration>[0]['optionsJSON']>('/api/me/passkeys/options', { method: 'POST', body: {} });
      let response;
      try {
        response = await startRegistration({ optionsJSON });
      } catch (e) {
        if (e instanceof Error && e.name === 'NotAllowedError') return;
        if (e instanceof Error && e.name === 'InvalidStateError') return setMessage('Bu cihaz zaten tanıtılmış. Listeden silip yeniden tanıtabilirsiniz.');
        throw e;
      }
      const r = await api<{ id: string }>('/api/me/passkeys', { method: 'POST', body: { response } });
      await qc.invalidateQueries({ queryKey: LIST_KEY });
      await setLocalPasskey(r.id);
    } catch (e) {
      setMessage(errorText(e, 'Cihaz tanıtılamadı'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (p: Passkey) => {
    const ok = await confirm({ title: 'Cihaz kaldırılsın mı?', message: `${p.deviceName ?? 'Bu'} cihazında ${name === 'Face ID' ? 'Face ID ile' : 'parmak iziyle'} tahta açılamaz. Yeniden tanıtmak gerekir.`, confirmLabel: 'Kaldır', tone: 'danger' });
    if (!ok) return;
    setMessage(null);
    try {
      await api(`/api/me/passkeys/${p.id}`, { method: 'DELETE' });
      if (p.id === local) await setLocalPasskey(null);
      await qc.invalidateQueries({ queryKey: LIST_KEY });
    } catch (e) {
      setMessage(errorText(e, 'Kaldırılamadı'));
    }
  };

  return (
    <View style={{ gap: 6 }}>
      <SectionTitle>Bu cihaz</SectionTitle>
      <Card style={{ gap: 12 }}>
        <View style={{ gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <T weight="800">{`${name} ile tahta açma`}</T>
            {known && <Badge tone="success">Açık</Badge>}
          </View>
          <T size={font.md} color={colors.muted}>
            {known
              ? `Kendi dersinizde tahta kartındaki “${name} ile aç” düğmesi çalışır.`
              : `Cihazı tanıtınca kendi dersinizde tahtayı karekod okutmadan ${name.toLocaleLowerCase('tr-TR')} ile açabilirsiniz. ${name} verisi telefonunuzdan çıkmaz.`}
          </T>
        </View>
        {!known && (
          <Button icon={name === 'Face ID' ? 'face-id' : 'finger-print'} loading={busy} onPress={() => void register()}>
            Bu cihazı tanıt
          </Button>
        )}
        {(list.data?.length ?? 0) > 0 && (
          <View style={{ gap: 0 }}>
            {list.data!.map((p, i) => (
              <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderTopWidth: i || !known ? 1 : 0, borderColor: colors.border }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <T weight="700">{p.deviceName ?? 'Cihaz'}</T>
                    {p.id === local && <Badge tone="success">Bu cihaz</Badge>}
                  </View>
                  <T size={font.sm} color={colors.muted}>
                    {p.lastUsedAt ? `Son kullanım: ${timeAgo(p.lastUsedAt)}` : `Tanıtıldı: ${timeAgo(p.createdAt)}`}
                  </T>
                </View>
                <DeleteIconButton label="Cihazı kaldır" onPress={() => void remove(p)} />
              </View>
            ))}
          </View>
        )}
        {message && (
          <T size={font.md} weight="600" color={colors.danger}>
            {message}
          </T>
        )}
      </Card>
    </View>
  );
}
