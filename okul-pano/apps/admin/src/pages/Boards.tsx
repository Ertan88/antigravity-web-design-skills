import { BoardJobs } from './BoardJobs.tsx';
import { PlanView } from './BoardPlan.tsx';
import { BioUnlockCard, ChannelCard, CleanSessionsCard, FaultContactsCard, LockLookCard, LockPanoCard, FaultList, GrubCard, NoiseCard, PanelKeysCard, UsageReport, UsbCard, VolumeCard } from './BoardsExtra.tsx';
import { WEEKDAY_NAMES, BOARD_EVENT_LABELS, BOARD_FAULT_LABELS, boardEventText, boardOfflineState, errorText, formalName, sharedRoomLabels, zoneKey, zoneNames, type BoardFaultKind, type BoardStop, type PlanSpot, type SchoolSettings } from '@okulpano/shared';
import { classLabel, gradeLabel } from '../lib/classLabel.ts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useMemo, useRef, useState } from 'react';
import { confirm } from '../components/confirm.tsx';
import { AlertTriangle, Check, Copy, Dots, KeyRound, Lock, LockOpen, Megaphone, Paperclip, Plus, Presentation, RefreshCw, Settings, Trash2, WifiOff } from '../components/icons.tsx';
import { Popover } from '../components/pickers.tsx';
import { useToast } from '../components/Toast.tsx';
import { Alert, Button, Card, DeleteButton, EmptyState, Field, Input, Modal, PageHeader, Segmented, Select, Spinner, Textarea, Toggle } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useList, useSchool, useSchoolPath, type ClassGroup, type School } from '../lib/data.ts';
import { formatDateTime, timeAgo } from '../lib/format.ts';

/*
 * Akıllı tahtalar (Pardus ETAP tahta kilidi): eşleştirme, derslik ve kat, teneffüste açık istisnası, güncelleme
 * kanalı, anlık durum, uzaktan aç / kilitle, kayıtlar (idare, 30 gün). Kurallar ve kurulum: docs/tahta-kilidi.md,
 * docs/tahta-kurulum.md.
 */

interface Board {
  id: string;
  name: string;
  classGroupId: string | null;
  className: string | null;
  floor: string | null;
  /** Atölye ve laboratuvarın alanı (ör. "Atölye binası") */
  zone?: string | null;
  breakExempt: boolean;
  channel: 'stable' | 'beta';
  paired: boolean;
  online: boolean;
  /** off kapalı (ders dışında, sorun değil), offline ders saatinde bağlantı yok, ui kilit ekranı çalışmıyor, unlocked kilitlenmedi */
  condition?: 'ok' | 'off' | 'offline' | 'ui' | 'unlocked';
  volumeMax?: number | null;
  noiseOff?: boolean;
  panoOff?: boolean;
  openFaults?: BoardFaultKind[];
  planPos?: { row: 'top' | 'bottom'; order: number } | null;
  /** Yer adı (krokideki kod) ve kat planındaki yeri */
  placeName?: string | null;
  plan?: PlanSpot | null;
  lastSeenAt: string | null;
  /** Çevrimdışı tahtanın kapanış nedeni (kapatıldı, yeniden başlıyor, hizmet durduruldu) */
  stop?: BoardStop | null;
  agentVersion: string | null;
  /** Kanalın son sürümü (bilinmiyorsa null) */
  latestVersion?: string | null;
  health: Record<string, unknown> | null;
  unlocked: { until: string; by: string | null } | null;
  /** Bugünkü son açılış (yalnızca yönetene): kim, ne zaman, nasıl */
  lastOpen?: { by: string | null; at: string; how: 'scan' | 'remote' | 'bio' | 'code' } | null;
  exam: { title: string | null; until: string; by: string | null } | null;
  kind: 'class' | 'workshop';
  roomClassIds: string[];
  roomSubjects: string[];
  roomConflicts?: { open: number; total: number };
  needsSetup: boolean;
  removeRequested: boolean;
  /** İlk kurulum kontrol listesi (telefonda yapılır); yalnızca yönetene ayrıntılı gelir */
  setup?: { done: boolean; later?: number; legacy?: boolean; items?: Record<string, 'ok' | 'later' | 'todo' | 'bad' | 'unknown' | 'off' | 'skip'> };
}

const SETUP_LABELS: Record<string, string> = { vt: 'konsola geçiş kilidi', grub: 'açılış menüsü şifresi', bios: 'BIOS şifresi', source: 'kaynak kilidi', admin: 'yönetici şifresi', unlock: 'aç-kilitle denemesi', sound: 'ses denemesi' };

/** "Kurulum eksik": telefondaki kurulum bitmedi ya da sonraya bırakılan adım var (eski tahtalar sayılmaz) */
function setupGap(b: Board): string | null {
  const s = b.setup;
  if (!s?.items || b.needsSetup || s.legacy) return null;
  if (s.done && !s.later) return null;
  const miss = Object.entries(s.items)
    .filter(([k, v]) => SETUP_LABELS[k] && (v === 'todo' || v === 'later' || v === 'bad'))
    .map(([k]) => SETUP_LABELS[k]);
  return `${s.done ? 'Sonraya bırakılan' : 'Kurulum bitmedi'}${miss.length ? `: ${miss.join(', ')}` : ''}. Telefonda tahtanın kurulum listesinden tamamlanır.`;
}

interface BoardOptions {
  areas: string[];
  /** Daha önce girilen atölye alanları */
  zones?: string[];
  floors: string[];
  outdoorAreas: string[];
  subjects: string[];
  classSubjects?: Record<string, string[]>;
}

type FormValue = { name: string; placeName: string; kind: 'class' | 'workshop'; classGroupId: string; roomClassIds: string[]; roomSubjects: string[]; floor: string; zone: string; breakExempt: boolean; channel: 'stable' | 'beta'; volumeMax: number | null; noiseOff: boolean; panoOff: boolean };

const chip = (on: boolean) => clsx('inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors', on ? 'border-ink bg-ink text-surface' : 'border-slate-200 text-slate-600 hover:border-slate-400');

interface BoardEvent {
  id: string;
  boardId: string;
  action: string;
  via: string | null;
  note: string | null;
  at: string;
  userName: string | null;
}

const INSTALL_KEY = (key: string) => `wget -O /tmp/okulyayin-tahta.deb https://github.com/Ertan88/antigravity-web-design-skills/releases/download/okul-pano-tahta/okulyayin-tahta.deb && sudo apt install -y /tmp/okulyayin-tahta.deb && sudo okulyayin-tahta-baglan ${key}`;
const INSTALL = 'wget -O /tmp/okulyayin-tahta.deb https://github.com/Ertan88/antigravity-web-design-skills/releases/download/okul-pano-tahta/okulyayin-tahta.deb && sudo apt install -y /tmp/okulyayin-tahta.deb';

const ACTION = BOARD_EVENT_LABELS;
const VIA: Record<string, string> = { lesson: 'dersin öğretmeni', cover: 'görevlendirilen', duty: 'nöbetçi', admin: 'idare', shared: 'ortak derslik', teacher: 'öğretmen, karekodla' };

const hhmm = (iso: string) => new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

/** Saatin bulunma eki ("09:52'de", "10:30'da", "08:40'ta"): dakika sıfırsa saate göre */
function atTime(iso: string): string {
  const t = hhmm(iso);
  const [h, m] = t.split(':').map(Number) as [number, number];
  const n = m || h;
  const last = n % 10;
  const word = last ? ['', 'de', 'de', 'te', 'te', 'te', 'da', 'de', 'de', 'da'][last]! : (['da', 'da', 'de', 'da', 'ta', 'de'][Math.floor(n / 10) % 6] ?? 'da');
  return `${t}'${word}`;
}

const OPEN_HOW: Record<NonNullable<Board['lastOpen']>['how'], string> = { scan: 'karekodla', remote: 'uzaktan', bio: 'parmak iziyle', code: 'internetsiz kodla' };

/** Kartta açan (tasarım 2A): açıkken "Ayşe YILMAZ açtı" ve saat, kilitliyken bugünkü son açan */
function openerLines(b: Board): { main: string | null; sub: string | null } {
  const o = b.lastOpen;
  if (b.unlocked && o) return { main: o.by ? `${formalName(o.by)} açtı` : 'İnternetsiz kodla açıldı', sub: o.by ? `${atTime(o.at)}, ${OPEN_HOW[o.how]}` : atTime(o.at) };
  if (b.unlocked || b.exam) return { main: null, sub: b.unlocked?.by ?? b.exam?.by ?? null };
  if (!b.paired || b.needsSetup || b.lastOpen === undefined) return { main: null, sub: null };
  if (!o) return { main: null, sub: 'Bugün açılmadı' };
  if (!o.by) return { main: null, sub: `Son açılış: internetsiz kodla (${hhmm(o.at)})` };
  return { main: null, sub: `Son açan: ${formalName(o.by)} (${hhmm(o.at)}${o.how === 'code' ? ', internetsiz kodla' : ''})` };
}

/** Son güncelleme denetiminin sonucu (tahta bildirir): panelde "Hepsini güncelle" sonrası ne olduğu görünsün */
function updateText(b: Board): string | null {
  const u = b.health?.update as { state?: string; latest?: string } | undefined;
  if (!u?.state) return b.agentVersion ? `sürüm ${b.agentVersion}` : null;
  const v = b.agentVersion ? `sürüm ${b.agentVersion}` : '';
  if (u.state === 'latest') return `${v} · güncel`;
  if (u.state === 'installing') return `güncelleniyor${u.latest ? ` → ${u.latest}` : ''}`;
  // Bekleme nedeni: kilitli tahta ilk uygun anda kurar; açık tahta 0.20.0'dan önce kilitlenince, sonra uygun anda
  // (açılalı 10 dakika olmuşsa, ses çalmıyorsa ve dosya aktarılmıyorsa) kurar
  if (u.state === 'waiting') return `${v} · ${b.unlocked && (!b.agentVersion || versionLess(b.agentVersion, OPEN_UPDATE_FROM)) ? 'kilitlenince güncellenecek' : 'birazdan güncellenecek'}`;
  if (u.state === 'failed') return `${v} · güncelleme olmadı`;
  return v || null;
}

/** Açık tahtada da güncelleme kuran ilk tahta programı sürümü */
const OPEN_UPDATE_FROM = '0.20.0';

const versionLess = (a: string, b: string) => {
  const pa = a.split('.').map((x) => Number(x) || 0);
  const pb = b.split('.').map((x) => Number(x) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0);
  return false;
};

