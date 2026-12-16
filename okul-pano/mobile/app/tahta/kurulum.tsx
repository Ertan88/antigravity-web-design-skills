import { errorText } from '@okulpano/shared';
import { sharedRoomLabels } from '@okulpano/shared/schoolName';
import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { api } from '../../src/api.ts';
import { useAuth, useSchoolPath } from '../../src/auth.tsx';
import { lockNote, unlockState, useBoards, versionBehind, type BoardRow, type BoardSetupItem, type UnlockResult } from '../../src/boards.tsx';
import { useSchoolInfo } from '../../src/data.ts';
import { classLabel } from '../../src/day.ts';
import { Text } from '../../src/text.tsx';
import { colors, font } from '../../src/theme.ts';
import { Button, Card, Chip, ErrorNote, Field, Icon, Loading, Screen, T, ToggleRow } from '../../src/ui.tsx';

/*
 * Tahta ilk kurulumu (tasarım B): telefonda kontrol listesi. Altı bölüm istenen sırada doldurulur; her bölümün
 * durumu solda (✓ tamam, ! eksik, sıra numarası yapılmadı). Güvenlikteki elle işaretlenen adımlar "Sonra"
 * bırakılabilir; bunlar panelde "Kurulum eksik" olarak görünür. Zorunlular (yer, bağlantı, deneme) bitmeden
 * "Kurulumu bitir" açılmaz. Yalnızca idare ve tahta sorumluları açar.
 */

type Mark = 'ok' | 'later' | null;
type State = 'ok' | 'warn' | 'todo';

function StatusIcon({ state, n }: { state: State; n: number }) {
  const bg = state === 'ok' ? colors.successSoft : state === 'warn' ? colors.warningSoft : colors.dangerSoft;
  const fg = state === 'ok' ? colors.success : state === 'warn' ? colors.warning : colors.danger;
  return (
    <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      {state === 'ok' ? <Icon name="checkmark" size={17} color={fg} strokeWidth={2.6} /> : <Text style={{ fontWeight: '800', fontSize: font.md, color: fg }}>{state === 'warn' ? '!' : n}</Text>}
    </View>
  );
}

function Pill({ tone, children }: { tone: 'warn' | 'bad'; children: string }) {
  return (
    <View style={{ borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: tone === 'warn' ? colors.warningSoft : colors.dangerSoft }}>
      <Text style={{ fontSize: font.sm, fontWeight: '800', color: tone === 'warn' ? colors.warning : colors.danger }}>{children}</Text>
    </View>
  );
}

/** Kontrol listesinin bir bölümü: dokununca açılır (açılmayanlar yalnızca durum gösterir) */
function Section({ n, state, title, detail, pill, open, onPress, children }: { n: number; state: State; title: string; detail: string; pill?: ReactNode; open?: boolean; onPress?: () => void; children?: ReactNode }) {
  return (
    <Card style={{ gap: 12, borderRadius: 20 }}>
      <Pressable accessibilityRole={onPress ? 'button' : undefined} accessibilityState={onPress ? { expanded: Boolean(open) } : undefined} disabled={!onPress} onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <StatusIcon state={state} n={n} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.ink }}>{title}</Text>
          <Text style={{ fontSize: font.md, color: colors.muted, marginTop: 1 }} numberOfLines={2}>
            {detail}
          </Text>
        </View>
        {pill}
        {onPress && <Icon name={open ? 'chevron-up' : 'chevron-forward'} size={18} color={colors.faint} />}
      </Pressable>
      {open && children}
    </Card>
  );
}

