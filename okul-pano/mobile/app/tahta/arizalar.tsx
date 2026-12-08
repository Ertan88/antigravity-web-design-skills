import { BOARD_FAULT_LABELS, errorText, type BoardDevice, type BoardFaultChecks, type BoardFaultKind } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, Share, View } from 'react-native';
import { api } from '../../src/api.ts';
import { useAuth, useSchoolPath } from '../../src/auth.tsx';
import { Text } from '../../src/text.tsx';
import { colors, font } from '../../src/theme.ts';
import { Badge, Button, Card, confirm, Empty, ErrorNote, Icon, Loading, Screen, T } from '../../src/ui.tsx';

/*
 * Tahta arızaları (idare ve tahta sorumluları). Açık arızada tahtanın kendi testi (tasarım B): önce olası neden, sonra
 * servis bilgisi, test ayrıntıları katlanır; yeniden başlatma yalnızca kilitli ve bağlı tahtada.
 */

interface Fault {
  id: string;
  boardId: string;
  boardName: string;
  category: BoardFaultKind;
  note: string | null;
  reportedBy: string | null;
  createdAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
  diagnosis: { checks: BoardFaultChecks; device: BoardDevice; cause: { text: string; hardware: boolean }; at: string | null } | null;
  online: boolean;
  locked: boolean;
  lastSeenAt: string | null;
}

type Level = 'ok' | 'warn' | 'bad' | 'unknown';

function checkRows(c: BoardFaultChecks): { label: string; value: string; level: Level }[] {
  const count = (n: number | null, none: string, some: string) => (n === null ? { value: 'Okunamadı', level: 'unknown' as const } : n === 0 ? { value: none, level: 'bad' as const } : { value: some, level: 'ok' as const });
  return [
    { label: 'Dokunmatik', ...count(c.touch, 'Bağlı değil', 'Bağlı') },
    { label: 'Ekran', ...count(c.displays, 'Bağlı ekran yok', 'Bağlı') },
    { label: 'Ses', ...(c.audio === 0 ? { value: 'Ses kartı yok', level: 'bad' as const } : c.muted ? { value: 'Ses kapalı', level: 'warn' as const } : c.audio === null ? { value: 'Okunamadı', level: 'unknown' as const } : { value: 'Çalışıyor', level: 'ok' as const }) },
    { label: 'İnternet', ...(c.latencyMs === null ? { value: 'Ölçülemedi', level: 'unknown' as const } : { value: `${c.latencyMs} ms`, level: c.latencyMs > 1500 ? ('warn' as const) : ('ok' as const) }) },
    { label: 'Disk', ...(c.diskFreePct === null ? { value: 'Okunamadı', level: 'unknown' as const } : { value: `%${Math.round(c.diskFreePct)} boş`, level: c.diskFreePct < 5 ? ('warn' as const) : ('ok' as const) }) },
    { label: 'Saat', ...(c.clockOffsetSec === null ? { value: 'Okunamadı', level: 'unknown' as const } : Math.abs(c.clockOffsetSec) >= 120 ? { value: `${Math.round(Math.abs(c.clockOffsetSec) / 60)} dk kaymış`, level: 'warn' as const } : { value: 'Doğru', level: 'ok' as const }) },
  ];
}

const when = (iso: string) => {
  const d = new Date(iso);
  const time = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(d).replace(':', '.');
  if (d.toDateString() === new Date().toDateString()) return `bugün ${time}`;
  if (d.toDateString() === new Date(Date.now() - 86400_000).toDateString()) return `dün ${time}`;
  return new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long' }).format(d);
};

const serviceText = (f: Fault) => {
  const d = f.diagnosis?.device;
  return [d?.model && `Model ${d.model}`, d?.serial && `Seri no ${d.serial}`, d?.os, d?.version && `Okul Yayın ${d.version}`].filter(Boolean).join(' · ');
};

const fresh = (f: Fault) => Date.now() - Date.parse(f.createdAt) < 120_000;