/**
 * Güncelleme sürüyor mu (tasarım 2A): tahta indirirken yüzdeyi, kurulum başlarken "installing" bildirir. Bildirim 10
 * dakikadan eskiyse ya da tahta yeni sürümle açıldıysa sürmüyor sayılır (kurulumda hizmet yeniden başlar, kısa süre
 * çevrimdışı görünebilir).
 */
export function updateProgress(b: Board): { state: 'downloading' | 'installing'; pct: number | null } | null {
  const u = b.health?.update as { state?: string; latest?: string; at?: string; pct?: unknown } | undefined;
  if (!u || (u.state !== 'downloading' && u.state !== 'installing')) return null;
  const at = u.at ? Date.parse(u.at) : NaN;
  if (!Number.isFinite(at) || Date.now() - at > 10 * 60_000) return null;
  if (u.latest && b.agentVersion && !versionLess(b.agentVersion, u.latest)) return null;
  const pct = typeof u.pct === 'number' ? Math.max(0, Math.min(100, Math.round(u.pct))) : null;
  return { state: u.state, pct: u.state === 'downloading' ? pct : null };
}

/**
 * Kartta sürüm hapı: kapalı ve eski sürümdeki tahta kırmızı, açık ve eski sürümdeki turuncu, son sürümdeki yeşil (cam
 * görünümü, iki temada). Güncelleme sürerken mavi hap ilerlemeyle dolar; kurulumda çizgili görünür.
 */
function versionPill(b: Board): { label: string; tone: 'red' | 'amber' | 'green' | 'blue'; fill?: number | 'stripe' } | null {
  if (!b.paired) return null;
  const p = updateProgress(b);
  if (p?.state === 'installing') return { label: 'Kuruluyor…', tone: 'blue', fill: 'stripe' };
  if (p) return { label: p.pct === null ? 'Güncelleniyor' : `Güncelleniyor · %${p.pct}`, tone: 'blue', fill: p.pct ?? 0 };
  if (!b.agentVersion || !b.latestVersion) return null;
  const old = versionLess(b.agentVersion, b.latestVersion);
  if (!old) return { label: `Güncel · ${b.agentVersion}`, tone: 'green' };
  if (!b.online) return { label: 'Açılınca güncellenecek', tone: 'red' };
  return { label: 'Güncelleme bekliyor', tone: 'amber' };
}

/** Bekleyen Pardus güncellemeleri (tahta günde bir sayar): kartta "143 güncelleme" ya da "Yeniden başlatılacak" */
export function osUpdatePill(b: Board): string | null {
  const u = b.health?.osUpdates as { pending?: number; reboot?: boolean } | undefined;
  if (!b.paired || !u) return null;
  if (u.reboot) return 'Yeniden başlatılacak';
  return u.pending ? `${u.pending} güncelleme` : null;
}

const GLASS = 'inline-flex max-w-full items-center rounded-2xl leading-tight bg-linear-to-b px-2.5 py-0.5 text-2xs font-extrabold ring-1 backdrop-blur-md shadow-[inset_0_1px_0_rgb(255_255_255/0.55),0_1px_3px_rgb(0_0_0/0.08)] dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.12),0_1px_3px_rgb(0_0_0/0.4)]';
const GLASS_TONE = {
  red: 'from-red-500/25 to-red-500/10 text-red-700 ring-red-500/35',
  amber: 'from-amber-500/25 to-amber-500/10 text-amber-800 ring-amber-500/40',
  green: 'from-emerald-500/25 to-emerald-500/10 text-emerald-700 ring-emerald-500/35',
  blue: 'from-sky-500/20 to-sky-500/10 text-sky-800 ring-sky-500/40',
};
/** Kurulum aşaması: hapın içinde çizgili dolgu */
const STRIPE = { backgroundImage: 'repeating-linear-gradient(45deg, rgb(14 165 233 / 0.35) 0 8px, rgb(14 165 233 / 0.15) 8px 16px)' };

/** Çevrimdışı (tasarım 2A): kesik çizgili ve soluk; kilitli kart dolu ve yeşil noktalı, biçimden de ayrılır */
const OFFLINE_CLS = {
  gray: 'bg-transparent text-slate-500 border-[1.5px] border-dashed border-slate-300 dark:border-white/20',
  amber: 'bg-transparent text-amber-800 border-[1.5px] border-dashed border-amber-400',
  red: 'bg-red-50 text-red-800 ring-1 ring-red-200',
};
const LOCKED_CLS = 'bg-elevated text-slate-700 ring-1 ring-slate-200 shadow-sm dark:ring-white/12';
const sameDay = (iso: string) => new Date(iso).toDateString() === new Date().toDateString();