/** Güvenlikte bir satır: tahtanın denetlediği (yalnızca durum) ya da elle "Tamam / Sonra" */
function CheckRow({ title, help, item, mark, onMark }: { title: string; help?: string; item: BoardSetupItem; mark?: (v: Mark) => void; onMark?: boolean }) {
  const auto = !mark;
  const label = item === 'ok' ? 'Tamam' : item === 'bad' ? 'Yok' : item === 'unknown' ? 'Bilinmiyor' : item === 'later' ? 'Sonra' : 'İşaretlenmedi';
  const color = item === 'ok' ? colors.success : item === 'bad' ? colors.danger : item === 'todo' ? colors.danger : colors.warning;
  return (
    <View style={{ gap: 6, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ flex: 1, fontSize: font.md, fontWeight: '700', color: colors.ink }}>{title}</Text>
        {auto && <Text style={{ fontSize: font.sm, fontWeight: '800', color }}>{label}</Text>}
      </View>
      {help && <T size={font.sm} color={colors.muted}>{help}</T>}
      {mark && (
        <View style={{ flexDirection: 'row', gap: 8, opacity: onMark ? 0.6 : 1 }}>
          <Chip label="Tamam" icon={item === 'ok' ? 'checkmark' : undefined} selected={item === 'ok'} onPress={() => mark(item === 'ok' ? null : 'ok')} />
          <Chip label="Sonra" selected={item === 'later'} onPress={() => mark(item === 'later' ? null : 'later')} />
        </View>
      )}
    </View>
  );
}

/** GRUB ekranında klavye İngilizce düzendedir: sunucudaki kuralla aynı (Türkçe harf ve i harfi yok) */
const GRUB_RE = /^[A-HJ-Za-hj-z0-9]{8,32}$/;

/**
 * Açılış menüsü şifresi (isteğe bağlı adım). Okul panelden şifre koyduysa tahta onu kendisi kurar; koymadıysa burada
 * bu tahtaya şifre konabilir ya da adım atlanır. Kullanılmıyorsa eksik sayılmaz.
 */
function GrubStep({ item, busy, onSave, onSkip }: { item: BoardSetupItem; busy: boolean; onSave: (password: string) => Promise<boolean>; onSkip: () => void }) {
  const [pw, setPw] = useState('');
  const [form, setForm] = useState(false);
  const bad = pw.length > 0 && !GRUB_RE.test(pw);
  const label = item === 'ok' ? 'Kuruldu' : item === 'off' ? 'Kullanılmıyor (okul seçimi)' : item === 'skip' ? 'Kullanılmıyor (atlandı)' : item === 'bad' ? 'Kurulmadı' : 'Kuruluyor';
  const color = item === 'ok' ? colors.success : item === 'off' || item === 'skip' ? colors.muted : item === 'bad' ? colors.danger : colors.warning;
  const showForm = item === 'off' || (item === 'skip' && form);
  return (
    <View style={{ gap: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ flex: 1, fontSize: font.md, fontWeight: '700', color: colors.ink }}>Açılış menüsü şifresi</Text>
        <Text style={{ fontSize: font.sm, fontWeight: '800', color }}>{label}</Text>
      </View>
      {item === 'bad' || item === 'unknown' ? (
        <T size={font.sm} color={colors.muted}>
          Şifreyi tahta kendisi kurar (tahta programı 0.28.0 ve sonrası). Tahta güncellenince birkaç dakika içinde kurulur; tahta yine şifresiz açılır.
        </T>
      ) : item === 'skip' && !form ? (
        <View style={{ flexDirection: 'row' }}>
          <Chip label="Şifre koy" icon="key-outline" onPress={() => setForm(true)} />
        </View>
      ) : null}
      {showForm && (
        <>
          <T size={font.sm} color={colors.muted}>
            İsteğe bağlıdır. Koyarsanız tahtanın kurtarma kipi şifreyle korunur.
          </T>
          <Field
            label="Şifre"
            value={pw}
            onChangeText={setPw}
            secureTextEntry
            autoComplete="new-password"
            autoCapitalize="none"
            error={bad ? 'Yalnızca İngilizce harf ve rakam kullanın; Türkçe harf ve “i” harfi olmaz (8–32 karakter).' : undefined}
            help="Açılış menüsünde kullanıcı adı “okul” olarak sorulur. Şifreyi okulun yönetici şifreleriyle birlikte saklayın."
          />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button icon="shield-checkmark-outline" loading={busy} disabled={busy || !GRUB_RE.test(pw)} onPress={() => void onSave(pw).then((ok) => ok && setPw(''))}>
                Tahtaya kur
              </Button>
            </View>
            {item !== 'skip' && (
              <View style={{ flex: 1 }}>
                <Button variant="secondary" disabled={busy} onPress={onSkip}>
                  Bu adımı atla
                </Button>
              </View>
            )}
          </View>
        </>
      )}
    </View>
  );
}

