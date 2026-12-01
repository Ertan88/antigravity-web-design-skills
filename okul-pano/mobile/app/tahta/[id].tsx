import { errorText } from '@okulpano/shared';
import { classLabel } from '../../src/day.ts';
import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { sharedRoomLabels } from '@okulpano/shared/schoolName';
import { useSchoolInfo } from '../../src/data.ts';
import { api } from '../../src/api.ts';
import { useAuth, useSchoolPath } from '../../src/auth.tsx';
import { BoardAdmin } from '../../src/boardAdmin.tsx';
import { BigCard } from '../../src/lesson.tsx';
import { useBoards, type UnlockResult } from '../../src/boards.tsx';
import { rememberBoard, takeLastResult } from '../../src/lastBoard.ts';
import { Text } from '../../src/text.tsx';
import { colors, dark } from '../../src/theme.ts';
import { Button, Card, ErrorNote, Icon, Loading, Screen, T, type IconName } from '../../src/ui.tsx';

/*
 * Tahta kontrolü (tasarım A): üstte canlı durum kartı (açık / kilitli / sınav), altta büyük düğmeler (sınav sayacı,
 * dosya gönder, +2 dk, anons, ekranı yansıt, kumanda), ayrı ve kırmızı "Şimdi kilitle". Karekod okutulunca ve sonra Bugün'deki "Tahta"
 * düğmesinden ya da idarenin tahta listesinden açılır.
 */

const hhmm = (iso: string) => new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

function useNow() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function Tile({ icon, bg, title, text, onPress, disabled }: { icon: IconName; bg: string; title: string; text: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({ flex: 1, minHeight: 108, borderRadius: 22, padding: 14, backgroundColor: colors.card, opacity: disabled ? 0.45 : pressed ? 0.85 : 1, borderWidth: dark ? 1 : 0, borderColor: colors.border })}
    >
      <View style={{ width: 40, height: 40, borderRadius: 13, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}>
        <Icon name={icon} size={20} color={colors.ink} />
      </View>
      <Text style={{ fontSize: 15, fontWeight: '800', color: colors.ink }}>{title}</Text>
      <T size={12} color={colors.muted}>
        {text}
      </T>
    </Pressable>
  );
}