function status(b: Board): { label: string; cls: string; dot?: boolean } {
  // Panelin renk tokenları koyu temada kendiliğinden ters döner (index.css); ayrıca dark: rengi verilmez
  if (b.removeRequested) return { label: 'Kaldırılmayı bekliyor', cls: 'bg-rose-50 text-rose-800 ring-1 ring-rose-200' };
  if (b.needsSetup) return { label: 'Kurulum bekliyor', cls: 'bg-amber-50 text-amber-900 ring-1 ring-amber-200' };
  if (!b.paired) return { label: 'Eşleşme bekliyor', cls: 'bg-slate-100 text-slate-600' };
  if (b.condition === 'ui') return { label: 'Kilit ekranı çalışmıyor', cls: 'bg-red-50 text-red-800 ring-1 ring-red-200' };
  if (b.condition === 'unlocked') return { label: 'Kilitlenmedi', cls: 'bg-red-50 text-red-800 ring-1 ring-red-200' };
  if (b.exam) return { label: `Sınav · ${hhmm(b.exam.until)}'e kadar`, cls: 'bg-amber-50 text-amber-900 ring-1 ring-amber-200' };
  if (b.unlocked) return { label: `Açık · ${hhmm(b.unlocked.until)}'e kadar`, cls: 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200' };
  // Çevrimdışı (tasarım C): kapatıldı gri, nedeni bilinmeyen bağlantı kopması ders saatinde turuncu, hizmet durdurulduysa kırmızı
  if (!b.online) {
    const o = boardOfflineState(b);
    return { label: o.at ? `${o.label} · ${sameDay(o.at) ? hhmm(o.at) : timeAgo(o.at)}` : o.label, cls: OFFLINE_CLS[o.tone] };
  }
  return { label: 'Kilitli', cls: LOCKED_CLS, dot: true };
}

/** Tahtanın son 24 saati (tasarım C): kapanış, açılış, kilit hizmeti, bekçi, açma ve kilitleme; en yenisi üstte */
function BoardRecent({ boardId }: { boardId: string }) {
  const path = useSchoolPath('boards');
  const q = useQuery({ queryKey: [path, 'events', boardId], queryFn: () => api<BoardEvent[]>(`${path}/events?boardId=${boardId}`) });
  const since = Date.now() - 24 * 3600_000;
  const rows = (q.data ?? []).filter((e) => Date.parse(e.at) >= since);
  return (
    <div>
      <div className="mb-1.5 text-sm font-semibold text-slate-700">Son 24 saat</div>
      {q.isLoading ? (
        <Spinner />
      ) : rows.length ? (
        <ul className="max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-xl text-xs ring-1 ring-slate-200 dark:divide-white/10 dark:ring-white/10">
          {rows.map((e) => (
            <li key={e.id} className="flex gap-3 px-3 py-1.5">
              <b className="w-16 shrink-0 tabular-nums">{sameDay(e.at) ? hhmm(e.at) : `Dün ${hhmm(e.at)}`}</b>
              <span className="min-w-0 flex-1 text-slate-600">
                {boardEventText(e.action, e.note)}
                {e.userName ? ` · ${e.userName}` : ''}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-slate-500">Son 24 saatte kayıt yok.</p>
      )}
    </div>
  );
}

/** Tahta penceresinin üstü (tasarım 4A): durum hapları ve sekmeler */
function BoardEditHead({ board, tab, onTab, log }: { board: Board; tab: FormTab; onTab: (t: FormTab) => void; log: boolean }) {
  const st = status(board);
  const tabs: [FormTab, string][] = [
    ['general', 'Genel'],
    ['place', 'Yer ve dersler'],
    ['rules', 'Kurallar'],
    ...(log ? [['log', 'Kayıtlar'] as [FormTab, string]] : []),
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        <span className={clsx('rounded-full px-2.5 py-1 text-xs font-extrabold', st.cls)}>{st.label}</span>
        {board.lastSeenAt && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-600 dark:bg-white/10 dark:text-slate-300">{`son görülme ${timeAgo(board.lastSeenAt)}`}</span>}
        {board.agentVersion && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold tabular-nums text-slate-600 dark:bg-white/10 dark:text-slate-300">{board.agentVersion}</span>}
      </div>
      <div className="flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-white/10" role="tablist" aria-label="Tahta bölümleri">
        {tabs.map(([v, l]) => (
          <button key={v} type="button" role="tab" aria-selected={tab === v} onClick={() => onTab(v)} className={clsx('-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-bold transition', tab === v ? 'border-ink text-ink' : 'border-transparent text-slate-500 hover:text-ink')}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Genel sekmesi: eksik bilgiler, kısa özet ve cihaz bilgisi */
function BoardGeneral({ board, gaps, summary, onTab, onConflicts, name, onName, placeholder }: { board: Board; gaps: ReturnType<typeof boardGaps>; summary: [string, string][]; onTab: (t: FormTab) => void; onConflicts: () => void; name: string; onName: (v: string) => void; placeholder: string }) {
  const h = board.health ?? {};
  const device: [string, string][] = [
    ...(h.os ? [['Sistem', String(h.os as string)] as [string, string]] : []),
    ...(board.agentVersion ? [['Program', board.latestVersion && board.latestVersion !== board.agentVersion ? `${board.agentVersion} (son sürüm ${board.latestVersion})` : board.agentVersion] as [string, string]] : []),
    ...(h.diskFreeGb != null ? [['Boş disk', `${String(h.diskFreeGb as number)} GB`] as [string, string]] : []),
    ...(h.clockOffsetSec != null ? [['Saat farkı', `${String(h.clockOffsetSec as number).replace('.', ',')} sn`] as [string, string]] : []),
    ...(h.uiAlive === false ? [['Kilit ekranı', 'yanıt vermiyor'] as [string, string]] : []),
  ];
  const kv = (rows: [string, string][]) => (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-slate-500">{k}</dt>
          <dd className="font-semibold">{v}</dd>
        </div>
      ))}
    </dl>
  );
  return (
    <div className="space-y-4">
      {gaps.length > 0 && (
        <div className="rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:ring-amber-500/30">
          <div className="mb-1.5 flex items-center gap-1.5 text-sm font-extrabold text-amber-900 dark:text-amber-200">
            <AlertTriangle className="size-4" />
            {`Eksik bilgiler · ${gaps.length}`}
          </div>
          <ul className="space-y-1">
            {gaps.map((g) => (
              <li key={g.text} className="flex items-start gap-2 text-sm text-amber-900 dark:text-amber-100">
                <span className="mt-2 size-1.5 shrink-0 rounded-full bg-amber-500" />
                <span className="min-w-0 flex-1">{g.text}</span>
                {(g.tab || g.conflicts) && (
                  <button type="button" onClick={() => (g.conflicts ? onConflicts() : onTab(g.tab!))} className="shrink-0 text-xs font-extrabold text-amber-800 underline underline-offset-2 hover:text-amber-950 dark:text-amber-200">
                    {g.conflicts ? 'Seç' : 'Düzelt'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Field label="Tahtanın adı">{(id) => <Input id={id} value={name} onChange={(e) => onName(e.target.value)} placeholder={placeholder} maxLength={60} />}</Field>
      {kv(summary)}
      {device.length > 0 && (
        <div className="rounded-xl p-3 ring-1 ring-slate-200 dark:ring-white/10">
          <div className="mb-1.5 text-sm font-semibold text-slate-700">Cihaz</div>
          {kv(device)}
        </div>
      )}
    </div>
  );
}

/** Okul türüne göre ortak derslik adı (mesleki okulda "Atölye / laboratuvar") */
function useRoomLabels() {
  const info = useSchool();
  return sharedRoomLabels(info.data?.name ?? '', info.data?.settings?.schoolType);
}

/**
 * Atölyenin alanı (ör. "Atölye binası"): daha önce girilen alanlar seçilir, yoksa "Yeni alan" yazılır. Kat planında bu
 * adla alan olur, Tahtalar listesinde tahta bu başlığın altında durur.
 */
function ZoneField({ value, zones, onChange }: { value: string; zones: string[]; onChange: (v: string) => void }) {
  const list = zones;
  const known = list.some((z) => zoneKey(z) === zoneKey(value));
  const [typing, setTyping] = useState(Boolean(value.trim()) && !known);
  return (
    <div>
      <div className="mb-1.5 text-sm font-semibold text-slate-700">Hangi alanda?</div>
      <p className="mb-1.5 text-xs text-slate-500">Kat planında bu adla alan açılır; tahta listede bu başlığın altında durur.</p>
      <div className="flex flex-wrap gap-1.5">
        {list.map((z) => (
          <button
            key={z}
            type="button"
            className={chip(!typing && zoneKey(z) === zoneKey(value))}
            onClick={() => {
              setTyping(false);
              onChange(zoneKey(z) === zoneKey(value) && !typing ? '' : z);
            }}
          >
            {z}
          </button>
        ))}
        <button
          type="button"
          className={clsx(chip(typing), !typing && 'border-dashed')}
          onClick={() => {
            setTyping(true);
            onChange('');
          }}
        >
          + Yeni alan
        </button>
      </div>
      {typing && <Input className="mt-2" aria-label="Yeni alanın adı" value={value} onChange={(e) => onChange(e.target.value)} placeholder="ör. Atölye binası" maxLength={40} autoFocus />}
    </div>
  );
}

type RoomConflict = { weekday: number; periods: number[]; chosen: string | null; options: { classGroupId: string; className: string; subject: string; teachers: string[] }[] };

/** Atölye çakışmaları (tasarım B): aynı saatte birden çok sınıfın atölye dersi varsa hangisinin burada olduğu bir kez seçilir */
function RoomConflictsModal({ board, onClose }: { board: Board | null; onClose: () => void }) {
  const path = useSchoolPath('boards');
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: [schoolId, 'boards', 'room-conflicts', board?.id], queryFn: () => api<{ conflicts: RoomConflict[] }>(`${path}/${board!.id}/room-conflicts`), enabled: Boolean(board) });
  const [busy, setBusy] = useState<string | null>(null);
  const list = q.data?.conflicts ?? [];
  const open = list.filter((c) => !c.chosen).length;
  const pick = async (c: RoomConflict, classGroupId: string) => {
    const key = `${c.weekday}-${c.periods[0]}`;
    setBusy(key);
    try {
      await api(`${path}/${board!.id}/room-slots`, { method: 'PUT', body: { weekday: c.weekday, periods: c.periods, classGroupId: c.chosen === classGroupId ? null : classGroupId } });
      await Promise.all([qc.invalidateQueries({ queryKey: [schoolId, 'boards', 'room-conflicts', board!.id] }), qc.invalidateQueries({ queryKey: [schoolId, 'boards'] })]);
    } catch (e) {
      toast.error(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Modal
      open={Boolean(board)}
      onClose={onClose}
      title="Çakışan saatler"
      description={board ? `${board.name}: aynı saatte birden çok sınıfın atölye dersi var. Bu atölyedeki sınıfı seçin.` : undefined}
      footer={
        <>
          <span className="text-xs font-semibold text-slate-500">{list.length ? (open ? `${open} / ${list.length} seçilmedi` : 'Hepsi seçildi') : ''}</span>
          <div className="flex-1" />
          <Button onClick={onClose}>Tamam</Button>
        </>
      }
    >
      {q.isLoading ? (
        <Spinner />
      ) : !list.length ? (
        <p className="text-sm text-slate-500">Bu atölyede çakışan saat yok.</p>
      ) : (
        <div className="space-y-2">
          {list.map((c) => {
            const key = `${c.weekday}-${c.periods[0]}`;
            const when = c.periods.length > 1 ? `${c.periods[0]}–${c.periods.at(-1)}. ders` : `${c.periods[0]}. ders`;
            return (
              <div key={key} className={clsx('rounded-xl p-2.5 ring-1', c.chosen ? 'ring-emerald-200 dark:ring-emerald-500/30' : 'bg-amber-50 ring-amber-300 dark:bg-amber-500/10 dark:ring-amber-500/40')}>
                <div className="mb-1.5 flex items-center justify-between text-sm font-extrabold text-ink">
                  <span>
                    {WEEKDAY_NAMES[c.weekday]} · {when}
                  </span>
                  {c.chosen ? (
                    <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300">
                      <Check className="size-3.5" /> {c.options.find((o) => o.classGroupId === c.chosen)?.className}
                    </span>
                  ) : (
                    <span className="text-xs text-amber-700 dark:text-amber-300">Seçilmedi</span>
                  )}
                </div>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {c.options.map((o) => {
                    const on = c.chosen === o.classGroupId;
                    return (
                      <button
                        key={o.classGroupId}
                        type="button"
                        disabled={busy === key}
                        aria-pressed={on}
                        onClick={() => void pick(c, o.classGroupId)}
                        className={clsx(
                          'rounded-lg border px-2.5 py-2 text-left text-xs leading-snug transition disabled:opacity-60',
                          on ? 'border-brand-600 bg-brand-50 ring-1 ring-brand-600 dark:bg-brand-500/15' : 'border-slate-200 bg-surface hover:border-slate-400',
                        )}
                      >
                        <b className="block text-sm text-ink">{classLabel(o.className)}</b>
                        <span className="text-slate-600">{o.subject}</span>
                        {o.teachers.length > 0 && <span className="block text-slate-500">{o.teachers.map((t) => formalName(t)).join(', ')}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
          <p className="pt-1 text-xs text-slate-500">Seçilmeyen saatte tahta, açan öğretmenin dersini gösterir; kilitliyken iki sınıfı da yazar. Seçili sınıfa yeniden tıklamak seçimi kaldırır.</p>
        </div>
      )}
    </Modal>
  );
}

/**
 * Kurulumu eksik kalan bilgiler (tasarım 4A, Genel sekmesi): formdaki değerlere göre canlı hesaplanır. Her satır
 * düzeltileceği sekmeye götürür; çakışan saatler kendi penceresini açar.
 */
function boardGaps(v: FormValue, b: Board, options: BoardOptions | undefined, conflicts?: { open: number; total: number }): { text: string; tab?: Exclude<FormTab, 'general'>; conflicts?: true }[] {
  const out: { text: string; tab?: Exclude<FormTab, 'general'>; conflicts?: true }[] = [];
  if (v.kind === 'class') {
    if (!v.classGroupId) out.push({ text: 'Sınıf seçilmedi: tahtada ders ve öğretmen yazmaz.', tab: 'place' });
    if (!v.floor && options?.floors.length) out.push({ text: 'Kat seçilmedi: katın nöbetçisi bu tahtayı açamaz.', tab: 'place' });
  } else {
    if (!v.roomClassIds.length) out.push({ text: 'Atölyeyi kullanan sınıflar seçilmedi: tahtada ders yazmaz.', tab: 'place' });
    else if (!v.roomSubjects.length) out.push({ text: 'Atölyede yapılan dersler seçilmedi: sınıfların bütün dersleri sayılır.', tab: 'place' });
    if (!v.zone.trim()) out.push({ text: 'Alan seçilmedi: tahta listede ve kat planında alanın altında durmaz.', tab: 'place' });
    if (conflicts?.open) out.push({ text: `${conflicts.open} çakışan saat seçilmedi.`, conflicts: true });
  }
  if (!v.placeName.trim()) out.push({ text: 'Yer adı yazılmadı: kat planında sınıf adı görünür.', tab: 'place' });
  const gap = setupGap(b);
  if (gap) out.push({ text: gap });
  return out;
}

/** Tahta penceresinin sekmeleri (tasarım 4A); eklerken sekme yoktur, bütün alanlar tek sayfadadır */
type FormTab = 'general' | 'place' | 'rules' | 'log';

function BoardForm({ value, onChange, classes, options, conflicts, onConflicts, tab }: { value: FormValue; onChange: (v: FormValue) => void; classes: ClassGroup[]; options: BoardOptions | undefined; conflicts?: { open: number; total: number }; onConflicts?: () => void; tab?: 'place' | 'rules' }) {
  const room = useRoomLabels();
  const settings = useSchool().data?.settings;
  const schoolVolume = settings?.boardVolumeMax ?? 100;
  const toggle = (list: string[], x: string) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  const levels = useMemo(() => {
    const m = new Map<string, ClassGroup[]>();
    for (const c of classes) m.set(gradeLabel(c.name), [...(m.get(gradeLabel(c.name)) ?? []), c]);
    return [...m.entries()];
  }, [classes]);
  const [level, setLevel] = useState<string | null>(null);
  const firstSel = classes.find((c) => value.roomClassIds.includes(c.id));
  const activeLevel = level ?? (firstSel ? gradeLabel(firstSel.name) : (levels[0]?.[0] ?? null));
  // Atölye dersleri yalnızca seçilen sınıfların derslerinden
  const offered = [...new Set(value.roomClassIds.flatMap((c) => options?.classSubjects?.[c] ?? []))].sort((a, b) => a.localeCompare(b, 'tr'));
  const floors = [...(options?.floors ?? []), ...(value.floor && !options?.floors.includes(value.floor) ? [value.floor] : [])];
  const show = (t: 'place' | 'rules') => !tab || tab === t;
  const nameField = (
    <Field label="Tahtanın adı">{(id) => <Input id={id} value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} placeholder={value.kind === 'workshop' ? room.example : 'ör. 9-A tahtası'} maxLength={60} />}</Field>
  );
  // Kat yalnızca sınıf tahtasında: o katın nöbetçisi açar ve kilitler. Atölyede nöbetçi yoktur, yeri alanla bulunur
  const floorField =
    value.kind === 'class' ? (
      <Field label="Kat" help="Nöbet yerlerinden: o katın nöbetçisi açar ve kilitler.">
        {(id) => (
          <Select id={id} value={value.floor} onChange={(e) => onChange({ ...value, floor: e.target.value })}>
            <option value="">Kat seçilmedi</option>
            {floors.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </Select>
        )}
      </Field>
    ) : null;
  const placeField = (
    <Field label="Yer adı" help="Krokideki kodu (ör. A-Kat1-02). Kat planında büyük yazar; boşsa sınıf adı yazar.">
      {(id) => <Input id={id} value={value.placeName} onChange={(e) => onChange({ ...value, placeName: e.target.value })} placeholder="ör. A-Kat1-02" maxLength={30} />}
    </Field>
  );
  return (
    <div className="grid gap-4">
      {show('place') && (
      <div>
        <div className="mb-1.5 text-sm font-semibold text-slate-700">Tahta nerede?</div>
        <Segmented
          value={value.kind}
          onChange={(v) => onChange({ ...value, kind: v })}
          options={[
            { value: 'class', label: 'Sınıf' },
            { value: 'workshop', label: room.one },
          ]}
        />
      </div>
      )}
      {!show('place') ? null : value.kind === 'class' ? (
        <Field label="Sınıf">
          {(id) => (
            <Select
              id={id}
              value={value.classGroupId}
              onChange={(e) => {
                const c = classes.find((x) => x.id === e.target.value);
                onChange({ ...value, classGroupId: e.target.value, name: !value.name || value.name.endsWith(' tahtası') ? (c ? `${classLabel(c.name)} tahtası` : value.name) : value.name });
              }}
            >
              <option value="">Sınıf seçin</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {classLabel(c.name)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : (
        <>
          <div>
            <div className="mb-1.5 text-sm font-semibold text-slate-700">{room.usedBy}</div>
            {/* Düzey sekmeleri: "9. Sınıf"; ana program dışındakiler önekiyle (KURALLAR 3.6) */}
            <div className="mb-2 flex flex-wrap gap-1.5">
              {levels.map(([l, cs]) => {
                const n = cs.filter((c) => value.roomClassIds.includes(c.id)).length;
                return (
                  <button key={l} type="button" onClick={() => setLevel(l)} className={clsx('rounded-lg px-3 py-1.5 text-xs font-extrabold', l === activeLevel ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200')}>
                    {l}
                    {n ? ` · ${n}` : ''}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(levels.find(([l]) => l === activeLevel)?.[1] ?? []).map((c) => (
                <button key={c.id} type="button" className={chip(value.roomClassIds.includes(c.id))} onClick={() => onChange({ ...value, roomClassIds: toggle(value.roomClassIds, c.id) })}>
                  {classLabel(c.name)}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-1.5 text-sm font-semibold text-slate-700">{room.lessons}</div>
            <p className="mb-1.5 text-xs text-slate-500">{offered.length ? 'Seçilen sınıfların dersleri. O saatte bu derslerden biri varsa tahtada dersi ve öğretmeni yazar.' : 'Önce kullanan sınıfları seçin; o sınıfların dersleri burada listelenir.'}</p>
            <div className="flex max-h-48 flex-wrap gap-1.5 overflow-auto">
              {offered.map((x) => (
                <button key={x} type="button" className={chip(value.roomSubjects.includes(x))} onClick={() => onChange({ ...value, roomSubjects: toggle(value.roomSubjects, x) })}>
                  {x}
                </button>
              ))}
            </div>
          </div>
          {onConflicts && Boolean(conflicts?.total) && (
            <button
              type="button"
              onClick={onConflicts}
              className={clsx(
                'flex items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-bold ring-1',
                conflicts!.open ? 'bg-amber-50 text-amber-900 ring-amber-300 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/40' : 'bg-slate-50 text-slate-700 ring-slate-200',
              )}
            >
              {conflicts!.open ? <AlertTriangle className="size-4 shrink-0" /> : <Check className="size-4 shrink-0 text-emerald-600" />}
              <span className="flex-1">Çakışan saatler</span>
              <span className="text-xs font-extrabold">{conflicts!.open ? `${conflicts!.open} seçilmedi` : `${conflicts!.total} saat seçildi`}</span>
            </button>
          )}
          <ZoneField value={value.zone} zones={options?.zones ?? []} onChange={(zone) => onChange({ ...value, zone })} />
        </>
      )}
      {!tab ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {nameField}
          {floorField}
          {placeField}
        </div>
      ) : tab === 'place' ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {floorField}
          {placeField}
        </div>
      ) : null}
      {show('rules') && (
        <>
      <Toggle checked={value.breakExempt} onChange={(v) => onChange({ ...value, breakExempt: v })} label="Teneffüste açık kalabilir" description="Ör. kütüphane: ders günü boyunca açık kalır; ders dışında yine kilitlenir." />
      <Field label="Ses üst sınırı" help="Konferans salonu, müzik sınıfı gibi yerlerde okulun sınırından farklı olabilir.">
        {(id) => (
          <Select id={id} value={value.volumeMax === null ? '' : String(value.volumeMax)} onChange={(e) => onChange({ ...value, volumeMax: e.target.value ? Number(e.target.value) : null })}>
            <option value="">{`Okulun sınırı (${schoolVolume >= 100 ? 'sınır yok' : `%${schoolVolume}`})`}</option>
            {[50, 60, 70, 80, 90].map((n) => (
              <option key={n} value={n}>
                %{n}
              </option>
            ))}
            <option value="100">Sınır yok</option>
          </Select>
        )}
      </Field>
      {settings?.boardNoise && (
        <Toggle checked={!value.noiseOff} onChange={(v) => onChange({ ...value, noiseOff: !v })} label="Gürültü uyarısı" description="Atölye, kütüphane gibi yerlerde kapatılabilir." />
      )}
      {(settings?.boardPano?.on ?? true) && (
        <Toggle checked={!value.panoOff} onChange={(v) => onChange({ ...value, panoOff: !v })} label="Kilit ekranında pano bilgileri" description="Teneffüste duyurular, kayan yazı, nöbetçiler ve sınavlar. Kapalıyken bu tahtanın kilit ekranı eskisi gibidir." />
      )}
        </>
      )}
    </div>
  );
}

/** Bina dışındaki nöbet yerleri (tahta katı listesinde çıkmaz) */
function OutdoorCard({ options, onSaved }: { options: BoardOptions | undefined; onSaved: () => void }) {
  const path = useSchoolPath();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!options?.areas.length) return null;
  const set = async (next: string[]) => {
    setBusy(true);
    try {
      await api(path, { method: 'PATCH', body: { settings: { boardOutdoorAreas: next } } });
      onSaved();
    } catch (e) {
      toast.error(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(false);
    }
  };
  const out = options.outdoorAreas;
  return (
    <Card className="p-5">
      <h2 className="text-base font-bold">Bina dışındaki nöbet yerleri</h2>
      <p className="mt-0.5 text-xs text-slate-500">İşaretlenenler tahtanın kat listesinde çıkmaz. Liste nöbet çizelgesindeki yerlerden gelir.</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {options.areas.map((a) => (
          <button key={a} type="button" disabled={busy} className={chip(out.includes(a))} onClick={() => void set(out.includes(a) ? out.filter((x) => x !== a) : [...out, a])}>
            {a}
          </button>
        ))}
      </div>
    </Card>
  );
}

/** Toplu kurulum: okul kurulum anahtarı (7 gün); tahta kurulurken kendiliğinden bağlanır */
function EnrollCard() {
  const path = useSchoolPath('boards/enroll-keys');
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const keys = useQuery({ queryKey: [schoolId, 'boards', 'enroll-keys'], queryFn: () => api<{ id: string; expiresAt: string; used: number }[]>(path) });
  const [fresh, setFresh] = useState<string | null>(null);
  const create = async () => {
    try {
      const r = await api<{ key: string }>(path, { method: 'POST', body: {} });
      setFresh(r.key);
      await qc.invalidateQueries({ queryKey: [schoolId, 'boards', 'enroll-keys'] });
    } catch (e) {
      toast.error(errorText(e, 'Olmadı'));
    }
  };
  const revoke = async (id: string) => {
    await api(`${path}/${id}`, { method: 'DELETE' });
    await qc.invalidateQueries({ queryKey: [schoolId, 'boards', 'enroll-keys'] });
  };
  return (
    <Card className="p-5">
      <h2 className="text-base font-bold">Toplu kurulum</h2>
      <p className="mt-0.5 text-xs text-slate-500">Kurulum anahtarıyla kurulan tahta okula kendiliğinden bağlanır ve "Kurulum bekliyor" olarak görünür. Sonra tahtadaki karekodu telefonla okutup sınıfını ve katını seçersiniz. Anahtar 7 gün geçerlidir.</p>
      {fresh && (
        <div className="mt-3 rounded-xl bg-amber-50 p-3 text-xs text-amber-900 ring-1 ring-amber-200">
          <div className="font-bold">Anahtar yalnızca şimdi görünür: {fresh}</div>
          <div className="mt-2 flex items-start gap-2">
            <code className="min-w-0 flex-1 rounded-lg bg-surface p-2 text-2xs break-all text-ink">{INSTALL_KEY(fresh)}</code>
            <Button variant="secondary" size="sm" icon={<Copy className="size-4" />} aria-label="Komutu kopyala" onClick={() => void navigator.clipboard?.writeText(INSTALL_KEY(fresh)).then(() => toast.success('Kopyalandı'))} />
          </div>
        </div>
      )}
      <ul className="mt-3 space-y-1.5 text-xs">
        {(keys.data ?? []).map((k) => (
          <li key={k.id} className="flex items-center gap-2">
            <span className="flex-1 text-slate-600">
              {formatDateTime(k.expiresAt)}'e kadar · {k.used} tahta bağlandı
            </span>
            <Button variant="delete" size="sm" onClick={() => void revoke(k.id)}>
              İptal et
            </Button>
          </li>
        ))}
      </ul>
      <Button variant="secondary" size="sm" className="mt-3" icon={<KeyRound className="size-4" />} onClick={() => void create()}>
        Kurulum anahtarı oluştur
      </Button>
    </Card>
  );
}

const OPENERS: { value: SchoolSettings['boardOpeners']; title: string; text: string }[] = [
  { value: 'all', title: 'Bütün öğretmenler (karekodla)', text: 'Sınıftaki karekodu okutan her öğretmen açar. Uzaktan açma yalnızca dersin öğretmeni, nöbetçi ve idarede.' },
  { value: 'lesson', title: 'Yalnızca dersin öğretmeni', text: 'Ders programındaki ya da derse görevlendirilen öğretmen, katın nöbetçisi ve idare açar.' },
];

/** Ders saatinde kim açar (okul ayarı); teneffüs kuralını değiştirmez */
/** Dersler bittikten sonra: açılan tahta ne kadar açık kalır, kullanılmayan tahta kendini kapatır mı */
function AfterHoursCard() {
  const school = useSchool();
  const path = useSchoolPath();
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const minutes = school.data?.settings.boardAfterHoursMin ?? 30;
  const shutdown = school.data?.settings.boardAutoShutdown ?? true;
  const save = async (settings: Partial<SchoolSettings>) => {
    setBusy(true);
    try {
      const data = await api<School>(path, { method: 'PATCH', body: { settings } });
      qc.setQueryData([schoolId, 'school'], data);
      toast.success('Kaydedildi');
    } catch (e) {
      toast.error(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="p-5">
      <h2 className="text-base font-bold">Dersler bitince</h2>
      <p className="mt-0.5 text-xs text-slate-500">Etüt, kurs ya da toplantı için öğretmenler ve idare karekodla açar. Açılan tahta bu süre sonra kendiliğinden kilitlenir.</p>
      <Field label="Açık kalma süresi" className="mt-3">
        {(id) => (
          <Select id={id} value={String(minutes)} disabled={busy || !school.data} onChange={(e) => void save({ boardAfterHoursMin: Number(e.target.value) })}>
            {[15, 30, 45, 60, 90, 120].map((m) => (
              <option key={m} value={m}>
                {m} dakika
              </option>
            ))}
          </Select>
        )}
      </Field>
      <div className="mt-3">
        <Toggle
          checked={shutdown}
          disabled={busy || !school.data}
          onChange={(v) => void save({ boardAutoShutdown: v })}
          label="Kullanılmayan tahta kendini kapatsın"
          description={`Son dersten ${minutes} dakika sonra kilitli ve en az 5 dakikadır kullanılmayan tahta kapanır (unutulan tahta gece açık kalmaz). Kapanmadan önce 1 dakika geri sayım çıkar.`}
        />
      </div>
    </Card>
  );
}

function RulesCard() {
  const school = useSchool();
  const path = useSchoolPath();
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const value = school.data?.settings.boardOpeners ?? 'all';
  const choose = async (v: SchoolSettings['boardOpeners']) => {
    if (v === value || busy) return;
    setBusy(true);
    try {
      const data = await api<School>(path, { method: 'PATCH', body: { settings: { boardOpeners: v } } });
      qc.setQueryData([schoolId, 'school'], data);
      toast.success('Kaydedildi');
    } catch (e) {
      toast.error(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="p-5">
      <h2 className="text-base font-bold">Ders saatinde kim açar?</h2>
      <p className="mt-0.5 text-xs text-slate-500">Teneffüste, öğle arasında ve ilk dersten önce tahtayı bütün öğretmenler ve idare açar; tahta sıradaki ders bitince kilitlenir. Bu ayar yalnızca ders saatleri içindir.</p>
      <div className="mt-3 space-y-2" role="radiogroup" aria-label="Ders saatinde kim açar">
        {OPENERS.map((o) => {
          const on = value === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={busy || !school.data}
              onClick={() => void choose(o.value)}
              className={clsx('flex w-full gap-3 rounded-xl border p-3 text-left transition-colors', on ? 'border-brand-600 bg-brand-50' : 'border-slate-200 hover:border-slate-400')}
            >
              <span className={clsx('mt-0.5 size-4 shrink-0 rounded-full', on ? 'border-[5px] border-brand-600' : 'border-2 border-slate-400')} />
              <span>
                <span className="block text-sm font-bold">{o.title}</span>
                <span className="block text-xs text-slate-500">{o.text}</span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-slate-500">Kimin, hangi tahtayı, ne zaman açtığı kayıtlarda görünür.</p>
    </Card>
  );
}

/** Süzgeç ve gruplar: kat adı ya da atölye ve laboratuvarlar */
const WORKSHOP = '__atolye__';
/** Liste grubu: atölye alanı (ör. "__alan__Atölye binası") */
const ZONE = '__alan__';
const FILE_MAX_MB = 50;

/** Tahtaların üstünde anons: üstte bant ya da tam ekran; bütün okula ya da bir kata */
function NoticeModal({ open, onClose, floors }: { open: boolean; onClose: () => void; floors: string[] }) {
  const path = useSchoolPath('boards/notice');
  const toast = useToast();
  const [text, setText] = useState('');
  const [floor, setFloor] = useState('');
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      const r = await api<{ count: number; online: number }>(path, { method: 'POST', body: { text: text.trim(), full, floor: floor || null } });
      if (!r.count) toast.error('Gönderilecek tahta yok.');
      else toast.success(`${r.online} tahtada göründü${r.count > r.online ? `; ${r.count - r.online} tahta çevrimdışı` : ''}.`);
      setText('');
      onClose();
    } catch (e) {
      toast.error(errorText(e, 'Gönderilemedi'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Tahtalara anons"
      description={full ? 'Tam ekran: tahtayı 60 saniye kaplar.' : 'Üstte bant: dersi bölmez, 20 saniye sonra kalkar.'}
      footer={
        <>
          <div className="flex-1" />
          <Button variant="secondary" onClick={onClose}>
            Vazgeç
          </Button>
          <Button icon={<Megaphone className="size-4" />} loading={busy} disabled={!text.trim()} onClick={() => void send()}>
            Gönder
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Anons">{(id) => <Textarea id={id} value={text} maxLength={140} onChange={(e) => setText(e.target.value)} placeholder="ör. 6. ders 10 dakika erken bitecek." />}</Field>
        {floors.length > 0 && <Segmented value={floor} onChange={setFloor} options={[{ value: '', label: 'Bütün okul' }, ...floors.map((f) => ({ value: f, label: f }))]} />}
        <div>
          <Segmented value={full ? 'full' : 'band'} onChange={(v) => setFull(v === 'full')} options={[{ value: 'band', label: 'Üstte bant' }, { value: 'full', label: 'Tam ekran' }]} />
        </div>
      </div>
    </Modal>
  );
}

/** Birden çok tahtaya dosya: bütün okula ya da bir kata; kapalı tahtalar açılınca alır */
function FileModal({ open, onClose, floors }: { open: boolean; onClose: () => void; floors: string[] }) {
  const path = useSchoolPath('boards/files');
  const toast = useToast();
  const [files, setFiles] = useState<File[]>([]);
  const [floor, setFloor] = useState('');
  const [busy, setBusy] = useState(false);
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setFiles([]);
    setError(null);
    onClose();
  };
  const send = async () => {
    setBusy(true);
    setError(null);
    let sent = 0;
    let count = 0;
    for (const f of files) {
      const form = new FormData();
      form.append('file', f);
      try {
        const r = await api<{ count: number }>(`${path}${floor ? `?floor=${encodeURIComponent(floor)}` : ''}`, { method: 'POST', form, onProgress: (p) => setPercent(p.phase === 'upload' ? p.percent : 100) });
        sent++;
        count = r.count;
      } catch (e) {
        setError(`${f.name}: ${errorText(e, 'Gönderilemedi')}`);
        break;
      }
    }
    setBusy(false);
    setPercent(null);
    if (sent) toast.success(`${sent} dosya ${count} tahtaya gönderildi. Kapalı tahtalar açılınca alır.`);
    if (sent === files.length) close();
    else setFiles(files.slice(sent));
  };
  return (
    <Modal
      open={open}
      onClose={close}
      title="Dosya gönder"
      description={`PDF, sunu, resim, belge, ses ya da video; en çok ${FILE_MAX_MB} MB. Tahtada sağ altta görünür.`}
      footer={
        <>
          <div className="flex-1" />
          <Button variant="secondary" onClick={close}>
            Vazgeç
          </Button>
          <Button icon={<Paperclip className="size-4" />} loading={busy} disabled={!files.length} onClick={() => void send()}>
            {percent !== null ? `%${percent}` : 'Gönder'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Dosyalar">
          {(id) => (
            <Input
              id={id}
              type="file"
              multiple
              onChange={(e) => {
                const list = [...(e.target.files ?? [])];
                const big = list.filter((f) => f.size > FILE_MAX_MB * 1e6);
                setError(big.length ? `${big.map((f) => f.name).join(', ')}: en çok ${FILE_MAX_MB} MB` : null);
                setFiles(list.filter((f) => f.size <= FILE_MAX_MB * 1e6));
              }}
            />
          )}
        </Field>
        {floors.length > 0 && <Segmented value={floor} onChange={setFloor} options={[{ value: '', label: 'Bütün okul' }, ...floors.map((f) => ({ value: f, label: f }))]} />}
        {error && <Alert tone="red">{error}</Alert>}
      </div>
    </Modal>
  );
}

function Stat({ n, label, cls }: { n: number; label: string; cls: string }) {
  return (
    <div className={clsx('rounded-2xl px-4 py-3', cls)}>
      <div className="text-2xl font-extrabold tabular-nums">{n}</div>
      <div className="text-xs font-bold">{label}</div>
    </div>
  );
}

type Tab = 'boards' | 'faults' | 'jobs' | 'events' | 'report' | 'settings';

export function BoardsPage() {
  const { school, schoolId, me, can } = useAuth();
  const room = useRoomLabels();
  const schoolInfo = useSchool();
  const path = useSchoolPath('boards');
  const qc = useQueryClient();
  const toast = useToast();
  const isAdmin = school?.role === 'owner' || school?.role === 'admin';
  // Tahta yönetimi: idare, "Ekranlar" yetkisi ve tahta sorumluları (Kişiler ve Yetkiler › Görev dağılımı › Sorumlular)
  const manager = isAdmin || can('screens.manage') || Boolean(school?.boardManager);
  // Güncelleme süren tahta varken ilerleme 3 saniyede bir yenilenir
  const boards = useQuery({ queryKey: [schoolId, 'boards'], queryFn: () => api<Board[]>(path), refetchInterval: (q) => (q.state.data?.some((b) => updateProgress(b)) ? 3000 : 20_000) });
  const events = useQuery({ queryKey: [schoolId, 'boards', 'events'], queryFn: () => api<BoardEvent[]>(`${path}/events`), enabled: manager });
  const classes = useList<ClassGroup>('classes');
  const [floor, setFloor] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Board | null>(null);
  const [conflictsOf, setConflictsOf] = useState<Board | null>(null);
  const empty: FormValue & { code: string } = { code: '', name: '', placeName: '', kind: 'class', classGroupId: '', roomClassIds: [], roomSubjects: [], floor: '', zone: '', breakExempt: false, channel: 'stable', volumeMax: null, noiseOff: false, panoOff: false };
  const [form, setForm] = useState<FormValue & { code: string }>(empty);
  const options = useQuery({ queryKey: [schoolId, 'boards', 'options'], queryFn: () => api<BoardOptions>(`${path}/options`) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const all = useMemo(() => boards.data ?? [], [boards.data]);
  const floors = useMemo(() => [...new Set(all.map((b) => b.floor).filter((f): f is string => Boolean(f)))].sort((a, b) => a.localeCompare(b, 'tr')), [all]);
  const nameOf = new Map(all.map((b) => [b.id, b.name]));
  const refresh = () => qc.invalidateQueries({ queryKey: [schoolId, 'boards'] });
  const counts = {
    // Sınavdaki tahta kilitlidir
    locked: all.filter((b) => b.paired && b.online && !b.unlocked).length,
    open: all.filter((b) => !b.exam && b.unlocked).length,
    offline: all.filter((b) => b.paired && !b.online).length,
    trouble: all.filter((b) => b.condition === 'ui' || b.condition === 'unlocked' || b.needsSetup || b.removeRequested).length,
  };
  // Kat kat gruplar: sınıf tahtaları katına göre, atölye ve laboratuvarlar ayrı grupta
  const groups = useMemo(() => {
    const g: { key: string; title: string; rows: Board[] }[] = [];
    for (const f of floors) g.push({ key: f, title: f, rows: all.filter((b) => b.kind === 'class' && b.floor === f) });
    const noFloor = all.filter((b) => b.kind === 'class' && !b.floor);
    if (noFloor.length) g.push({ key: '', title: floors.length ? 'Katı seçilmemiş' : 'Sınıflar', rows: noFloor });
    // Atölye ve laboratuvarlar alanlarına göre (ör. "Atölye binası"); alanı girilmemiş olanlar tek grupta
    for (const z of zoneNames(all)) g.push({ key: `${ZONE}${z}`, title: z, rows: all.filter((b) => b.kind === 'workshop' && b.zone && zoneKey(b.zone) === zoneKey(z)) });
    const ws = all.filter((b) => b.kind === 'workshop' && !b.zone?.trim());
    if (ws.length) g.push({ key: WORKSHOP, title: room.many, rows: ws });
    return g.filter((x) => x.rows.length);
  }, [all, floors, room.many]);
  const shown = groups.filter((x) => !floor || x.key === floor);
  // Arızalar: idare, tahta yönetimi ve okulun seçtiği tahta sorumluları görür
  const canFaults = manager || Boolean(me && schoolInfo.data?.settings.boardFaultContacts?.includes(me.user.id));
  const openFaultCount = all.reduce((n, b) => n + (b.openFaults?.length ?? 0), 0);
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(window.location.search).get('sekme') === 'arizalar' ? 'faults' : 'boards'));
  const [view, setView] = useState<'boxes' | 'plan'>('boxes');
  // Kart (tasarım A): üstüne tıklamak ayarları açar; sık işlem kartta (Kilitle / Uzaktan aç), seyrek olanlar "⋯" menüsünde
  const box = (b: Board) => {
    const st = status(b);
    const canAct = b.paired && !b.needsSetup;
    return (
      <div key={b.id} className={clsx('flex w-full flex-col rounded-2xl text-left transition', st.cls)}>
        <button type="button" onClick={() => openEdit(b)} className="min-w-0 rounded-t-2xl p-4 pb-2 text-left hover:brightness-95">
          <div className="truncate text-base font-extrabold">{b.kind === 'workshop' ? b.name : b.className ? classLabel(b.className) : b.name}</div>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs font-bold">
            {/* Çevrimiçi ve kilitli: yeşil nokta (çevrimdışı kartta yok) */}
            {st.dot && <span className="size-2 shrink-0 rounded-full bg-emerald-500" aria-hidden />}
            {!b.online && b.paired && !b.needsSetup && <WifiOff className="size-3.5 shrink-0" aria-hidden />}
            <span className="truncate">{st.label}</span>
          </div>
          {openerLines(b).main && <div className="mt-1 truncate text-xs font-extrabold">{openerLines(b).main}</div>}
          <div className={clsx('truncate text-2xs opacity-70', openerLines(b).main ? 'mt-0.5' : 'mt-1')}>{[openerLines(b).sub, b.breakExempt ? 'teneffüste açık' : null].filter(Boolean).join(' · ')}</div>
          {versionPill(b) && (
            <div className="mt-1.5">
              <span className={clsx(GLASS, GLASS_TONE[versionPill(b)!.tone], versionPill(b)!.fill !== undefined && 'relative overflow-hidden')}>
                {versionPill(b)!.fill !== undefined && (
                  <span
                    aria-hidden
                    className={clsx('absolute inset-y-0 left-0 transition-[width] duration-700', versionPill(b)!.fill !== 'stripe' && 'bg-sky-500/30')}
                    style={versionPill(b)!.fill === 'stripe' ? { ...STRIPE, width: '100%' } : { width: `${versionPill(b)!.fill as number}%` }}
                  />
                )}
                <span className="relative">{versionPill(b)!.label}</span>
              </span>
              {osUpdatePill(b) && <span className={clsx(GLASS, GLASS_TONE.blue, 'ml-1')} title="Pardus güncellemeleri (Toplu işler sayfasından kurulur)">{osUpdatePill(b)}</span>}
            </div>
          )}
          {!versionPill(b) && osUpdatePill(b) && (
            <div className="mt-1.5">
              <span className={clsx(GLASS, GLASS_TONE.blue)} title="Pardus güncellemeleri (Toplu işler sayfasından kurulur)">{osUpdatePill(b)}</span>
            </div>
          )}
          {/* Çevrimiçi ve eski sürümdeki tahtada hapın altında sürüm ve bekleme nedeni */}
          {(!versionPill(b) || versionPill(b)!.tone === 'amber') && updateText(b) && <div className={clsx('truncate text-2xs opacity-70', versionPill(b) && 'mt-1')}>{updateText(b)}</div>}
          {setupGap(b) && (
            <div className="mt-1.5 inline-flex max-w-full rounded-full bg-amber-100 px-2 py-0.5 text-2xs font-extrabold text-amber-800" title={setupGap(b)!}>
              <span className="truncate">Kurulum eksik</span>
            </div>
          )}
          {Boolean(b.openFaults?.length) && (
            <div className="mt-1.5 inline-flex max-w-full rounded-full bg-red-100 px-2 py-0.5 text-2xs font-extrabold text-red-700">
              <span className="truncate">Arıza: {b.openFaults!.map((k) => BOARD_FAULT_LABELS[k] ?? k).join(', ')}</span>
            </div>
          )}
        </button>
        {Boolean(b.roomConflicts?.open) && (
          <div className="px-4 pb-1">
            <button
              type="button"
              onClick={() => setConflictsOf(b)}
              title="Aynı saatte iki sınıfın dersi var: hangisinin bu atölyede olduğunu seçin"
              className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-2xs font-extrabold text-amber-800 ring-1 ring-amber-300 hover:bg-amber-200 dark:bg-amber-500/20 dark:text-amber-200 dark:ring-amber-500/40"
            >
              <AlertTriangle className="size-3" /> {b.roomConflicts!.open} çakışma
            </button>
          </div>
        )}
        {canAct && (
          <div className="mt-auto flex items-center gap-1.5 px-4 pb-3">
            {b.unlocked ? (
              <button type="button" onClick={() => void act(b, 'lock')} className={cardBtn}>
                <Lock className="size-3.5" /> Kilitle
              </button>
            ) : (
              manager && (
                <button type="button" onClick={() => void act(b, 'unlock')} className={cardBtn}>
                  <LockOpen className="size-3.5" /> Uzaktan aç
                </button>
              )
            )}
            <BoardMenu
              board={b}
              isAdmin={manager}
              onSettings={() => openEdit(b)}
              onUpdate={() => void update(b)}
              onReset={() => void act(b, 'reset')}
              onRemoveCode={() => void getRemoveCode(b)}
              onUninstall={() => void uninstall(b)}
            />
          </div>
        )}
      </div>
    );
  };
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<BoardSettingsTab>('open');
  const [fileOpen, setFileOpen] = useState(false);
  const [formTab, setFormTab] = useState<FormTab>('general');
  const editConflicts = editing?.kind === 'workshop' ? (boards.data?.find((x) => x.id === editing.id) ?? editing).roomConflicts : undefined;
  const openEdit = (b: Board) => {
    setFormTab('general');
    setForm({ code: '', name: b.needsSetup ? '' : b.name, placeName: b.placeName ?? '', kind: b.kind, classGroupId: b.classGroupId ?? '', roomClassIds: b.roomClassIds, roomSubjects: b.roomSubjects, floor: b.floor ?? '', zone: b.zone ?? '', breakExempt: b.breakExempt, channel: b.channel, volumeMax: b.volumeMax ?? null, noiseOff: b.noiseOff ?? false, panoOff: b.panoOff ?? false });
    setError(null);
    setEditing(b);
  };
  const startAdd = () => {
    setForm(empty);
    setError(null);
    setAdding(true);
  };
  const lockAll = async () => {
    const zoneOf = floor.startsWith(ZONE) ? floor.slice(ZONE.length) : null;
    const target = floor === WORKSHOP ? room.inMany : zoneOf !== null ? `“${zoneOf}” alanındaki` : floor ? `${floor}'taki` : 'Okuldaki';
    const n = floor ? (groups.find((x) => x.key === floor)?.rows.length ?? 0) : all.length;
    if (!(await confirm({ title: `${target} bütün tahtalar kilitlensin mi?`, message: `${n} tahta hemen kilitlenir; açık derslerde öğretmen karekodu yeniden okutarak açar.`, tone: 'danger', confirmLabel: 'Kilitle', icon: Lock, hold: true, holdLabel: 'Kilitlemek için basılı tutun' }))) return;
    try {
      const r = await api<{ count: number }>(`${path}/lock-all`, { method: 'POST', body: floor === WORKSHOP ? { kind: 'workshop', zone: '' } : zoneOf !== null ? { kind: 'workshop', zone: zoneOf } : { floor: floor || null } });
      toast.success(`${r.count} tahta kilitlendi`);
      await refresh();
    } catch (e) {
      toast.error(errorText(e, 'Kilitlenemedi'));
    }
  };

  const payload = () => ({ name: form.name.trim(), placeName: form.placeName.trim() || null, kind: form.kind, classGroupId: form.kind === 'class' ? form.classGroupId || null : null, roomClassIds: form.roomClassIds, roomSubjects: form.roomSubjects, floor: form.kind === 'class' ? form.floor.trim() || null : null, zone: form.kind === 'workshop' ? form.zone.trim() || null : null, breakExempt: form.breakExempt, volumeMax: form.volumeMax, noiseOff: form.noiseOff, panoOff: form.panoOff });

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (editing) await api(`${path}/${editing.id}`, { method: 'PUT', body: payload() });
      else await api(`${path}/pair`, { method: 'POST', body: { ...payload(), code: form.code.trim().toUpperCase() } });
      toast.success(editing ? 'Tahta kaydedildi' : `"${form.name}" bağlandı; tahta birkaç saniye içinde kilit ekranına geçer`);
      await refresh();
      setAdding(false);
      setEditing(null);
    } catch (e) {
      setError(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(false);
    }
  };

  const act = async (b: Board, op: 'unlock' | 'lock' | 'reset') => {
    if (op === 'reset' && !(await confirm({ title: `"${b.name}" anahtarı yenilensin mi?`, message: 'Tahta bağlantısı kopar; tahtada yeni eşleştirme kodu çıkar ve yeniden eklenmesi gerekir.', tone: 'warning', confirmLabel: 'Anahtarı yenile', icon: KeyRound }))) return;
    try {
      const r = await api<{ ok: boolean; reason?: string }>(`${path}/${b.id}/${op}`, { method: 'POST', body: {} });
      if (op === 'unlock' && !r.ok) toast.error(r.reason ?? 'Açılmadı');
      else toast.success(op === 'unlock' ? 'Tahta açıldı' : op === 'lock' ? 'Tahta kilitlendi' : 'Anahtar yenilendi');
      await refresh();
      setEditing(null);
    } catch (e) {
      toast.error(errorText(e, 'Olmadı'));
    }
  };

  const [removeCode, setRemoveCode] = useState<string | null>(null);
  const uninstall = async (b: Board) => {
    if (
      !(await confirm({
        title: `"${b.name}": program tahtadan kaldırılsın mı?`,
        message: 'Kilit kalkar, tahta eski hâline döner ve listeden silinir. Tahta kapalıysa açılınca kaldırır.',
        tone: 'danger',
        hold: true,
        holdLabel: 'Kaldırmak için basılı tutun',
        typed: { value: b.name, label: 'Onaylamak için tahtanın adını yazın' },
      }))
    )
      return;
    try {
      const r = await api<{ online: boolean }>(`${path}/${b.id}/remove`, { method: 'POST', body: {} });
      toast.success(r.online ? 'Program kaldırılıyor' : 'Tahta açılınca program kaldırılacak');
      await refresh();
      setEditing(null);
    } catch (e) {
      toast.error(errorText(e, 'Olmadı'));
    }
  };
  const getRemoveCode = async (b: Board) => {
    try {
      setRemoveCode((await api<{ code: string }>(`${path}/${b.id}/remove-code`, { method: 'POST', body: {} })).code);
    } catch (e) {
      toast.error(errorText(e, 'Olmadı'));
    }
  };

  const update = async (b: Board | null) => {
    try {
      const r = await api<{ count: number; online: number }>(`${path}/update`, { method: 'POST', body: { boardId: b?.id ?? null } });
      toast.success(r.online ? `${r.online} tahtaya güncelleme istendi; sonuç birkaç saniye içinde listede görünür` : 'Tahta çevrimdışı; açılınca kendisi güncellenir');
      // Tahtalar denetimi yapıp durumlarını bildirir: kutular kısa süre sonra yenilenir
      for (const ms of [4000, 12000, 30000]) setTimeout(() => void refresh(), ms);
    } catch (e) {
      toast.error(errorText(e, 'Olmadı'));
    }
  };

  const remove = async (b: Board) => {
    try {
      await api(`${path}/${b.id}`, { method: 'DELETE' });
      await refresh();
      setEditing(null);
    } catch (e) {
      toast.error(errorText(e, 'Silinemedi'));
    }
  };

  return (
    <div>
      <PageHeader title="Akıllı tahtalar" description="Tahtalar teneffüste ve ders dışında kilitli kalır. Ders saatinde öğretmen, katın nöbetçisi ve idare telefonla karekodu okutarak açar." />

      {(manager || canFaults) && (
        <div className="mb-5 inline-flex flex-wrap gap-1 rounded-full bg-slate-200/70 p-1" role="tablist" aria-label="Bölüm">
          {(
            [
              ['boards', 'Tahtalar', true],
              ['faults', 'Arızalar', canFaults],
              ['jobs', 'Toplu işler', manager],
              ['events', 'Geçmiş', manager],
              ['report', 'Kullanım', manager],
              ['settings', 'Ayarlar', manager],
            ] as const
          )
            .filter(([, , show]) => show)
            .map(([v, l]) => (
              <button key={v} type="button" role="tab" aria-selected={tab === v} onClick={() => setTab(v)} className={clsx('inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-bold transition', tab === v ? 'bg-surface text-ink shadow-sm' : 'text-slate-600 hover:text-ink')}>
                {l}
                {v === 'faults' && openFaultCount > 0 && <span className="rounded-full bg-red-600 px-1.5 text-2xs font-extrabold leading-5 text-white">{openFaultCount}</span>}
              </button>
            ))}
        </div>
      )}

      {tab === 'faults' && canFaults && <FaultList onChanged={() => void refresh()} />}
      {tab === 'jobs' && manager && <BoardJobs floors={floors} boards={all} installer={Boolean(school?.boardInstaller)} />}

      {tab === 'boards' && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
          <div className="min-w-0 space-y-5">
            {boards.isLoading ? (
              <Spinner />
            ) : !all.length ? (
              <Card className="p-8">
                <EmptyState icon={<Presentation className="size-6" />} title="Henüz tahta yok" description="Tahtaya programı kurun; kilit ekranındaki karekodu telefonla okutun ya da Tahta ekle ile kodu girin." />
              </Card>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Stat n={counts.locked} label="kilitli" cls="bg-slate-100 text-slate-800" />
                  <Stat n={counts.open} label="açık" cls="bg-emerald-50 text-emerald-900 ring-1 ring-emerald-200" />
                  <Stat n={counts.offline} label="çevrimdışı" cls="bg-slate-50 text-slate-500 ring-1 ring-slate-200 dark:ring-white/10" />
                  <Stat n={counts.trouble} label="sorunlu" cls={counts.trouble ? 'bg-red-50 text-red-800 ring-1 ring-red-200' : 'bg-orange-50 text-orange-900 ring-1 ring-orange-200'} />
                </div>
                {view === 'boxes' && groups.filter((g) => g.key).length > 1 && (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={chip(!floor)} onClick={() => setFloor('')}>
                      Bütün okul
                    </button>
                    {groups
                      .filter((g) => g.key)
                      .map((g) => (
                      <button key={g.key} type="button" className={chip(floor === g.key)} onClick={() => setFloor(g.key)}>
                        {g.key === WORKSHOP ? room.short : g.title}
                      </button>
                      ))}
                  </div>
                )}
                <Segmented
                  value={view}
                  onChange={(v) => {
                    setView(v);
                    setFloor('');
                  }}
                  options={[
                    { value: 'boxes', label: 'Liste' },
                    { value: 'plan', label: 'Kat planı' },
                  ]}
                />
                {view === 'plan' ? (
                  <PlanView boards={all} workshopLabel={room.many} manager={manager} detail={box} />
                ) : shown.map((g) => (
                  <Card key={g.key || 'none'} className="p-5">
                    <h2 className="mb-3 text-xs font-extrabold tracking-wide text-slate-500">
                      {g.title.toLocaleUpperCase('tr-TR')} · {g.rows.length} TAHTA
                    </h2>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                      {g.rows.map(box)}
                    </div>
                  </Card>
                ))}
              </>
            )}
          </div>

          <Card className="h-fit p-4 lg:sticky lg:top-4">
            <h2 className="mb-3 text-xs font-extrabold tracking-wide text-slate-500">HIZLI İŞLEMLER</h2>
            <div className="grid gap-2">
              {isAdmin && all.length > 0 && (
                <>
                  <Button variant="secondary" className="justify-start" icon={<Megaphone className="size-4" />} onClick={() => setNoticeOpen(true)}>
                    Anons
                  </Button>
                  <Button variant="secondary" className="justify-start" icon={<Paperclip className="size-4" />} onClick={() => setFileOpen(true)}>
                    Dosya gönder
                  </Button>
                </>
              )}
              {all.length > 0 && (
                <Button variant="delete" className="justify-start" icon={<Lock className="size-4" />} onClick={() => void lockAll()}>
                  {floor ? 'Bunları kilitle' : 'Hepsini kilitle'}
                </Button>
              )}
              {manager && all.length > 0 && (
                <Button variant="secondary" className="justify-start" icon={<RefreshCw className="size-4" />} onClick={() => void update(null)}>
                  Hepsini güncelle
                </Button>
              )}
              <Button className="justify-start" icon={<Plus className="size-4" />} onClick={startAdd}>
                Tahta ekle
              </Button>
            </div>
          </Card>
        </div>
      )}

      {tab === 'report' && manager && <UsageReport />}

      {tab === 'events' && manager && (
        <Card className="p-5">
          <h2 className="text-base font-bold">Son kayıtlar</h2>
          <p className="mt-0.5 text-xs text-slate-500">Tahtayı kim, ne zaman açtı ya da kilitledi. Yalnızca idare görür; 30 gün sonra silinir.</p>
          <ul className="mt-3 divide-y divide-slate-100 text-sm dark:divide-white/10">
            {(events.data ?? []).slice(0, 200).map((e) => (
              <li key={e.id} className="flex gap-3 py-2">
                <span className="w-28 shrink-0 text-xs text-slate-500">{formatDateTime(e.at)}</span>
                <span className="min-w-0 flex-1">
                  <b>{nameOf.get(e.boardId) ?? 'Tahta'}</b> · {ACTION[e.action] ?? e.action}
                  {e.userName ? ` · ${e.userName}` : ''}
                  {e.via ? ` (${VIA[e.via] ?? e.via})` : ''}
                  {e.note ? <span className="text-slate-500"> · {e.note}</span> : null}
                </span>
              </li>
            ))}
            {!events.data?.length && <li className="py-2 text-slate-500">Henüz kayıt yok.</li>}
          </ul>
        </Card>
      )}

      {tab === 'settings' && manager && (
        // Düzen (A): solda başlıklar, sağda seçili bölüm (Genel Ayarlar sayfasıyla aynı); telefonda açılır seçim
        <div className="grid gap-5 lg:grid-cols-[220px_minmax(0,1fr)]">
          <nav aria-label="Tahta ayar bölümleri" className="grid content-start gap-1 lg:sticky lg:top-20">
            <div className="lg:hidden">
              <Select value={settingsTab} onChange={(e) => setSettingsTab(e.target.value as BoardSettingsTab)} aria-label="Ayar bölümü">
                {BOARD_SETTINGS_TABS.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
              </Select>
            </div>
            {BOARD_SETTINGS_TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setSettingsTab(t.key)}
                aria-current={settingsTab === t.key ? 'page' : undefined}
                className={clsx(
                  'hidden rounded-xl px-3 py-2 text-left transition-colors lg:block',
                  settingsTab === t.key ? 'bg-ink text-surface' : 'text-slate-600 hover:bg-slate-100 dark:hover:bg-white/5',
                )}
              >
                <span className="block text-sm font-bold">{t.label}</span>
                <span className={clsx('block text-xs', settingsTab === t.key ? 'text-surface/70' : 'text-slate-400')}>{t.hint}</span>
              </button>
            ))}
          </nav>
          <div className="grid min-w-0 content-start gap-5">
            {settingsTab === 'open' && (
              <>
                <RulesCard />
                <BioUnlockCard />
                <AfterHoursCard />
              </>
            )}
            {settingsTab === 'look' && (
              <>
                <LockLookCard />
                <LockPanoCard />
              </>
            )}
            {settingsTab === 'update' && <ChannelCard />}
            {settingsTab === 'sound' && (
              <>
                <VolumeCard />
                <NoiseCard />
              </>
            )}
            {settingsTab === 'security' && (
              <>
                <UsbCard />
                <PanelKeysCard />
                <CleanSessionsCard />
              </>
            )}
            {settingsTab === 'faults' && (
              <>
                <FaultContactsCard />
                <OutdoorCard options={options.data} onSaved={() => void options.refetch()} />
              </>
            )}
            {settingsTab === 'setup' && (
              <>
                <EnrollCard />
                <GrubCard />
                <Card className="p-5">
                  <h2 className="text-base font-bold">Tahtaya kurulum</h2>
                  <p className="mt-0.5 text-xs text-slate-500">Paketi USB bellekle (çift dokunup Kur) ya da uçbirimde şu satırla kurun. Kilit ekranı hemen açılır; ekrandaki karekodu telefonda ortadaki Okut düğmesiyle okutup sınıfı ve katı seçin. Sonra BIOS şifresini ve tahtanın kaynak kilidini kurun.</p>
                  <div className="mt-3 flex items-start gap-2">
                    <code className="min-w-0 flex-1 rounded-xl bg-slate-100 p-3 text-2xs break-all dark:bg-white/5">{INSTALL}</code>
                    <Button variant="secondary" size="sm" icon={<Copy className="size-4" />} aria-label="Kurulum komutunu kopyala" onClick={() => void navigator.clipboard?.writeText(INSTALL).then(() => toast.success('Kopyalandı'))} />
                  </div>
                  <p className="mt-4 border-t border-slate-100 pt-4 text-xs text-slate-500 dark:border-white/10">Tahtalar yeni sürümü kilitliyken kendileri alır; ders saatinde de alır. Kurulum yarım dakika sürer. Açık tahta, sınav ve acil durum beklenir; dersin ilk ve teneffüsün son 5 dakikasında da kurulmaz. Kapalı tahta açılınca alır.</p>
                </Card>
              </>
            )}
          </div>
        </div>
      )}

      <NoticeModal open={noticeOpen} onClose={() => setNoticeOpen(false)} floors={floors} />
      <FileModal open={fileOpen} onClose={() => setFileOpen(false)} floors={floors} />
      <Modal open={Boolean(removeCode)} onClose={() => setRemoveCode(null)} title="Kaldırma kodu" footer={<Button onClick={() => setRemoveCode(null)}>Tamam</Button>}>
        <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-900 ring-1 ring-rose-200 dark:bg-rose-500/10 dark:text-rose-200 dark:ring-rose-500/30">
          <b className="mr-2 font-mono text-lg tracking-[0.3em]">{removeCode}</b>Tahtada "İnternet yoksa: kod gir"e dokunup yazın; program kendini kaldırır. Kod 30 saniye geçerlidir.
        </p>
      </Modal>

      <RoomConflictsModal board={conflictsOf} onClose={() => setConflictsOf(null)} />

      <Modal
        open={adding || Boolean(editing)}
        onClose={() => {
          setAdding(false);
          setEditing(null);
          setRemoveCode(null);
        }}
        title={editing ? editing.name : 'Tahta ekle'}
        description={editing ? undefined : 'Tahtada çıkan 6 haneli eşleştirme kodunu girin.'}
        size={editing ? 'lg' : 'md'}
        footer={
          <>
            {editing && <DeleteButton what={`"${editing.name}" tahtası`} message="Tahtanın bağlantısı kesilir; yeniden eklenene kadar tahta kilitli kalır." onConfirm={() => void remove(editing)} />}
            <div className="flex-1" />
            <Button
              variant="secondary"
              onClick={() => {
                setAdding(false);
                setEditing(null);
              }}
            >
              Vazgeç
            </Button>
            <Button loading={busy} disabled={!form.name.trim() || (!editing && form.code.trim().length !== 6)} onClick={() => void save()}>
              {editing ? 'Kaydet' : 'Eşleştir'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {!editing && (
            <Field label="Eşleştirme kodu">
              {(id) => <Input id={id} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().slice(0, 6) })} placeholder="ör. 4J2SCM" className="font-mono tracking-[0.3em]" />}
            </Field>
          )}
          {editing && <BoardEditHead board={editing} tab={formTab} onTab={setFormTab} log={manager} />}
          {editing && formTab === 'general' && (
            <BoardGeneral
              board={editing}
              gaps={boardGaps(form, editing, options.data, editConflicts)}
              onTab={setFormTab}
              onConflicts={() => setConflictsOf(editing)}
              name={form.name}
              onName={(name) => setForm({ ...form, name })}
              placeholder={form.kind === 'workshop' ? room.example : 'ör. 9-A tahtası'}
              summary={[
                [form.kind === 'workshop' ? room.one : 'Sınıf', form.kind === 'workshop' ? `${form.roomClassIds.length} sınıf · ${form.roomSubjects.length || 'bütün'} ders` : (classLabel(classes.data?.find((c) => c.id === form.classGroupId)?.name ?? '') || '—')],
                ...(form.kind === 'workshop' ? [['Alan', form.zone.trim() || '—'] as [string, string]] : [['Kat', form.floor || '—'] as [string, string]]),
                ['Yer adı', form.placeName.trim() || '—'],
              ]}
            />
          )}
          {editing && formTab === 'log' && manager && <BoardRecent boardId={editing.id} />}
          {(!editing || formTab === 'place' || formTab === 'rules') && (
            <BoardForm value={form} onChange={(v) => setForm({ ...form, ...v })} classes={classes.data ?? []} options={options.data} conflicts={editConflicts} onConflicts={editing ? () => setConflictsOf(editing) : undefined} tab={editing ? (formTab as 'place' | 'rules') : undefined} />
          )}
          {error && <Alert tone="red">{error}</Alert>}
        </div>
      </Modal>
    </div>
  );
}

const cardBtn =
  'inline-flex h-8 items-center gap-1.5 rounded-full bg-white/85 px-3 text-xs font-extrabold text-slate-800 ring-1 ring-black/10 transition hover:bg-white dark:bg-white/10 dark:ring-white/15 dark:hover:bg-white/15';

/** Tahta kartındaki "⋯" menüsü: seyrek ve riskli işlemler (riskliler kırmızı, en altta) */
function BoardMenu({
  board,
  isAdmin,
  onSettings,
  onUpdate,
  onReset,
  onRemoveCode,
  onUninstall,
}: {
  board: Board;
  isAdmin: boolean;
  onSettings: () => void;
  onUpdate: () => void;
  onReset: () => void;
  onRemoveCode: () => void;
  onUninstall: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const item = (label: string, icon: React.ReactNode, onClick: () => void, danger = false) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        setOpen(false);
        onClick();
      }}
      className={clsx(
        'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-semibold',
        danger ? 'text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-500/10' : 'text-ink hover:bg-slate-100 dark:hover:bg-white/10',
      )}
    >
      {icon}
      {label}
    </button>
  );
  return (
    <>
      <button ref={ref} type="button" aria-label={`${board.name}: diğer işlemler`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} className={clsx(cardBtn, 'px-2')}>
        <Dots className="size-4" />
      </button>
      <Popover anchor={ref.current} open={open} onClose={() => setOpen(false)} width={250}>
        <div role="menu" className="grid gap-0.5">
          {item('Şimdi güncelle', <RefreshCw className="size-4" />, onUpdate)}
          {item('Anahtarı yenile', <KeyRound className="size-4" />, onReset)}
          {item('Ayarlar', <Settings className="size-4" />, onSettings)}
          {isAdmin && item('İnternet yoksa: kaldırma kodu', <KeyRound className="size-4" />, onRemoveCode)}
          {isAdmin && <div className="my-1 border-t border-slate-100 dark:border-white/10" />}
          {isAdmin && item('Programı tahtadan kaldır', <Trash2 className="size-4" />, onUninstall, true)}
        </div>
      </Popover>
    </>
  );
}

type BoardSettingsTab = 'open' | 'look' | 'sound' | 'security' | 'faults' | 'setup' | 'update';
const BOARD_SETTINGS_TABS: { key: BoardSettingsTab; label: string; hint: string }[] = [
  { key: 'open', label: 'Açma ve kilit', hint: 'Kim açar, parmak izi, ders sonrası' },
  { key: 'look', label: 'Kilit ekranı', hint: 'Arka plan, pano bilgileri' },
  { key: 'sound', label: 'Ses ve gürültü', hint: 'Ses sınırı, gürültü uyarısı' },
  { key: 'security', label: 'Güvenlik', hint: 'USB bellek, tuşlar, hesaplar' },
  { key: 'faults', label: 'Arıza ve nöbet', hint: 'Arıza sorumluları, nöbet yerleri' },
  { key: 'setup', label: 'Kurulum', hint: 'Toplu kurulum, açılış menüsü şifresi, kurulum komutu' },
  { key: 'update', label: 'Güncelleme', hint: 'Kanal: kararlı ya da deneme' },
];
