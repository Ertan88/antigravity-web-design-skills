import { errorText } from '@okulpano/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { api } from '../../src/api.ts';
import { useAuth, useSchoolPath } from '../../src/auth.tsx';
import { type ScanResult } from '../../src/boards.tsx';
import { setLastResult } from '../../src/lastBoard.ts';
import { codeFromQr } from '../../src/pair.tsx';
import { colors } from '../../src/theme.ts';
import { Button, Card, Empty, Loading, Screen, T } from '../../src/ui.tsx';

/** Tahtadaki karekodu okut: yetki sunucuda denetlenir, tahta anında açılır (internet yoksa kod verilir) */
export default function TahtaOkut() {
  const [permission, requestPermission] = useCameraPermissions();
  const path = useSchoolPath('boards/scan');
  const { school, can } = useAuth();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(false);

  const scan = async (text: string) => {
    if (done.current) return;
    // Tek okuyucu: pano eşleştirme karekodu panoyu bağlar (Ekranlar yetkisiyle)
    const pano = codeFromQr(text);
    if (pano && !text.includes('/tahta#')) {
      if (!can('screens.manage')) return setError('Pano bağlamayı idare yapar.');
      done.current = true;
      return router.replace(`/eslestir/${pano}`);
    }
    // Tahtayı okula bağlama karekodu: idare sınıfı ve katı seçer
    const bind = /\/tahta-bagla#([A-Z0-9]{6})/i.exec(text);
    if (bind) {
      if (!can('screens.manage')) return setError('Tahtayı okula idare bağlar.');
      done.current = true;
      return router.replace(`/tahta/bagla?kod=${bind[1]!.toUpperCase()}`);
    }
    if (!text.includes('/tahta#')) return setError('Bu karekod bir Okul Yayın tahtasına ya da panosuna ait değil.');
    done.current = true;
    setBusy(true);
    setError(null);
    try {
      const r = await api<ScanResult>(path, { method: 'POST', body: { text } });
      if ('setup' in r) return router.replace(`/tahta/bagla?id=${r.boardId}`);
      // Sonuç tahta kontrol ekranında gösterilir (internetsiz kod ya da açılmama nedeni)
      setLastResult(r);
      router.replace(`/tahta/${r.boardId}`);
      await qc.invalidateQueries({ queryKey: [school?.id, 'boards'] });
    } catch (e) {
      setError(errorText(e, 'Okunamadı'));
      done.current = false;
    } finally {
      setBusy(false);
    }
  };

  if (!permission)
    return (
      <Screen back title="Tahtayı aç">
        {null}
      </Screen>
    );
  if (!permission.granted)
    return (
      <Screen back title="Tahtayı aç">
        <Card style={{ gap: 12 }}>
          <Empty icon="camera-outline" title="Kamera izni gerekli" text="Tahtadaki karekodu okutmak için kameraya izin verin." />
          <Button icon="camera-outline" onPress={() => void requestPermission()}>
            Kameraya izin ver
          </Button>
        </Card>
      </Screen>
    );
  return (
    <Screen back title="Okut" subtitle="Tahta ya da pano karekodu" scroll={false}>
      <View style={{ flex: 1, borderRadius: 20, overflow: 'hidden', backgroundColor: '#000', minHeight: 320 }}>
        <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data }) => void scan(data)} />
      </View>
      {busy && <Loading />}
      {error && (
        <T color={colors.danger} weight="600" style={{ textAlign: 'center' }}>
          {error}
        </T>
      )}
      <T size={12.5} color={colors.faint} style={{ textAlign: 'center' }}>
        Ders saatinde dersin öğretmeni, görevlendirilen öğretmen, nöbetçi ve idare açabilir. Teneffüste ve öğle arasında öğretmenler ve idare açar; tahta sıradaki ders bitince kilitlenir.
      </T>
    </Screen>
  );
}
