import { SUPPORT_AREAS, SUPPORT_KINDS, SUPPORT_STATUSES, type SupportArea, type SupportKind, type SupportStatus, type SupportTicket, errorText } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, Bug, Bulb, Check, HelpCircle, Lifebuoy2, Lock, MoodSad, Paperclip, Search, Send, X } from '../components/icons.tsx';
import { FilterChips, InboxRow, KindIcon, SearchBox, SidePanel } from '../components/platformUi.tsx';
import { timeAgo } from '../lib/format.ts';
import { shrinkImage } from '../components/ImageUpload.tsx';
import { useToast } from '../components/Toast.tsx';
import { Alert, Badge, Button, EmptyState, Field, Input, Modal, PageHeader, Spinner, Textarea, UploadBar } from '../components/ui.tsx';
import { api, uploadImage, type UploadProgress } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useSchoolPath } from '../lib/data.ts';
import { Thread } from './Issues.tsx';

/*
 * Destek talepleri. Okul tarafı: okuldaki herkes platform yöneticisine hata, öneri, şikâyet ya da soru yazar ("Platforma
 * Yaz"); yöneticiler okulun bütün taleplerini, öğretmen yalnızca kendi taleplerini görür. Platform tarafı: bütün
 * okulların talepleri ("Destek talepleri").
 */

const KIND_ICON: Record<SupportKind, typeof Bug> = { problem: Bug, suggestion: Bulb, complaint: MoodSad, question: HelpCircle };
const KIND_TONE: Record<SupportKind, 'red' | 'amber' | 'blue' | 'slate'> = { problem: 'red', suggestion: 'amber', complaint: 'slate', question: 'blue' };
const STATUS_TONE: Record<SupportStatus, 'red' | 'amber' | 'green'> = { new: 'red', answered: 'amber', resolved: 'green' };

const KIND_CARDS: { kind: SupportKind; title: string; text: string }[] = [
  { kind: 'problem', title: 'Hata bildir', text: 'Çalışmayan ya da yanlış görünen bir şey' },
  { kind: 'suggestion', title: 'Öneri', text: 'Eklenmesini istediğiniz bir özellik' },
  { kind: 'complaint', title: 'Şikâyet', text: 'Memnun kalmadığınız bir konu' },
  { kind: 'question', title: 'Soru', text: 'Nasıl yapıldığını bilmediğiniz bir iş' },
];
const KIND_TILE: Record<SupportKind, string> = {
  problem: 'bg-tile-rose text-tile-rose-ink',
  suggestion: 'bg-tile-sun text-tile-sun-ink',
  complaint: 'bg-tile-peach text-tile-peach-ink',
  question: 'bg-tile-sky text-tile-sky-ink',
};
function KindTile({ kind, className = 'size-11' }: { kind: SupportKind; className?: string }) {
  const I = KIND_ICON[kind];
  return (
    <span className={clsx('grid shrink-0 place-items-center rounded-xl', KIND_TILE[kind], className)}>
      <I className="size-5" />
    </span>
  );
}

