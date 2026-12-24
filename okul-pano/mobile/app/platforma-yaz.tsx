import type { SupportTicket } from '@okulpano/shared/issues';
import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { api } from '../src/api.ts';
import { useAuth, useSchoolPath } from '../src/auth.tsx';
import { TicketRow } from '../src/support.tsx';
import { colors, font } from '../src/theme.ts';
import { Button, Empty, ErrorNote, Loading, Screen, T } from '../src/ui.tsx';

/**
 * Platforma yaz: okuldaki herkes Okul Yayın ekibine hata, öneri, şikâyet ya da soru iletir. Yöneticiler okulun bütün
 * taleplerini, öğretmen yalnızca kendi taleplerini görür.
 */
export default function PlatformaYaz() {
  const { school, role, can } = useAuth();
  const allowed = Boolean(school);
  const manager = role === 'owner' || role === 'admin' || can('support.contact');
  const path = useSchoolPath('support');
  const { id } = useLocalSearchParams<{ id?: string }>();
  const q = useQuery({ queryKey: [school?.id, 'support'], queryFn: () => api<SupportTicket[]>(path), enabled: Boolean(school) && allowed, refetchInterval: 60_000 });
  useEffect(() => {
    if (id) router.push(`/talep/${id}`);
  }, [id]);
  if (!allowed) {
    return (
      <Screen back title="Bize yazın">
        <Empty icon="lock-closed-outline" title="Okul seçilmedi" text="Bize yazmak için bir okula bağlı olmalısınız." />
      </Screen>
    );
  }
  return (
    <Screen
      back
      title="Bize yazın"
      subtitle="Hata, öneri, şikâyet ve sorularınız Okul Yayın ekibine"
      refreshing={q.isRefetching}
      onRefresh={() => void q.refetch()}
      footer={
        <Button icon="add" onPress={() => router.push('/talep/yeni')}>
          Yeni talep
        </Button>
      }
    >
      <ErrorNote error={q.error} />
      {q.isLoading ? (
        <Loading />
      ) : q.data?.length ? (
        q.data.map((t) => <TicketRow key={t.id} t={t} />)
      ) : (
        <Empty icon="lifebuoy" title="Henüz talebiniz yok" text="Yanıt geldiğinde telefonunuza ve bildirim kutunuza düşer." />
      )}
      <T size={font.sm} color={colors.faint}>
        {manager ? 'Talepler okulunuzun müdürüne ve müdür yardımcılarına görünür.' : 'Talepleriniz yalnızca size ve Okul Yayın ekibine görünür.'}
      </T>
    </Screen>
  );
}