export default function TahtaArizalar() {
  const path = useSchoolPath('boards');
  const { school } = useAuth();
  const qc = useQueryClient();
  const key = [school?.id, 'boards', 'faults'];
  const q = useQuery({ queryKey: key, queryFn: () => api<Fault[]>(`${path}/faults`), refetchInterval: (query) => ((query.state.data ?? []).some((f) => !f.resolvedAt && !f.diagnosis && f.online && fresh(f)) ? 5_000 : 60_000) });
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const resolve = async (f: Fault) => {
    setBusy(f.id);
    setError(null);
    try {
      await api(`${path}/faults/${f.id}/resolve`, { method: 'POST', body: {} });
      await qc.invalidateQueries({ queryKey: [school?.id, 'boards'] });
    } catch (e) {
      setError(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(null);
    }
  };
  const restart = async (f: Fault) => {
    if (!(await confirm({ title: `${f.boardName} yeniden başlatılsın mı?`, message: 'Tahta kapanıp yeniden açılır; bu bir iki dakika sürer. Kilitli olduğu için kimsenin çalışması kesilmez.', tone: 'warning', confirmLabel: 'Yeniden başlat' }))) return;
    setBusy(`r:${f.id}`);
    setError(null);
    try {
      await api(`${path}/${f.boardId}/restart`, { method: 'POST', body: {} });
      setNote(`${f.boardName} yeniden başlatılıyor.`);
    } catch (e) {
      setError(errorText(e, 'Yeniden başlatılamadı'));
    } finally {
      setBusy(null);
    }
  };

  const rows = [...(q.data ?? [])].sort((a, b) => Number(Boolean(a.resolvedAt)) - Number(Boolean(b.resolvedAt)));
  return (
    <Screen back title="Arızalar" refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <ErrorNote error={q.error} />
      {error && (
        <T size={font.md} color={colors.danger}>
          {error}
        </T>
      )}
      {note && (
        <T size={font.md} color={colors.success}>
          {note}
        </T>
      )}
      {q.isLoading ? (
        <Loading />
      ) : !rows.length && !q.error ? (
        <Empty icon="tv-outline" title="Arıza yok" text="Öğretmenler tahtadaki arızayı tahtanın sayfasındaki “Arıza bildir” ile bildirir." />
      ) : (
        rows.map((f) => {
          const checks = f.diagnosis ? checkRows(f.diagnosis.checks) : [];
          const tally = (l: Level) => checks.filter((c) => c.level === l).length;
          const summary = [tally('bad') && `${tally('bad')} sorun`, tally('warn') && `${tally('warn')} uyarı`, tally('ok') && `${tally('ok')} normal`].filter(Boolean).join(', ');
          const service = serviceText(f);
          const shut = Boolean(f.resolvedAt);
          return (
            <View key={f.id} style={{ gap: 8, opacity: shut ? 0.55 : 1 }}>
              <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.ink }} numberOfLines={2}>
                    {f.boardName} · {BOARD_FAULT_LABELS[f.category] ?? f.category}
                  </Text>
                  <T size={font.sm} color={colors.muted}>
                    {shut ? `Giderildi · ${when(f.resolvedAt!)}${f.resolvedBy ? ` · ${f.resolvedBy}` : ''}` : `${f.reportedBy ?? 'Bildirildi'} · ${when(f.createdAt)}`}
                  </T>
                  {!shut && f.note ? (
                    <T size={font.sm} color={colors.muted}>
                      “{f.note}”
                    </T>
                  ) : null}
                </View>
                <Badge tone={shut ? 'success' : 'warning'}>{shut ? 'Giderildi' : 'Açık'}</Badge>
              </Card>
              {!shut && (
                <>
                  {f.diagnosis ? (
                    <>
                      <View style={{ borderRadius: 16, borderWidth: 1, borderColor: colors.warning, backgroundColor: colors.warningSoft, padding: 12, gap: 4 }}>
                        <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.warning }}>Olası neden</Text>
                        <T size={font.md} color={colors.ink}>
                          {f.diagnosis.cause.text}
                        </T>
                      </View>
                      {service ? (
                        <Card style={{ gap: 8 }}>
                          <View>
                            <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.ink }}>Servis bilgisi</Text>
                            <T size={font.sm} color={colors.muted}>
                              {service}
                            </T>
                          </View>
                          <Button size="sm" variant="secondary" icon="share-outline" onPress={() => void Share.share({ message: `${f.boardName} · ${BOARD_FAULT_LABELS[f.category] ?? f.category}\n${service}` })}>
                            Servis bilgisini paylaş
                          </Button>
                        </Card>
                      ) : null}
                      <Card style={{ padding: 0 }}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityState={{ expanded: open === f.id }}
                          onPress={() => setOpen(open === f.id ? null : f.id)}
                          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, padding: 14, opacity: pressed ? 0.7 : 1 })}
                        >
                          <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.ink }}>Test ayrıntıları</Text>
                          <T size={font.sm} color={colors.muted} style={{ flex: 1 }}>
                            · {summary}
                          </T>
                          <Icon name={open === f.id ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
                        </Pressable>
                        {open === f.id &&
                          checks.map((c) => (
                            <View key={c.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 9, borderTopWidth: 1, borderTopColor: colors.divider }}>
                              <View
                                style={{
                                  width: 22,
                                  height: 22,
                                  borderRadius: 11,
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  backgroundColor: c.level === 'ok' ? colors.successSoft : c.level === 'warn' ? colors.warningSoft : c.level === 'bad' ? colors.dangerSoft : colors.divider,
                                }}
                              >
                                <Text style={{ fontSize: font.sm, fontWeight: '800', color: c.level === 'ok' ? colors.success : c.level === 'warn' ? colors.warning : c.level === 'bad' ? colors.danger : colors.muted }}>
                                  {c.level === 'ok' ? '✓' : c.level === 'warn' ? '!' : c.level === 'bad' ? '×' : '?'}
                                </Text>
                              </View>
                              <Text style={{ flex: 1, fontSize: font.md, fontWeight: '700', color: colors.ink }}>{c.label}</Text>
                              <T size={font.md} color={colors.muted}>
                                {c.value}
                              </T>
                            </View>
                          ))}
                      </Card>
                    </>
                  ) : (
                    <Card>
                      <T size={font.md} color={colors.muted}>
                        {f.online && fresh(f)
                          ? 'Tahta kendini test ediyor…'
                          : f.online
                            ? 'Bildirim geldiğinde tahta kapalıydı, test yapılamadı.'
                            : `Tahtaya ulaşılamadı, test yapılamadı.${f.lastSeenAt ? ` Tahta en son ${when(f.lastSeenAt)} görüldü.` : ''}`}
                      </T>
                    </Card>
                  )}
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    {f.online && f.locked && (
                      <Button variant="secondary" icon="refresh" loading={busy === `r:${f.id}`} disabled={Boolean(busy)} onPress={() => void restart(f)} style={{ flex: 1 }}>
                        Yeniden başlat
                      </Button>
                    )}
                    <Button loading={busy === f.id} disabled={Boolean(busy)} onPress={() => void resolve(f)} style={{ flex: 1 }}>
                      Giderildi
                    </Button>
                  </View>
                </>
              )}
            </View>
          );
        })
      )}
    </Screen>
  );
}
