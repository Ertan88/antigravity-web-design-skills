import { errorText } from '@okulpano/shared';
import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../src/api.ts';
import { useAuth, useSchoolPath } from '../../src/auth.tsx';
import { type ScanResult } from '../../src/boards.tsx';
import { setLastResult } from '../../src/lastBoard.ts';
import { colors, font } from '../../src/theme.ts';
import { Button, Card, Loading, Screen, T } from '../../src/ui.tsx';

/*
 * Tahtadaki karekod telefonun kendi kamerasıyla okutulunca: sunucudaki sayfa "Uygulamada aç" ya da "Tarayıcıda aç"
 * ile buraya getirir (?q=<karekod içeriği> tahtayı açar, ?kod=<6 hane> tahtayı okula bağlar). Uygulamadaki karekod
 * düğmesiyle okutmakla aynı iş yapılır; karekodun süresi dolduysa yeniden okutma önerilir.
 */
export default function TahtaAc() {
  const { q, kod } = useLocalSearchParams<{ q?: string; kod?: string }>();
  const path = useSchoolPath('boards/scan');
  const { school } = useAuth();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current || !school?.id) return;
    started.current = true;
    const code = (kod ?? '').trim().toUpperCase();
    if (/^[A-Z0-9]{6}$/.test(code)) {
      if (!school?.boardManager) return setError('Tahtayı okula idare ve tahta sorumluları bağlar.');
      router.replace(`/tahta/bagla?kod=${code}`);
      return;
    }
    if (!q) return setError('Karekod okunamadı.');
    void (async () => {
      try {
        const r = await api<ScanResult>(path, { method: 'POST', body: { text: `/tahta#${q}` } });
        if ('setup' in r) return router.replace(`/tahta/kurulum?id=${r.boardId}`);
        setLastResult(r);
        await qc.invalidateQueries({ queryKey: [school.id, 'boards'] });
        router.replace(`/tahta/${r.boardId}`);
      } catch (e) {
        setError(errorText(e, 'Tahta açılamadı'));
      }
    })();
  }, [school?.id, school?.boardManager, q, kod, path, qc]);

  if (!error) return <Screen back title="Tahtayı aç">{<Loading />}</Screen>;
  return (
    <Screen back title="Tahtayı aç">
      <Card style={{ gap: 12 }}>
        <T size={font.md} color={colors.danger}>
          {error}
        </T>
        <T size={font.sm} color={colors.muted}>
          Karekod 30 saniyede bir yenilenir. Tahtadaki güncel karekodu uygulamadaki karekod düğmesiyle okutun.
        </T>
        <Button icon="qr-code-outline" onPress={() => router.replace('/tahta/okut')}>
          Karekodu okut
        </Button>
      </Card>
    </Screen>
  );
}
