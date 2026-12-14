import { errorText } from '@okulpano/shared';
import { useQueryClient } from '@tanstack/react-query';
import * as LocalAuthentication from 'expo-local-authentication';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { api } from './api.ts';
import { useAuth, useSchoolPath } from './auth.tsx';
import { type UnlockResult } from './boards.tsx';
import { useSchoolQuery } from './data.ts';
import { classLabel } from './day.ts';
import { setLastResult } from './lastBoard.ts';
import { Text } from './text.tsx';
import { colors, font } from './theme.ts';
import { Button, Card, Icon, T } from './ui.tsx';

export type MyLesson = { board: { id: string; name: string; className: string | null; kind: 'class' | 'workshop'; periodNo: number | null; until: string; open: boolean } | null };

/**
 * Şu an kendi dersi olan sınıfın kilitli tahtası (tasarım 4B) ve parmak iziyle açma. Öğretmen ekranı ("Akıllı tahta") ve
 * dersi olan idarecinin "Akıllı tahtalar" ekranı ortak kullanır. Ekran teneffüste açılmış olabilir: ders başlayınca
 * kart kendiliğinden çıksın diye 30 saniyede bir yenilenir.
 */
export function useBioUnlock() {
  const my = useSchoolQuery<MyLesson>('boards/my-lesson', { refetchInterval: 30_000 });
  const base = useSchoolPath('boards');
  const { school } = useAuth();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Telefonun web sürümünde parmak izi yok
  const lesson = Platform.OS !== 'web' && my.data?.board && !my.data.board.open ? my.data.board : null;
  const title = lesson ? (lesson.kind === 'workshop' ? lesson.name : lesson.className ? classLabel(lesson.className) : lesson.name) : '';

  const unlock = async () => {
    if (!lesson) return;
    setError(null);
    try {
      if (!(await LocalAuthentication.hasHardwareAsync()) || !(await LocalAuthentication.isEnrolledAsync()))
        return setError('Telefonunuzda parmak izi ya da yüz tanıma kurulu değil. Tahtadaki karekodu okutun.');
      const auth = await LocalAuthentication.authenticateAsync({ promptMessage: `${title} tahtasını aç`, cancelLabel: 'Vazgeç', disableDeviceFallback: true });
      if (!auth.success) return;
      setBusy(true);
      const r = await api<UnlockResult>(`${base}/${lesson.id}/unlock`, { method: 'POST', body: { bio: true } });
      await qc.invalidateQueries({ queryKey: [school?.id, 'boards'] });
      await qc.invalidateQueries({ queryKey: [school?.id, 'boards/my-lesson'] });
      if (!r.ok) return setError(r.reason);
      setLastResult(r);
      router.push(`/tahta/${lesson.id}`);
    } catch (e) {
      setError(errorText(e, 'Açılmadı'));
    } finally {
      setBusy(false);
    }
  };
  return { lesson, title, busy, error, unlock };
}

/**
 * İdarecinin "Akıllı tahtalar" ekranının üstündeki ders kartı (tasarım A). Şu an kendi dersi olan tahta kilitliyse
 * "Parmak iziyle aç" ve "Derslerimi hazırla"; ders yokken yalnızca küçük "Derslerimi hazırla" bağlantısı.
 * Ders programında adı olmayan (öğretmen kaydı bağlı olmayan) kişide hiç görünmez.
 */
export function MyLessonCard() {
  const { school } = useAuth();
  const { lesson, title, busy, error, unlock } = useBioUnlock();
  if (!school?.teacherId) return null;
  if (!lesson)
    return (
      <Pressable accessibilityRole="link" onPress={() => router.push('/tahta/hazirla')} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 4, opacity: pressed ? 0.6 : 1 })}>
        <Icon name="paperclip" size={15} color={colors.muted} />
        <Text style={{ fontSize: font.sm, fontWeight: '700', color: colors.muted }}>Derslerimi hazırla</Text>
      </Pressable>
    );
  return (
    <Card style={{ gap: 12, borderRadius: 22 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="finger-print" size={24} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.ink }} numberOfLines={1}>{`${title} tahtası kilitli`}</Text>
          <T size={font.sm} color={colors.muted} lines={1}>
            {[lesson.periodNo ? `${lesson.periodNo}. dersiniz` : 'Dersiniz', lesson.until ? `Bitiş ${lesson.until.slice(0, 5)}` : null].filter(Boolean).join(' · ')}
          </T>
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button icon="finger-print" loading={busy} onPress={() => void unlock()} style={{ flex: 1.25 }}>
          Parmak iziyle aç
        </Button>
        <Button variant="secondary" icon="paperclip" onPress={() => router.push('/tahta/hazirla')} style={{ flex: 1 }}>
          Derslerimi hazırla
        </Button>
      </View>
      {error && (
        <T size={font.sm} color={colors.danger}>
          {error}
        </T>
      )}
    </Card>
  );
}