/** Sağdaki yazışma: başlık, iletiler ve yanıt kutusu */
function Conversation({ id, base, onBack }: { id: string; base: string; onBack: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const key = ['support', base, id];
  const q = useQuery({ queryKey: key, queryFn: () => api<SupportTicket>(`${base}/${id}`) });
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const t = q.data;
  const count = t?.messages?.length ?? 0;
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (end.current) end.current.scrollTop = end.current.scrollHeight;
  }, [count]);
  const send = async () => {
    if (!reply.trim() || busy) return;
    setBusy(true);
    try {
      qc.setQueryData(key, await api<SupportTicket>(`${base}/${id}/messages`, { method: 'POST', body: { body: reply } }));
      setReply('');
      void qc.invalidateQueries({ queryKey: ['support', base, 'list'] });
    } catch (err) {
      toast.error(errorText(err, 'Gönderilemedi'));
    } finally {
      setBusy(false);
    }
  };
  const back = (
    <button type="button" aria-label="Taleplere dön" onClick={onBack} className="-ml-2 grid size-11 shrink-0 place-items-center rounded-xl text-slate-500 hover:bg-slate-100 lg:hidden">
      <ArrowLeft className="size-5" />
    </button>
  );
  if (!t)
    return (
      <div className="p-5">
        {back}
        {q.isError ? <Alert tone="red">{errorText(q.error, 'Talep açılamadı')}</Alert> : <Spinner />}
      </div>
    );
  const messages = (t.messages ?? []).map((m) => ({ ...m, userName: m.fromPlatform ? 'Okul Yayın Destek' : m.userName }));
  return (
    <>
      <div className="flex items-center gap-3 border-b border-slate-200 px-5 py-4">
        {back}
        <KindTile kind={t.kind} />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg leading-snug font-bold break-words text-ink">{t.subject}</h2>
          <div className="text-xs-plus text-slate-500">
            {SUPPORT_KINDS[t.kind]} · {SUPPORT_AREAS[t.area]} · {t.userName}
          </div>
        </div>
        <Badge tone={STATUS_TONE[t.status]}>{SUPPORT_STATUSES[t.status]}</Badge>
      </div>
      <div ref={end} className="min-h-60 flex-1 space-y-3 overflow-y-auto p-5">
        <Thread messages={messages} />
        {messages
          .filter((m) => m.attachmentUrl)
          .map((m) => (
            <a key={m.id} href={m.attachmentUrl!} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 underline">
              <Paperclip className="size-3.5" /> Ek görüntü
            </a>
          ))}
      </div>
      <form
        className="flex gap-2 border-t border-slate-200 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <Input value={reply} maxLength={2000} placeholder="Yanıt yazın…" aria-label="Yanıt" onChange={(e) => setReply(e.target.value)} />
        <Button type="submit" icon={<Send className="size-4" />} loading={busy} disabled={!reply.trim()}>
          Gönder
        </Button>
      </form>
    </>
  );
}

