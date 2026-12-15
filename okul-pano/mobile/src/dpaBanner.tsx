import { DPA_PATH, DPA_VERSION, dpaAccepted, errorText } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Linking, View } from 'react-native';
import type { SupportInfo } from '../app/yardim/index.tsx';
import { api } from './api.ts';
import { useAuth, useSchoolPath } from './auth.tsx';
import { useSchoolInfo } from './data.ts';
import { colors, font, radius } from './theme.ts';
import { Button, Icon, T } from './ui.tsx';

/**
 * Veri İşleme Sözleşmesi (tasarım A): okul adına onay yoksa ya da eski sürümdeyse yalnızca okul müdürünün ana
 * sayfasında sarı şerit çıkar. Çalışmayı engellemez; onaylayınca kaybolur. Destek erişimiyle girene gösterilmez.
 */
export function DpaBanner() {
  const { school } = useAuth();
  const info = useSchoolInfo();
  const path = useSchoolPath('dpa');
  const qc = useQueryClient();
  const site = useQuery({ queryKey: ['support-info'], queryFn: () => api<SupportInfo>('/api/support-info'), staleTime: 60 * 60_000 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = info.data;
  if (!s || school?.role !== 'owner' || school.support || dpaAccepted(s)) return null;
  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(path, { method: 'POST', body: { version: DPA_VERSION } });
      await qc.invalidateQueries({ queryKey: [school.id, ''] });
    } catch (e) {
      setError(errorText(e, 'Onaylanamadı'));
    } finally {
      setBusy(false);
    }
  };
  const url = site.data ? `${site.data.website.replace(/\/$/, '')}${DPA_PATH}` : null;
  return (
    <View style={{ gap: 10, backgroundColor: colors.goldSoft, borderRadius: radius.lg, padding: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Icon name="lock-closed-outline" size={20} color={colors.gold} />
        <T size={font.md} weight="700" color={colors.ink} style={{ flex: 1 }}>
          {s.dpaVersion ? 'Veri İşleme Sözleşmesi güncellendi; onayınızı bekliyor.' : 'Veri İşleme Sözleşmesi onayınızı bekliyor.'}
        </T>
      </View>
      {error ? (
        <T size={font.sm} color={colors.danger}>
          {error}
        </T>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button variant="secondary" size="sm" style={{ flex: 1 }} disabled={!url} onPress={() => url && void Linking.openURL(url)}>
          Oku
        </Button>
        <Button size="sm" style={{ flex: 1 }} loading={busy} onPress={() => void accept()}>
          Onayla
        </Button>
      </View>
    </View>
  );
}
