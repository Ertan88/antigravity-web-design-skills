import { errorText } from '@okulpano/shared';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { ScreenMirror } from '../../modules/screen-mirror/index.ts';
import { absoluteUrl, api } from '../../src/api.ts';
import { useSchoolPath } from '../../src/auth.tsx';
import { useBoards } from '../../src/boards.tsx';
import { Text } from '../../src/text.tsx';
import { colors } from '../../src/theme.ts';
import { Button, Card, Icon, Screen, T } from '../../src/ui.tsx';

/**
 * Telefon ekranını tahtaya yansıt (yalnızca Android uygulaması): Android'in ekran paylaşma izni sorulur, ekran
 * saniyede birkaç kare olarak sunucu üzerinden tahtaya gider. Tahta kilitlenince ya da tahtada "Durdur"a
 * dokunulunca biter.
 */
export default function TahtaYansit() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useBoards({ refetchInterval: 15_000 });
  const b = q.data?.find((x) => x.id === id);
  const base = useSchoolPath('boards');
  const [running, setRunning] = useState(() => ScreenMirror?.isRunning() ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);

  // Hizmet kendiliğinden bitebilir (tahta durdurdu, tahta kilitlendi, Android bildiriminden durduruldu)
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      const st = ScreenMirror?.status();
      if (st && st !== 'running') {
        setRunning(false);
        setEnded(st === 'ended');
        if (st === 'error') setError('Ekran paylaşımı başlatılamadı.');
      }
    }, 1500);
    return () => clearInterval(t);
  }, [running]);

  const start = async () => {
    if (!ScreenMirror || !b) return;
    setBusy(true);
    setError(null);
    setEnded(false);
    try {
      const r = await api<{ key: string; path: string; online: boolean }>(`${base}/${b.id}/mirror`, { method: 'POST', body: {} });
      if (!r.online) setError('Tahta şu an çevrimdışı; bağlanınca görüntü gelir.');
      const ok = await ScreenMirror.start(absoluteUrl(r.path)!, r.key);
      if (!ok) {
        setError('Ekran paylaşma izni verilmedi.');
        await api(`${base}/${b.id}/mirror`, { method: 'DELETE' }).catch(() => undefined);
      }
      setRunning(ok);
    } catch (e) {
      setError(errorText(e, 'Yansıtma başlatılamadı'));
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    ScreenMirror?.stop();
    setRunning(false);
    if (b) await api(`${base}/${b.id}/mirror`, { method: 'DELETE' }).catch(() => undefined);
  };

  if (!ScreenMirror) {
    return (
      <Screen back title="Ekranı yansıt" subtitle={b?.name}>
        <Card style={{ gap: 6 }}>
          <T weight="700">Bu özellik yalnızca Android uygulamasında var.</T>
          <T size={13} color={colors.muted}>
            {Platform.OS === 'ios' ? 'iPhone ekranı bu yolla paylaşılamıyor.' : 'Tarayıcıdan ekran paylaşılamıyor; Android uygulamasını kullanın.'} Görselleri "Dosya gönder" ile tahtaya gönderebilirsiniz.
          </T>
        </Card>
      </Screen>
    );
  }

  return (
    <Screen back title="Ekranı yansıt" subtitle={b?.name}>
      <Card style={{ alignItems: 'center', gap: 10, paddingVertical: 26 }}>
        <View style={{ width: 72, height: 72, borderRadius: 22, backgroundColor: running ? colors.successSoft : colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="phone-portrait-outline" size={32} color={running ? colors.success : colors.ink} />
        </View>
        <Text style={{ fontSize: 18, fontWeight: '800', color: colors.ink, textAlign: 'center' }}>{running ? 'Ekranınız tahtada' : 'Telefon ekranını tahtaya yansıt'}</Text>
        <T size={13} color={colors.muted} style={{ textAlign: 'center' }}>
          {running
            ? 'Telefonda ne açarsanız tahtada görünür. Bildirimler de görünebilir; sessize almanızı öneririz.'
            : 'Android ekran paylaşma izni sorar. Görüntü saniyede birkaç kare gider; video akıcı olmayabilir.'}
        </T>
      </Card>
      {ended && (
        <T size={13} color={colors.muted} style={{ textAlign: 'center' }}>
          Yansıtma tahtada durduruldu ya da tahta kilitlendi.
        </T>
      )}
      {error && (
        <T size={13} color={colors.danger}>
          {error}
        </T>
      )}
      {running ? (
        <Button variant="delete" icon="stop-circle-outline" onPress={() => void stop()}>
          Yansıtmayı durdur
        </Button>
      ) : (
        <Button icon="phone-portrait-outline" loading={busy} disabled={busy || !b?.unlocked} onPress={() => void start()}>
          {b?.unlocked ? 'Ekranı paylaş' : 'Önce tahtayı açın'}
        </Button>
      )}
    </Screen>
  );
}