export default function TahtaKontrol() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { school, role } = useAuth();
  const admin = role === 'owner' || role === 'admin';
  // Anons ve tahta listesi yalnızca idarede
  const q = useBoards({ refetchInterval: 15_000 });
  const qc = useQueryClient();
  const base = useSchoolPath('boards');
  const now = useNow();
  const [result] = useState<UnlockResult | null>(() => (id ? takeLastResult(id) : null));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const b = q.data?.find((x) => x.id === id);
  const info = useSchoolInfo();
  const room = sharedRoomLabels(info.data?.name ?? '', info.data?.settings?.schoolType);
  useEffect(() => {
    if (b?.unlocked) rememberBoard({ id: b.id, name: b.name });
  }, [b]);

  const refresh = () => qc.invalidateQueries({ queryKey: [school?.id, 'boards'] });
  const run = async (op: 'extend' | 'lock' | 'unlock') => {
    if (!b) return;
    setBusy(op);
    setError(null);
    try {
      const r = await api<{ ok?: boolean; reason?: string }>(`${base}/${b.id}/${op}`, { method: 'POST', body: {} });
      if (op === 'unlock' && r.ok === false) setError(r.reason ?? 'Açılmadı');
      if (op === 'lock') rememberBoard(null);
      await refresh();
    } catch (e) {
      setError(errorText(e, 'Olmadı'));
    } finally {
      setBusy(null);
    }
  };

  if (q.isLoading) return <Screen back title="Tahta">{<Loading />}</Screen>;
  if (!b) return <Screen back title="Tahta">{<ErrorNote error={q.error ?? new Error('Tahta bulunamadı.')} />}</Screen>;

  const left = b.unlocked ? Math.max(0, Math.round((Date.parse(b.unlocked.until) - now) / 60000)) : 0;
  const examLeft = b.exam ? Math.max(0, Math.floor((Date.parse(b.exam.until) - now) / 1000)) : 0;
  const d = new Date(now);
  const nowMin = d.getHours() * 60 + d.getMinutes();
  const sub = [b.kind === 'workshop' ? room.one : b.className ? classLabel(b.className) : null, b.floor].filter(Boolean).join(' · ');

  return (
    <Screen back title={b.name} subtitle={sub || undefined} refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      {/* Uygulamanın "Şu an" kart stili: sınavda sarı, açıkken yeşil, kilitliyken sade */}
      {b.exam ? (
        <BigCard
          tone="sun"
          kicker="SINAV SAYACI"
          badge="Sınav"
          title={b.exam.title ?? 'Sınav'}
          subtitle={`Bitiş ${hhmm(b.exam.until)} · tahta dokunmaya kapalı`}
          left={Math.ceil(examLeft / 60)}
          caption="dk kaldı"
          from={hhmm(b.exam.startedAt)}
          to={hhmm(b.exam.until)}
          nowMin={nowMin}
        />
      ) : b.unlocked ? (
        <BigCard
          tone="mint"
          kicker={b.lessonEnd ? 'TAHTA AÇIK · ZİLE KADAR' : 'TAHTA AÇIK'}
          badge="Açık"
          title={b.kind === 'workshop' ? b.name : b.className ? classLabel(b.className) : b.name}
          subtitle={`${hhmm(b.unlocked.until)}'de kilitlenir${b.unlocked.by ? ` · ${b.unlocked.by} açtı` : ''}`}
          left={left}
          caption="dk sonra kilitlenir"
        />
      ) : (
        <BigCard tone="paper" kicker={b.condition === 'ui' ? 'KİLİT EKRANI ÇALIŞMIYOR' : b.condition === 'offline' ? 'BAĞLANTI YOK · DERS SAATİNDE' : b.online ? 'TAHTA KİLİTLİ' : 'TAHTA KAPALI'} title="Kilitli" subtitle="Açmak için tahtadaki karekodu okutun" />
      )}

      {result && !result.ok && (
        <Card tone="warning" style={{ gap: 4 }}>
          <T size={14} weight="800">
            {result.board} açılmadı
          </T>
          <T size={13} color={colors.muted}>
            {result.reason}
          </T>
        </Card>
      )}
      {result?.ok && result.offlineCode && (
        <Card style={{ gap: 6, alignItems: 'center', backgroundColor: colors.warningSoft }}>
          <T size={13} weight="700" color={colors.warning} style={{ textAlign: 'center' }}>
            Tahta internete bağlı değil. Tahtada "İnternet yoksa: kod ile giriniz"e dokunup bu kodu yazın:
          </T>
          <Text style={{ fontSize: 34, fontWeight: '800', letterSpacing: 6, color: colors.ink }}>{result.offlineCode}</Text>
          <T size={12} color={colors.muted}>
            Kod 30 saniye geçerlidir.
          </T>
        </Card>
      )}

      {b.unlocked || b.exam ? (
        <>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Tile icon="hourglass-outline" bg={dark ? '#3a300c' : '#fff4dc'} title="Sınav sayacı" text={b.exam ? 'Süreyi değiştir, bitir' : 'Tahta dokunmaya kapanır'} onPress={() => router.push(`/tahta/sinav?id=${b.id}`)} />
            <Tile icon="paperclip" bg={dark ? '#123c41' : '#e6f2f3'} title="Dosya gönder" text="PDF, sunu, resim" onPress={() => router.push(`/tahta/dosya?id=${b.id}`)} />
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Tile icon="add" bg={dark ? '#1e2547' : '#eef2ff'} title="+2 dk uzat" text={b.unlocked ? `${hhmm(b.unlocked.until)}'den sonra` : 'Tahta açık değil'} disabled={!b.unlocked || !b.lessonEnd || busy === 'extend'} onPress={() => void run('extend')} />
            {admin ? (
              <Tile icon="megaphone-outline" bg={dark ? '#10301e' : '#f0fdf4'} title="Anons" text="Tahtaların üstünde" onPress={() => router.push('/tahta?anons=1')} />
            ) : (
              <Tile icon="qr-code-outline" bg={dark ? '#2a2620' : '#f5f5f4'} title="Yeniden okut" text="Başka tahta" onPress={() => router.push('/tahta/okut')} />
            )}
          </View>
          {b.unlocked && (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Tile icon="phone-portrait-outline" bg={dark ? '#26193f' : '#f3e8ff'} title="Ekranı yansıt" text="Telefon ekranı tahtada" onPress={() => router.push(`/tahta/yansit?id=${b.id}`)} />
              <Tile icon="remote-outline" bg={dark ? '#0d2b3e' : '#e0f2fe'} title="Kumanda" text="Slayt, fare, klavye" onPress={() => router.push(`/tahta/kumanda?id=${b.id}`)} />
            </View>
          )}
          {b.unlocked && (
            <Button variant="delete" icon="lock-closed-outline" loading={busy === 'lock'} disabled={Boolean(busy)} onPress={() => void run('lock')}>
              Şimdi kilitle
            </Button>
          )}
        </>
      ) : (
        <View style={{ gap: 10 }}>
          <Button icon="qr-code-outline" onPress={() => router.push('/tahta/okut')}>
            Karekodu okut
          </Button>
          {admin && (
            <Button variant="secondary" icon="lock-open-outline" loading={busy === 'unlock'} disabled={Boolean(busy)} onPress={() => void run('unlock')}>
              Uzaktan aç
            </Button>
          )}
        </View>
      )}
      {error && (
        <T size={13} color={colors.danger}>
          {error}
        </T>
      )}
      <BoardAdmin board={b} admin={admin} onRemoved={() => router.replace('/tahta')} />
    </Screen>
  );
}
