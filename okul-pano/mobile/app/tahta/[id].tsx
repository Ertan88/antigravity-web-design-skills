import { atClock } from '@okulpano/shared/time';
import { boardOfflineState, boardShutdownText, errorText, type BoardShutdownResult } from '@okulpano/shared';
import { classLabel } from '../../src/day.ts';
import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { sharedRoomLabels } from '@okulpano/shared/schoolName';
import { useSchoolInfo } from '../../src/data.ts';
import { api } from '../../src/api.ts';
import { useAuth, useSchoolPath } from '../../src/auth.tsx';
import { BoardAdmin } from '../../src/boardAdmin.tsx';
import { BoardRecent } from '../../src/boardRecent.tsx';
import { BoardTile, TILE_BG } from '../../src/boardTiles.tsx';
import { BigCard } from '../../src/lesson.tsx';
import { lockNote, setupMissing, setupOf, unlockState, useBoards, useExtendOpen, useOutbox, type UnlockResult } from '../../src/boards.tsx';
import { rememberBoard, takeLastResult } from '../../src/lastBoard.ts';
import { Text } from '../../src/text.tsx';
import { colors, font } from '../../src/theme.ts';
import { Button, Card, ErrorNote, Loading, Screen, T } from '../../src/ui.tsx';
import { RoomConflictsSheet } from '../../src/roomConflicts.tsx';
import { openConfirm } from '../../src/confirm.tsx';