const VOLUMES = [null, 50, 60, 70, 80, 90, 100] as const;

export default function TahtaKurulum() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { school, role } = useAuth();
  const manager = role === 'owner' || role === 'admin' || Boolean(school?.boardManager);
  const q = useBoards({ refetchInterval: 4000 });
  const qc = useQueryClient();
  const base = useSchoolPath('boards');
  const info = useSchoolInfo();
  const settings = info.data?.settings;
  const room = sharedRoomLabels(info.data?.name ?? '', settings?.schoolType);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [soundSent, setSoundSent] = useState(false);
  const b = q.data?.find((x) => x.id === id);

  const refresh = () => qc.invalidateQueries({ queryKey: [school?.id, 'boards'] });
  const call = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await refresh();
      return true;
    } catch (e) {
      setError(errorText(e, 'Olmadı'));
      return false;
    } finally {
      setBusy(null);
    }
  };
  // Deneme yalnızca tahta açıldığını ve kilitlendiğini kendisi bildirirse tamam sayılır (KURALLAR 3.8)
  const [opened, setOpened] = useState(false);
  const tryUnlock = () =>
    call('unlock', async () => {
      const r = await api<UnlockResult>(`${base}/${id}/unlock`, { method: 'POST', body: {} });
      if (!r.ok) throw new Error(r.reason);
      const st = unlockState({ ...r, board: b!.name });
      if (!st.done) throw new Error(st.note ?? st.title);
      setOpened(true);
    });
  const tryLock = () =>
    call('lock', async () => {
      const r = await api<{ delivered?: boolean; confirmed?: boolean }>(`${base}/${id}/lock`, { method: 'POST', body: {} });
      const n = lockNote(r);
      if (n) throw new Error(n);
      await api(`${base}/${id}/setup`, { method: 'PUT', body: { item: 'unlock', value: 'ok' } });
      setOpened(false);
    });
  const mark = (item: string, value: Mark) => call(`mark-${item}`, () => api(`${base}/${id}/setup`, { method: 'PUT', body: { item, value } }));
  const rules = (patch: Partial<Pick<BoardRow, 'breakExempt' | 'volumeMax' | 'noiseOff'>>) => call('rules', () => api(`${base}/${id}`, { method: 'PUT', body: { name: b!.name, ...patch } }));

  if (q.isLoading) return <Screen back title="Tahta kurulumu">{<Loading />}</Screen>;
  if (!b || !manager) return <Screen back title="Tahta kurulumu">{<ErrorNote error={q.error ?? new Error(b ? 'Tahtayı idare ve tahta sorumluları kurar.' : 'Tahta bulunamadı.')} />}</Screen>;
  const s = b.setup;
  if (!s || !('items' in s)) return <Screen back title={b.name}>{<Loading />}</Screen>;
  const it = s.items;

  // Bölümlerin durumu
  const placeOk = it.place === 'ok';
  // Açılış menüsü şifresi isteğe bağlı: kullanılmıyorsa (okul seçimi ya da atlandı) eksik sayılmaz
  const security = [it.vt, it.grub, it.bios, it.source, it.admin].filter((x) => x !== 'off' && x !== 'skip');
  const secMissing = security.filter((x) => x !== 'ok').length;
  // Rozet: eksik olanlar ve sonraya bırakılanlar ayrı sayılır ("Sonra" bitirmeyi engellemez)
  const secBad = security.filter((x) => x === 'todo' || x === 'bad').length;
  const secLater = security.filter((x) => x === 'later').length;
  const secPill = [secBad ? `${secBad} eksik` : null, secLater ? `${secLater} sonraya` : null].filter(Boolean).join(' · ');
  const secTodo = [it.bios, it.source, it.admin].some((x) => x === 'todo');
  const connOk = it.net === 'ok' && it.clock !== 'bad';
  const testOk = it.unlock === 'ok' && it.sound === 'ok';
  const behind = versionBehind(b);
  const sections: State[] = [placeOk ? 'ok' : 'todo', 'ok', secMissing === 0 ? 'ok' : secTodo ? 'todo' : 'warn', connOk ? (it.clock === 'unknown' ? 'warn' : 'ok') : 'todo', testOk ? 'ok' : 'todo', behind ? 'warn' : 'ok'];
  const doneCount = sections.filter((x) => x === 'ok').length;

  const where = [b.kind === 'workshop' ? room.one : 'Sınıf', b.kind === 'class' && b.className ? classLabel(b.className) : b.kind === 'workshop' ? b.name : null, b.floor].filter(Boolean).join(' · ');
  const volume = b.volumeMax ?? null;
  const schoolVolume = settings?.boardVolumeMax ?? 100;
  const volText = volume === null ? `okulun sınırı (${schoolVolume >= 100 ? 'sınır yok' : `%${schoolVolume}`})` : volume >= 100 ? 'ses sınırı yok' : `ses %${volume}`;
  const offset = typeof b.health?.clockOffsetSec === 'number' ? Math.abs(Math.round(b.health.clockOffsetSec as number)) : null;
  const firstMissing = [it.bios === 'todo' && 'BIOS şifresi', it.source === 'todo' && 'kaynak kilidi', it.admin === 'todo' && 'yönetici (etapadmin) şifresi', it.grub === 'bad' && 'açılış menüsü şifresi', it.vt === 'bad' && 'konsola geçiş kilidi'].filter(Boolean) as string[];
  const laterList = [it.bios === 'later' && 'BIOS', it.source === 'later' && 'kaynak kilidi', it.admin === 'later' && 'yönetici (etapadmin) şifresi'].filter(Boolean) as string[];
  const canFinish = placeOk && it.net === 'ok' && it.clock !== 'bad' && !secTodo && testOk;
  // "Kurulumu bitir" kapalıyken nedeni düğmenin altında yazar
  const testLeft = [it.unlock !== 'ok' && 'aç ve kilitle', it.sound !== 'ok' && 'ses'].filter(Boolean).join(', ');
  const finishLeft = [
    !placeOk && 'Tür ve yer',
    it.net !== 'ok' && 'Bağlantı (tahta internete bağlı değil)',
    it.clock === 'bad' && 'Saat (tahtanın saati yanlış)',
    secTodo && 'Güvenlik (işaretlenmeyen adımlarda “Tamam” ya da “Sonra” seçin)',
    !testOk && `Deneme (${testLeft})`,
  ].filter(Boolean) as string[];
  const toggle = (k: string) => setOpen(open === k ? null : k);

  const finish = async () => {
    const ok = await call('finish', () => api(`${base}/${id}/setup/finish`, { method: 'POST', body: {} }));
    if (ok) router.replace(`/tahta/${id}`);
  };

  return (
    <Screen back title={b.name} subtitle={s.done ? 'Kurulum bitti' : `${doneCount} / 6 tamam`} refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <Section n={1} state={sections[0]!} title="Tür ve yer" detail={placeOk ? where || 'Seçildi' : 'Sınıf ya da atölye seçilmedi'} pill={placeOk ? undefined : <Pill tone="bad">Seç</Pill>} onPress={() => router.push(`/tahta/bagla?id=${b.id}&geri=1`)} />

      <Section n={2} state="ok" title="Kurallar" detail={`${b.breakExempt ? 'Teneffüste açık kalır' : 'Okulun ayarları'} · ${volText}`} open={open === 'rules'} onPress={placeOk ? () => toggle('rules') : undefined}>
        <ToggleRow label="Teneffüste açık kalabilir" description="Ör. kütüphane: ders günü boyunca açık kalır." value={b.breakExempt} onChange={(v) => void rules({ breakExempt: v })} />
        <View style={{ gap: 8 }}>
          <T size={font.md} weight="700">
            Ses üst sınırı
          </T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {VOLUMES.map((v) => (
              <Chip key={String(v)} label={v === null ? 'Okulun sınırı' : v >= 100 ? 'Sınır yok' : `%${v}`} selected={volume === v} onPress={() => void rules({ volumeMax: v })} />
            ))}
          </View>
        </View>
        {settings?.boardNoise && <ToggleRow label="Gürültü uyarısı" description="Atölye, kütüphane gibi yerlerde kapatılabilir." value={!b.noiseOff} onChange={(v) => void rules({ noiseOff: !v })} />}
      </Section>

      <Section
        n={3}
        state={sections[2]!}
        title="Güvenlik"
        detail={firstMissing.length ? `${firstMissing[0]![0]!.toLocaleUpperCase('tr')}${firstMissing[0]!.slice(1)} ${firstMissing.length > 1 ? `ve ${firstMissing.length - 1} adım daha eksik` : 'eksik'}` : laterList.length ? `Sonraya bırakılan: ${laterList.join(', ')}` : 'Hepsi tamam'}
        pill={secPill ? <Pill tone={secTodo ? 'bad' : 'warn'}>{secPill}</Pill> : undefined}
        open={open === 'security'}
        onPress={() => toggle('security')}
      >
        <T size={font.sm} color={colors.muted}>
          Bitirmek için BIOS, kaynak kilidi ve yönetici (etapadmin) şifresinde “Tamam” ya da “Sonra” seçmeniz yeterli. Konsola geçişi ve açılış menüsü şifresini tahta kendisi denetler.
        </T>
        <CheckRow title="Konsola geçiş kapalı" help={it.vt === 'bad' ? 'Tahta programını yeniden kurun; kilit ayarı programla gelir.' : it.vt === 'unknown' ? 'Tahta programı 0.21.0 ve sonrası denetler.' : 'Tahta denetler.'} item={it.vt} />
        <GrubStep item={it.grub} busy={busy === 'grub'} onSave={(password) => call('grub', () => api(`${base}/${id}/grub`, { method: 'PUT', body: { password } }))} onSkip={() => void call('grub', () => api(`${base}/${id}/grub`, { method: 'PUT', body: { skip: true } }))} />
        <CheckRow title="BIOS şifresi" help="USB'den başka sistem açılamasın. Şifreyi ilçe biliyorsa “Sonra” seçin." item={it.bios} mark={(v) => void mark('bios', v)} onMark={busy === 'mark-bios'} />
        <CheckRow title="Kaynak kilidi" help="Tahtanın kumandasından HDMI ya da Android'e geçiş kapalı." item={it.source} mark={(v) => void mark('source', v)} onMark={busy === 'mark-source'} />
        <CheckRow title="Yönetici (etapadmin) şifresi değişti" help="Pardus'un etapadmin şifresi okulun bildiği yeni şifre." item={it.admin} mark={(v) => void mark('admin', v)} onMark={busy === 'mark-admin'} />
      </Section>

      <Section
        n={4}
        state={sections[3]!}
        title="Bağlantı ve saat"
        detail={`${it.net === 'ok' ? 'İnternet var' : 'Tahta bağlı değil'} · ${offset === null ? 'saat farkı bilinmiyor' : `saat farkı ${offset} sn`}`}
        pill={it.net === 'ok' ? undefined : <Pill tone="bad">Bağlı değil</Pill>}
      />

      <Section n={5} state={sections[4]!} title="Deneme" detail={testOk ? 'Açıldı, kilitlendi, ses duyuldu' : 'Aç, kilitle, ses'} pill={testOk ? undefined : <Pill tone="bad">Başla</Pill>} open={open === 'test'} onPress={() => toggle('test')}>
        {it.net !== 'ok' ? (
          <T size={font.md} color={colors.muted}>
            Deneme için tahtanın açık ve internete bağlı olması gerekir.
          </T>
        ) : (
          <>
            <View style={{ gap: 8 }}>
              <T size={font.md} weight="700">
                {it.unlock === 'ok' ? '✓ Aç ve kilitle denendi' : opened ? 'Tahta açıldı. Şimdi kilitleyin.' : b.unlocked ? 'Şimdi tahtayı kilitleyin.' : '1. Tahtayı telefondan açın'}
              </T>
              {it.unlock !== 'ok' &&
                (b.unlocked ? (
                  <Button
                    variant="secondary"
                    icon="lock-closed-outline"
                    loading={busy === 'lock'}
                    disabled={Boolean(busy)}
                    onPress={() => void tryLock()}
                  >
                    Kilitle
                  </Button>
                ) : (
                  <Button variant="secondary" icon="lock-open-outline" loading={busy === 'unlock'} disabled={Boolean(busy)} onPress={() => void tryUnlock()}>
                    Aç
                  </Button>
                ))}
            </View>
            <View style={{ gap: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border }}>
              <T size={font.md} weight="700">
                {it.sound === 'ok' ? '✓ Ses duyuldu' : '2. Ses denemesi'}
              </T>
              {it.sound !== 'ok' && (
                <>
                  <T size={font.sm} color={colors.muted}>
                    {soundSent ? 'Tahta üç kez uyarı sesi çaldı mı? Duymadıysanız tahtanın sesini açıp yeniden çalın.' : 'Tahta üç kez uyarı sesi çalar ve üstte “Ses denemesi” yazar.'}
                  </T>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Button variant="secondary" icon="play-circle-outline" loading={busy === 'sound'} disabled={Boolean(busy)} onPress={() => void call('sound', () => api(`${base}/${id}/setup/sound`, { method: 'POST', body: {} })).then((ok) => ok && setSoundSent(true))}>
                        {soundSent ? 'Yeniden çal' : 'Sesi çal'}
                      </Button>
                    </View>
                    {soundSent && (
                      <View style={{ flex: 1 }}>
                        <Button icon="checkmark" loading={busy === 'mark-sound'} disabled={Boolean(busy)} onPress={() => void mark('sound', 'ok')}>
                          Duydum
                        </Button>
                      </View>
                    )}
                  </View>
                </>
              )}
            </View>
          </>
        )}
      </Section>

      <Section n={6} state={sections[5]!} title="Sürüm" detail={b.agentVersion ? `Tahta programı ${b.agentVersion}${behind ? ` · yeni sürüm ${b.latestVersion}, kendiliğinden güncellenir` : b.latestVersion ? ' · güncel' : ''}` : 'Tahta henüz bildirmedi'} />

      {error && (
        <T size={font.md} color={colors.danger}>
          {error}
        </T>
      )}
      {s.done ? (
        <T size={font.sm} color={colors.muted}>
          Kurulum bitti. Sonraya bırakılan adımlar panelde “Kurulum eksik” olarak görünür; burada işaretlenince kalkar.
        </T>
      ) : (
        <>
          <T size={font.sm} color={colors.muted}>
            Bölümler istenen sırada doldurulur. Zorunlular bitmeden “Kurulumu bitir” açılmaz; sonraya bırakılanlar panelde “Kurulum eksik” olarak görünür.
          </T>
          <Button loading={busy === 'finish'} disabled={!canFinish || Boolean(busy)} onPress={() => void finish()}>
            Kurulumu bitir
          </Button>
          {!canFinish && finishLeft.length > 0 && (
            <T size={font.md} weight="700" color={colors.danger}>
              {`Bitirmek için kalan: ${finishLeft.join(', ')}.`}
            </T>
          )}
        </>
      )}
    </Screen>
  );
}
