import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { Text } from './text.tsx';
import { api } from './api.ts';
import { membershipLabel, useAuth } from './auth.tsx';
import { usePlatformSchools, useSignups } from './data.ts';
import { fullDate, timeAgo } from './day.ts';
import { colors, tiles, type TileTone, font } from './theme.ts';
import { Glass, HomeHero, IconChip, Lift, heroTop } from './hero.tsx';
import { NotificationsButton } from './teacher.tsx';
import { Button, Card, Empty, ErrorNote, ListRow, Loading, Screen, SectionTitle, T, type IconName } from './ui.tsx';

/** Üyesi olduğu okula (üyelik rolüyle) ya da destek erişimi süren bir okula geçer */
export function useOpenSchool() {
  const { selectSchool, setPlatformMode } = useAuth();
  return async (id: string) => {
    await selectSchool(id);
    await setPlatformMode(false);
    router.replace('/');
  };
}

/** Platform yöneticisinin ana ekranı (tasarım B): renkli başlıkta okul özeti; deneme ve kayıt kartları, okullar, kayıt onayları, destek erişimleri (MEB takvimi kendi sekmesinde) */
export function PlatformHome() {
  const { me } = useAuth();
  const schools = usePlatformSchools();
  const signups = useSignups();
  const openSchool = useOpenSchool();
  const membership = (id: string) => {
    const access = me?.schools.find((s) => s.id === id);
    return access ? membershipLabel(access) : 'Okul';
  };

  const list = schools.data ?? [];
  const now = Date.now();
  const own = list.filter((s) => s.member);
  const support = list.filter((s) => !s.member && s.canOpen);
  const trials = list.filter((s) => s.plan === 'trial' && s.isActive);
  const ending = trials.filter((s) => s.trialEndsAt && Date.parse(s.trialEndsAt) - now < 7 * 86400_000);
  const waiting = (signups.data ?? []).filter((s) => !s.expired);

  return (
    <Screen topColor={heroTop()} refreshing={schools.isRefetching} onRefresh={() => void Promise.all([schools.refetch(), signups.refetch()])}>
      <HomeHero name={me?.user.fullName} role="Platform yöneticisi" right={<NotificationsButton glass />}>
        {!schools.isLoading && <SchoolsGlass list={list} trials={trials.length} />}
      </HomeHero>
      <Lift>
        {schools.isLoading ? (
          <Card>
            <Loading />
          </Card>
        ) : (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <StatCard icon="hourglass-outline" tone="sky" value={trials.length} caption={ending.length ? `okul denemede, ${ending.length} tanesi bu hafta bitiyor` : 'okul denemede'} onPress={() => router.push('/okullar')} />
            <StatCard icon="person-add-outline" tone="peach" value={waiting.length} caption={waiting.length ? 'kayıt onay bekliyor' : 'bekleyen kayıt yok'} warn={waiting.length > 0} />
          </View>
        )}
      </Lift>
      <ErrorNote error={schools.error} />
      {!schools.isLoading && (
        <>
          {own.length > 0 && (
            <>
              <SectionTitle>Okullarım</SectionTitle>
              <Card style={{ paddingVertical: 4 }}>
                {own.map((s, i) => (
                  <ListRow
                    key={s.id}
                    icon="swap-horizontal-outline"
                    title={s.name}
                    subtitle={`${membership(s.id)} görünümüne geç`}
                    onPress={() => void openSchool(s.id)}
                    last={i === own.length - 1}
                  />
                ))}
              </Card>
            </>
          )}

          <SectionTitle>Destek erişimi olan okullar</SectionTitle>
          <Card style={{ paddingVertical: 4 }}>
            {support.length ? (
              support.map((s, i) => (
                <ListRow
                  key={s.id}
                  icon="key-outline"
                  title={s.name}
                  subtitle={`Müdür onayıyla · ${fullDate(s.supportAccessUntil!)} tarihine kadar`}
                  onPress={() => void openSchool(s.id)}
                  last={i === support.length - 1}
                />
              ))
            ) : (
              <Empty
                icon="lock-closed-outline"
                title="Açık destek erişimi yok"
                text="Bir okulun verilerine yalnızca müdürün verdiği süreli erişimle girebilirsiniz."
              />
            )}
          </Card>

          {waiting.length > 0 && (
            <>
              <SectionTitle>Kayıt onayları</SectionTitle>
              <SignupList />
            </>
          )}

          {ending.length > 0 && (
            <>
              <SectionTitle>Denemesi bitmek üzere</SectionTitle>
              <Card style={{ paddingVertical: 4 }}>
                {ending.map((s, i) => (
                  <ListRow
                    key={s.id}
                    icon="time-outline"
                    iconTone="warning"
                    title={s.name}
                    subtitle={`Deneme ${fullDate(s.trialEndsAt!)} tarihinde bitiyor`}
                    onPress={() => router.push('/okullar')}
                    last={i === ending.length - 1}
                  />
                ))}
              </Card>
            </>
          )}

        </>
      )}
    </Screen>
  );
}