/*
 * Tahta kontrolü (tasarım A): üstte canlı durum kartı (açık / kilitli / sınav), altta büyük düğmeler (sınav sayacı,
 * dosya gönder, +2 dk, anons), ayrı ve kırmızı "Şimdi kilitle". Karekod okutulunca ve sonra Bugün'deki "Tahta"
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

export default function TahtaKontrol() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { school, role } = useAuth();
  const admin = role === 'owner' || role === 'admin';
  // Uzaktan açma ve kaldırma: idare ve tahta sorumluları
  const manager = admin || Boolean(school?.boardManager);
  const outbox = useOutbox();
  // Anons ve tahta listesi yalnızca idarede
  const q = useBoards({ refetchInterval: 15_000 });
  const qc = useQueryClient();
  const base = useSchoolPath('boards');
  const now = useNow();
  const [result, setResult] = useState<UnlockResult | null>(() => (id ? takeLastResult(id) : null));
  const [note, setNote] = useState<{ text: string; tone: 'success' | 'warning' | 'danger' } | null>(null);
  const [conflicts, setConflicts] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const b = q.data?.find((x) => x.id === id);
  // "+2 dk uzat" yalnızca kilitlenmeye 1 dakika kala açılır
  const canExtend = useExtendOpen(b?.unlocked?.until);
  const info = useSchoolInfo();
  const room = sharedRoomLabels(info.data?.name ?? '', info.data?.settings?.schoolType);
  useEffect(() => {
    if (b?.unlocked) rememberBoard({ id: b.id, name: b.name });
  }, [b]);

  const refresh = () => qc.invalidateQueries({ queryKey: [school?.id, 'boards'] });
  // Sonuç yalnızca gerçekte olanı söyler: açma sonucu kartta, kilitleme tahta doğrulamadıysa not olarak
  const run = async (op: 'extend' | 'lock' | 'unlock' | 'code') => {
    if (!b) return;
    setBusy(op);
    setError(null);
    setNote(null);
    try {
      const r = await api<UnlockResult & { delivered?: boolean; confirmed?: boolean }>(`${base}/${b.id}/${op === 'code' ? 'unlock' : op}`, { method: 'POST', body: op === 'code' ? { code: true } : {} });
      if (op === 'unlock' || op === 'code') setResult({ ...r, boardId: b.id, board: b.name });
      if (op === 'lock') {
        rememberBoard(null);
        setResult(null);
        const n = lockNote(r);
        setNote(n ? { text: n, tone: 'warning' } : null);
      }
      await refresh();
    } catch (e) {
      setError(errorText(e, 'Olmadı'));
    } finally {
      setBusy(null);
    }
  };

  // Uzaktan kapatma (tahta 0.30.0): idare ve tahta sorumluları; öğretmen kendi açtığı tahtayı ders sürerken.
  // "Kapandı" yalnızca tahta bildirince yazılır (KURALLAR 3.8).
  const shutdown = async () => {
    if (!b) return;
    const ok = await openConfirm({
      title: `${b.name} kapatılsın mı?`,
      message: 'Yeniden açmak için tahtadaki güç düğmesine basılır.',
      tone: 'danger',
      icon: 'power-outline',
      confirmLabel: 'Kapat',
    });
    if (!ok) return;
    setBusy('shutdown');
    setError(null);
    setNote(null);
    try {
      const r = await api<BoardShutdownResult>(`${base}/${b.id}/shutdown`, { method: 'POST', body: {} });
      if (r.confirmed) {
        rememberBoard(null);
        setResult(null);
      }
      setNote(boardShutdownText(b.name, r));
      await refresh();
    } catch (e) {
      setError(errorText(e, 'Tahta kapatılamadı'));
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
  // Başlıkta sınıf ya da atölye/laboratuvar adı; altında türü, tahta adı (krokideki kod) ve kat
  const heading = b.kind === 'workshop' ? b.name : b.className ? classLabel(b.className) : b.name;
  const sub = [b.kind === 'workshop' ? room.one : 'Sınıf', b.placeName?.trim() ? `Tahta adı: ${b.placeName.trim()}` : null, b.kind === 'workshop' ? b.zone : b.floor].filter(Boolean).join(' · ');

  return (
    <Screen back title={heading} subtitle={sub || undefined} refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      {/* Uygulamanın "Şu an" kart stili: sınavda sarı, açıkken yeşil, kilitliyken sade */}
      {b.exam ? (
        <BigCard
          tone="sun"
          kicker="Sınav sayacı"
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
          kicker={b.lessonEnd ? 'Tahta açık · zile kadar' : 'Tahta açık'}
          badge="Açık"
          title={heading}
          subtitle={`${atClock(hhmm(b.unlocked.until))} kilitlenir${b.unlocked.by ? ` · ${b.unlocked.by} açtı` : ''}`}
          left={left}
          caption="dk sonra kilitlenir"
        />
      ) : (
        <BigCard tone="paper" kicker={b.condition === 'ui' ? 'Kilit ekranı çalışmıyor' : b.online ? 'Tahta kilitli' : boardOfflineState(b).label} title="Kilitli" subtitle="Açmak için tahtadaki karekodu okutun" />
      )}

      {/* İlk kurulum (tasarım B): bitmediyse ya da sonraya bırakılan adım varsa yönetene liste, öğretmene bilgi */}
      {manager && setupMissing(b) && (
        <Card tone="warning" style={{ gap: 8 }}>
          <T size={font.md} weight="800">
            {setupOf(b)?.done ? 'Kurulum eksik' : 'Kurulum bitmedi'}
          </T>
          <T size={font.md} color={colors.muted}>
            {setupOf(b)?.done ? 'Sonraya bırakılan güvenlik adımları var.' : 'Güvenlik, deneme ve diğer adımlar tamamlanmadı.'}
          </T>
          <Button variant="secondary" icon="clipboard-check" onPress={() => router.push(`/tahta/kurulum?id=${b.id}`)}>
            {setupOf(b)?.done ? 'Eksikleri gör' : 'Kuruluma devam et'}
          </Button>
        </Card>
      )}
      {/* Atölye çakışması (tasarım B): aynı saatte birden çok sınıfın dersi var, hangisinin burada olduğu seçilmedi */}
      {manager && b.kind === 'workshop' && Boolean(b.roomConflicts?.open) && (
        <Card tone="warning" style={{ gap: 8 }}>
          <T size={font.md} weight="800">
            {b.roomConflicts!.open} çakışan saat seçilmedi
          </T>
          <T size={font.md} color={colors.muted}>
            Aynı saatte birden çok sınıfın atölye dersi var. Bu atölyedeki sınıfı seçin.
          </T>
          <Button variant="secondary" icon="alert-triangle" onPress={() => setConflicts(true)}>
            Çakışan saatler
          </Button>
        </Card>
      )}
      {b.kind === 'workshop' && <RoomConflictsSheet boardId={b.id} name={b.name} open={conflicts} onClose={() => setConflicts(false)} />}
      {!manager && b.setup && !b.setup.done && !setupOf(b) && (
        <Card tone="warning">
          <T size={font.md} color={colors.muted}>
            Bu tahtanın kurulumu henüz bitmedi. Sorun yaşarsanız idareye bildirin.
          </T>
        </Card>
      )}

      {result && !result.ok && (
        <Card tone="warning" style={{ gap: 4 }}>
          <T size={font.md} weight="800">
            {result.board} açılmadı
          </T>
          <T size={font.md} color={colors.muted}>
            {result.reason}
          </T>
          {result.offline && result.canCode && (
            <Button variant="secondary" icon="keypad-outline" loading={busy === 'code'} disabled={Boolean(busy)} onPress={() => void run('code')} style={{ marginTop: 6 }}>
              İnternetsiz kodu göster
            </Button>
          )}
        </Card>
      )}
      {result?.ok && !result.offlineCode && unlockState(result).note && (
        <Card tone="warning" style={{ gap: 4 }}>
          <T size={font.md} weight="800">
            {unlockState(result).title}
          </T>
          <T size={font.md} color={colors.muted}>
            {unlockState(result).note}
          </T>
        </Card>
      )}
      {result?.ok && result.offlineCode && (
        <Card style={{ gap: 6, alignItems: 'center', backgroundColor: colors.warningSoft }}>
          <T size={font.md} weight="700" color={colors.warning} style={{ textAlign: 'center' }}>
            Tahta internete bağlı değil. Tahtada "İnternet yoksa: kod ile giriniz"e dokunup bu kodu yazın:
          </T>
          <Text style={{ fontSize: 34, fontWeight: '800', letterSpacing: 6, color: colors.ink }}>{result.offlineCode}</Text>
          <T size={font.sm} color={colors.muted}>
            Kod 30 saniye geçerlidir.
          </T>
        </Card>
      )}

      {/* Menü her zaman görünür; tahta açık değilken kutucuğa dokununca "Önce tahtayı açın" bilgisi çıkar */}
      {(() => {
        const locked = !b.unlocked && !b.exam;
        return (
          <>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <BoardTile locked={locked} icon="hourglass-outline" bg={TILE_BG.exam} title="Sınav sayacı" text={b.exam ? 'Süreyi değiştir, bitir' : 'Tahta dokunmaya kapanır'} onPress={() => router.push(`/tahta/sinav?id=${b.id}`)} />
              <BoardTile locked={locked} icon="paperclip" bg={TILE_BG.send} title="Gönder" text="Dosya ya da site" onPress={() => router.push(`/tahta/dosya?id=${b.id}`)} />
            </View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <BoardTile locked={locked} icon="add" bg={TILE_BG.extend} title="+2 dk uzat" text={!b.unlocked ? 'Tahta açık değil' : canExtend ? `${hhmm(b.unlocked.until)}'den sonra` : 'Kilitlenmeye 1 dk kala açılır'} disabled={!b.unlocked || !b.lessonEnd || !canExtend || busy === 'extend'} onPress={() => void run('extend')} />
              {admin ? (
                <BoardTile icon="megaphone-outline" bg={TILE_BG.notice} title="Anons" text="Tahtaların üstünde" onPress={() => router.push('/tahta?anons=1')} />
              ) : (
                <BoardTile icon="qr-code-outline" bg={TILE_BG.scan} title="Yeniden okut" text="Başka tahta" onPress={() => router.push('/tahta/okut')} />
              )}
            </View>
            {b.unlocked && (
              <Button variant="delete" icon="lock-closed-outline" loading={busy === 'lock'} disabled={Boolean(busy)} onPress={() => void run('lock')}>
                Şimdi kilitle
              </Button>
            )}
            {locked && (
              <View style={{ gap: 10 }}>
                <Button icon="qr-code-outline" onPress={() => router.push('/tahta/okut')}>
                  Karekodu okut
                </Button>
                {manager && (
                  <Button variant="secondary" icon="lock-open-outline" loading={busy === 'unlock'} disabled={Boolean(busy)} onPress={() => void run('unlock')}>
                    Uzaktan aç
                  </Button>
                )}
              </View>
            )}
            {b.online && (manager || (b.unlocked && b.mine)) && (
              <Button variant="secondary" icon="power-outline" loading={busy === 'shutdown'} disabled={Boolean(busy)} onPress={() => void shutdown()}>
                Tahtayı kapat
              </Button>
            )}
          </>
        );
      })()}
      {error && (
        <T size={font.md} color={colors.danger}>
          {error}
        </T>
      )}
      {note && (
        <T size={font.md} color={note.tone === 'success' ? colors.success : note.tone === 'danger' ? colors.danger : colors.warning}>
          {note.text}
        </T>
      )}
      {(outbox.data?.length ?? 0) > 0 && (
        <Button variant="secondary" icon="download-outline" onPress={() => router.push('/tahta/gelen')}>
          {`Tahtadan gelen dosyalar (${outbox.data!.length})`}
        </Button>
      )}
      <Button variant="secondary" icon="tool" onPress={() => router.push(`/tahta/ariza?id=${b.id}`)}>
        Arıza bildir
      </Button>
      {manager && <BoardRecent boardId={b.id} />}
      <BoardAdmin board={b} admin={manager} onRemoved={() => router.replace('/tahta')} />
    </Screen>
  );
}