/** Okul: Platforma Yaz. Solda talepler, sağda yazışma; seçili talep yokken türü seçilen dört kart */
export function SupportPage() {
  const { school, can } = useAuth();
  const base = useSchoolPath('support');
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState<SupportKind | null>(null);
  const [query, setQuery] = useState('');
  // Herkes yazar; müdür, müdür yardımcıları ve "Platforma yazar" yetkisi verilenler okulun bütün taleplerini görür
  const manager = school?.role === 'owner' || school?.role === 'admin' || can('support.contact');
  const list = useQuery({ queryKey: ['support', base, 'list'], queryFn: () => api<SupportTicket[]>(base) });
  const all = list.data ?? [];
  const q = query.trim().toLocaleLowerCase('tr');
  const rows = q ? all.filter((r) => [r.subject, r.lastMessage, r.userName].some((x) => (x ?? '').toLocaleLowerCase('tr').includes(q))) : all;
  const openId = params.get('id');
  return (
    <div>
      <PageHeader
        title="Platforma Yaz"
        description={`Okul Yayın ekibine yazın; yanıt gelince telefonunuza ve bildirim kutunuza haber gelir.${manager ? '' : ' Talepleriniz yalnızca size ve Okul Yayın ekibine görünür.'}`}
        actions={
          <Button icon={<Send className="size-4" />} onClick={() => setCreating('problem')}>
            Yeni talep
          </Button>
        }
      />
      <div className="overflow-hidden rounded-3xl bg-surface ring-1 ring-slate-200 lg:grid lg:h-[max(520px,calc(100dvh-250px))] lg:grid-cols-[340px_minmax(0,1fr)]">
        {/* Telefonda önce liste, talep açılınca yazışma görünür */}
        <div className={clsx('flex min-h-0 flex-col border-slate-200 lg:border-r', openId && 'max-lg:hidden')}>
          <label className="relative m-4 mb-2 block">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-slate-400" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Taleplerde ara…" aria-label="Taleplerde ara" className="pl-10" />
          </label>
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-4 pb-4">
            {list.isLoading ? (
              <Spinner />
            ) : list.isError ? (
              <Alert tone="red">{errorText(list.error, 'Talepler alınamadı')}</Alert>
            ) : rows.length ? (
              rows.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  aria-current={openId === r.id || undefined}
                  onClick={() => setParams({ id: r.id })}
                  className={clsx('flex w-full items-center gap-3 rounded-2xl p-3 text-left transition', openId === r.id ? 'bg-slate-100' : 'hover:bg-slate-50')}
                >
                  <KindTile kind={r.kind} className="size-10" />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-sm leading-snug font-bold text-ink">{r.subject}</span>
                    <span className="block truncate text-xs text-slate-500">{r.lastMessage ?? r.userName}</span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-2xs text-slate-500">{timeAgo(r.updatedAt)}</span>
                    <Badge tone={STATUS_TONE[r.status]}>{SUPPORT_STATUSES[r.status]}</Badge>
                  </span>
                </button>
              ))
            ) : (
              <div className="flex flex-col items-center justify-center px-4 py-10 text-center lg:h-full">
                <div className="text-base font-bold text-ink">{q ? 'Bu aramaya uyan talep yok' : 'Henüz talep yok'}</div>
                <p className="text-sm text-slate-500">{q ? 'Başka bir sözcükle arayın.' : 'Gönderdikleriniz burada listelenir.'}</p>
              </div>
            )}
          </div>
        </div>
        <div className={clsx('flex min-h-0 min-w-0 flex-col', !openId && 'max-lg:border-t max-lg:border-slate-200')}>
          {openId ? (
            <Conversation key={openId} id={openId} base={base} onBack={() => setParams({})} />
          ) : (
            <div className="m-auto w-full max-w-2xl p-5 sm:p-10">
              <h2 className="text-xl font-extrabold tracking-tight text-ink">Size nasıl yardımcı olalım?</h2>
              <p className="mt-1 text-sm text-slate-500">Türünü seçin, form hazır açılsın.</p>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                {KIND_CARDS.map((k) => (
                  <button key={k.kind} type="button" onClick={() => setCreating(k.kind)} className="flex flex-col items-start rounded-2xl p-5 text-left ring-1 ring-slate-200 transition hover:bg-slate-50 hover:ring-slate-300">
                    <KindTile kind={k.kind} />
                    <span className="mt-4 text-base font-bold text-ink">{k.title}</span>
                    <span className="text-sm text-slate-500">{k.text}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      {creating && <NewTicket base={base} kind={creating} onClose={() => setCreating(null)} onCreated={(id) => setParams({ id })} />}
    </div>
  );
}

function NewTicket({ base, kind, onClose, onCreated }: { base: string; kind: SupportKind; onClose: () => void; onCreated: (id: string) => void }) {
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [v, setV] = useState({ kind, area: 'other' as SupportArea, subject: '', body: '', attachmentUrl: null as string | null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [attaching, setAttaching] = useState(false);
  const attach = async (f: File | undefined) => {
    if (!f) return;
    setAttaching(true);
    setProgress(null);
    try {
      setV({ ...v, attachmentUrl: await uploadImage(schoolId, await shrinkImage(f), setProgress) });
    } catch (err) {
      setError(errorText(err, 'Yüklenemedi'));
    } finally {
      setAttaching(false);
    }
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const t = await api<SupportTicket>(base, { method: 'POST', body: v });
      await qc.invalidateQueries({ queryKey: ['support', base, 'list'] });
      toast.success('Talebiniz gönderildi');
      onClose();
      onCreated(t.id);
    } catch (err) {
      setError(errorText(err, 'Gönderilemedi'));
    } finally {
      setBusy(false);
    }
  };
  const chip = (on: boolean) => clsx('inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-bold ring-1', on ? 'bg-brand-600 text-white ring-brand-600' : 'bg-surface text-slate-600 ring-slate-200 hover:bg-slate-50');
  return (
    <Modal
      open
      onClose={onClose}
      title="Platforma yaz"
      description="Okul Yayın ekibine hata, öneri, şikâyet ya da soru"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Vazgeç
          </Button>
          <Button icon={<Send className="size-4" />} loading={busy} disabled={v.subject.trim().length < 3 || v.body.trim().length < 5} onClick={() => void save()}>
            Gönder
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {(Object.keys(SUPPORT_KINDS) as SupportKind[]).map((k) => {
            const I = KIND_ICON[k];
            return (
              <button key={k} type="button" className={chip(v.kind === k)} onClick={() => setV({ ...v, kind: k })}>
                <I className="size-4" /> {SUPPORT_KINDS[k]}
              </button>
            );
          })}
        </div>
        <Field label="Konu">{(id) => <Input id={id} value={v.subject} maxLength={120} onChange={(e) => setV({ ...v, subject: e.target.value })} placeholder="ör. Excel'den öğrenci yüklerken hata" />}</Field>
        <Field label="Açıklama">{(id) => <Textarea id={id} rows={5} value={v.body} maxLength={4000} onChange={(e) => setV({ ...v, body: e.target.value })} />}</Field>
        <div>
          <div className="mb-2 text-sm font-semibold text-ink">Hangi bölüm?</div>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(SUPPORT_AREAS) as SupportArea[]).map((a) => (
              <button key={a} type="button" className={chip(v.area === a)} onClick={() => setV({ ...v, area: a })}>
                {SUPPORT_AREAS[a]}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {attaching ? (
            <UploadBar progress={progress} reading="Ekran görüntüsü kaydediliyor…" className="max-w-56" />
          ) : (
            <Button size="sm" variant="secondary" icon={<Paperclip className="size-4" />} onClick={() => file.current?.click()}>
              {v.attachmentUrl ? 'Ekran görüntüsü eklendi' : 'Ekran görüntüsü ekle'}
            </Button>
          )}
          {v.attachmentUrl && (
            <button type="button" aria-label="Eki kaldır" onClick={() => setV({ ...v, attachmentUrl: null })}>
              <X className="size-4 text-slate-500" />
            </button>
          )}
          <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => void attach(e.target.files?.[0])} />
        </div>
        <p className="flex items-start gap-1.5 text-xs text-slate-500">
          <Lock className="mt-0.5 size-3.5 shrink-0" /> Öğrenci adı ya da kişisel bilgi (T.C. kimlik no, telefon) yazmayın; ekran görüntüsünde de görünmesin.
        </p>
        {error && <Alert tone="red">{error}</Alert>}
      </div>
    </Modal>
  );
}

/** Platform yöneticisi: bütün okulların destek talepleri */
export function PlatformSupportPage() {
  const base = '/api/platform/support';
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<'open' | 'suggestion' | 'resolved' | 'all'>('open');
  const [query, setQuery] = useState('');
  const list = useQuery({ queryKey: ['support', base, 'list'], queryFn: () => api<SupportTicket[]>(base), refetchInterval: 60_000 });
  const all = list.data ?? [];
  const match = (r: SupportTicket, f: typeof filter) => (f === 'open' ? r.status !== 'resolved' : f === 'suggestion' ? r.kind === 'suggestion' : f === 'resolved' ? r.status === 'resolved' : true);
  const q = query.trim().toLocaleLowerCase('tr');
  const rows = all.filter((r) => match(r, filter) && (!q || [r.subject, r.schoolName, r.userName].some((t) => (t ?? '').toLocaleLowerCase('tr').includes(q))));
  const openId = params.get('id');
  return (
    <div>
      <PageHeader title="Destek talepleri" description="Okullardan gelen sorun, öneri ve sorular. Yanıtınız gönderenin telefonuna ve bildirim kutusuna gider." />
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
        <SearchBox value={query} onChange={setQuery} placeholder="Konu, okul ya da kişi" label="Talep ara" />
        <FilterChips
          label="Talepleri süz"
          value={filter}
          onChange={setFilter}
          items={(
            [
              ['open', 'Açık'],
              ['suggestion', 'Öneriler'],
              ['resolved', 'Çözüldü'],
              ['all', 'Tümü'],
            ] as const
          ).map(([key, label]) => ({ key, label, count: all.filter((r) => match(r, key)).length }))}
        />
      </div>
      {list.isLoading ? (
        <Spinner />
      ) : !rows.length ? (
        <div className="rounded-3xl bg-surface ring-1 ring-slate-200/70 dark:ring-white/10">
          <EmptyState icon={<Lifebuoy2 className="size-6" />} title={q ? 'Bu aramaya uyan talep yok' : 'Talep yok'} />
        </div>
      ) : (
        <div className="overflow-hidden rounded-3xl bg-surface ring-1 ring-slate-200/70 dark:ring-white/10">
          {rows.map((r) => {
            const Icon = KIND_ICON[r.kind];
            return (
              <InboxRow
                key={r.id}
                unread={r.status === 'new'}
                selected={r.id === openId}
                icon={
                  <KindIcon tone={KIND_TONE[r.kind]} title={SUPPORT_KINDS[r.kind]}>
                    <Icon className="size-4" />
                  </KindIcon>
                }
                title={r.subject}
                meta={r.schoolName ?? undefined}
                sub={[r.userName, r.lastMessage].filter(Boolean).join(' — ')}
                status={
                  <Badge tone={STATUS_TONE[r.status]} dot>
                    {SUPPORT_STATUSES[r.status]}
                  </Badge>
                }
                time={timeAgo(r.updatedAt)}
                onOpen={() => setParams({ id: r.id })}
              />
            );
          })}
        </div>
      )}
      {openId && <TicketPanel id={openId} base={base} onClose={() => setParams({})} />}
    </div>
  );
}

/** Platform: talep sağdan açılan panelde (2A). Yazışma, ek görüntü, yanıt ve çözüldü olarak kapatma. */
function TicketPanel({ id, base, onClose }: { id: string; base: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const key = ['support', base, id];
  const q = useQuery({ queryKey: key, queryFn: () => api<SupportTicket>(`${base}/${id}`) });
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (method: 'POST' | 'PATCH', url: string, body: unknown) => {
    setBusy(true);
    try {
      qc.setQueryData(key, await api<SupportTicket>(url, { method, body }));
      void qc.invalidateQueries({ queryKey: ['support', base, 'list'] });
      return true;
    } catch (err) {
      toast.error(errorText(err, 'Gönderilemedi'));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const t = q.data;
  const Icon = t ? KIND_ICON[t.kind] : null;
  const messages = (t?.messages ?? []).map((m) => ({ ...m, userName: m.fromPlatform ? 'Okul Yayın Destek' : m.userName }));
  return (
    <SidePanel
      wide
      title={t?.subject ?? 'Talep'}
      onClose={onClose}
      icon={
        t && Icon ? (
          <KindIcon tone={KIND_TONE[t.kind]} title={SUPPORT_KINDS[t.kind]}>
            <Icon className="size-4" />
          </KindIcon>
        ) : undefined
      }
      head={
        t ? (
          <div className="space-y-1.5">
            <div className="text-xs text-slate-500">
              {t.schoolName} · {t.userName}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={STATUS_TONE[t.status]} dot>
                {SUPPORT_STATUSES[t.status]}
              </Badge>
              <Badge tone="slate">{SUPPORT_AREAS[t.area]}</Badge>
              <Badge tone="slate">{SUPPORT_KINDS[t.kind]}</Badge>
            </div>
          </div>
        ) : undefined
      }
      footer={
        t ? (
          <div className="w-full space-y-2.5">
            <Textarea value={reply} maxLength={2000} rows={3} placeholder="Yanıtınızı yazın…" aria-label="Yanıt" onChange={(e) => setReply(e.target.value)} />
            <div className="flex items-center justify-between gap-2">
              {t.status !== 'resolved' ? (
                <Button size="sm" variant="secondary" icon={<Check className="size-4" />} disabled={busy} onClick={() => void send('PATCH', `${base}/${id}`, { status: 'resolved' })}>
                  Çözüldü
                </Button>
              ) : (
                <span />
              )}
              <Button icon={<Send className="size-4" />} loading={busy} disabled={!reply.trim()} onClick={() => void send('POST', `${base}/${id}/messages`, { body: reply }).then((ok) => ok && setReply(''))}>
                Gönder
              </Button>
            </div>
          </div>
        ) : undefined
      }
    >
      {!t ? (
        <Spinner />
      ) : (
        <>
          <Thread messages={messages} />
          {messages
            .filter((m) => m.attachmentUrl)
            .map((m) => (
              <a key={m.id} href={m.attachmentUrl!} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 underline dark:text-brand-300">
                <Paperclip className="size-3.5" /> Ek görüntü
              </a>
            ))}
        </>
      )}
    </SidePanel>
  );
}