/** Renkli alandaki okul özeti: etkin okul ve pano sayısı, paketlere göre dağılım şeridi */
function SchoolsGlass({ list, trials }: { list: { isActive: boolean; plan: string; screenCount: number }[]; trials: number }) {
  const active = list.filter((s) => s.isActive);
  const parts = [
    { label: 'Pro', n: active.filter((s) => s.plan === 'pro').length, color: '#a78bfa' },
    { label: 'Temel', n: active.filter((s) => s.plan === 'basic').length, color: '#38bdf8' },
    { label: 'Deneme', n: trials, color: '#fbbf24' },
  ];
  const screens = list.reduce((n, s) => n + s.screenCount, 0);
  return (
    <Glass onPress={() => router.push('/okullar')} label={`${active.length} etkin okul, ${screens} pano`} style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <View>
          <Text style={{ fontSize: font.sm, fontWeight: '600', color: 'rgba(255,255,255,0.74)' }}>Etkin okul</Text>
          <Text style={{ fontSize: 36, lineHeight: 40, fontWeight: '800', letterSpacing: -1, color: '#fff', fontVariant: ['tabular-nums'] }}>{active.length}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={{ fontSize: font.sm, fontWeight: '600', color: 'rgba(255,255,255,0.74)' }}>Pano</Text>
          <Text style={{ fontSize: 22, fontWeight: '800', color: '#fff', fontVariant: ['tabular-nums'] }}>{screens}</Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', gap: 2, backgroundColor: 'rgba(255,255,255,0.18)' }}>
        {parts.filter((p) => p.n > 0).map((p) => (
          <View key={p.label} style={{ flex: p.n, backgroundColor: p.color }} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
        {parts.map((p) => (
          <View key={p.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: p.color }} />
            <Text style={{ fontSize: font.sm, fontWeight: '600', color: 'rgba(255,255,255,0.88)' }}>{p.label}</Text>
            <Text style={{ fontSize: font.sm, fontWeight: '800', color: '#fff', fontVariant: ['tabular-nums'] }}>{p.n}</Text>
          </View>
        ))}
      </View>
    </Glass>
  );
}

/** Renkli alanın üstüne binen küçük sayı kartı */
function StatCard({ icon, tone, value, caption, onPress, warn }: { icon: IconName; tone: TileTone; value: number; caption: string; onPress?: () => void; warn?: boolean }) {
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${value} ${caption}`}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => ({ flex: 1, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 20, padding: 14, gap: 6, opacity: pressed ? 0.85 : 1 })}
    >
      <IconChip name={icon} bg={tiles[tone].bg} fg={tiles[tone].fg} size={34} />
      <Text style={{ fontSize: 26, lineHeight: 30, fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'] }}>{value}</Text>
      <Text style={{ fontSize: font.sm, fontWeight: warn ? '700' : '500', color: warn ? colors.warning : colors.muted }} numberOfLines={2}>
        {caption}
      </Text>
    </Pressable>
  );
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w.charAt(0).toLocaleUpperCase('tr-TR'))
    .join('');

/** Kayıt onayları: e-postasını doğrulamamış okul başvuruları; elle onaylanınca okul açılır */
export function SignupList() {
  const signups = useSignups();
  const qc = useQueryClient();
  const approve = useMutation({
    mutationFn: (id: string) => api(`/api/platform/signups/${id}/approve`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['platform'] }),
  });
  const waiting = (signups.data ?? []).filter((s) => !s.expired);
  if (signups.isLoading) return <Loading />;
  return (
    <>
      <ErrorNote error={signups.error ?? approve.error} />
      {!waiting.length ? (
        <Card>
          <Empty icon="checkmark-done-outline" title="Bekleyen başvuru yok" text="E-postasını doğrulamamış okul başvuruları burada listelenir." />
        </Card>
      ) : (
        waiting.map((s) => (
          <Card key={s.id} style={{ gap: 6 }}>
            <T weight="700">{s.schoolName}</T>
            <T size={font.md} color={colors.muted}>
              {s.ownerName} · {s.email}
              {s.city ? ` · ${s.city}` : ''} · {timeAgo(s.createdAt)}
            </T>
            <T size={font.sm} color={colors.muted}>
              E-postasını doğrulamadı. Elle onaylarsanız okul açılır, başvuran kendi şifresiyle girer.
            </T>
            <Button size="sm" variant="secondary" icon="checkmark" loading={approve.isPending && approve.variables === s.id} onPress={() => approve.mutate(s.id)}>
              Onayla ve okulu aç
            </Button>
          </Card>
        ))
      )}
    </>
  );
}

/** Tanıtım sitesinin iletişim formundan gelen talep (platform yöneticisi) */
export interface ContactRequest {
  id: string;
  topic: 'demo' | 'quote' | 'question';
  name: string;
  role: string;
  school: string;
  city: string;
  email: string;
  phone: string | null;
  preferredTime: string | null;
  message: string;
  status: 'new' | 'done';
  handledAt: string | null;
  createdAt: string;
}


export const useContactRequests = () => {
  const { me } = useAuth();
  return useQuery({ queryKey: ['platform', 'contact'], queryFn: () => api<ContactRequest[]>('/api/platform/contact'), enabled: Boolean(me?.user.isSuperAdmin), refetchInterval: 60_000 });
};

