import { formatPhone } from '@okulpano/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, HelpCircle, Inbox, Presentation, Receipt, Undo2 } from '../../components/icons.tsx';
import { FilterChips, InboxRow, KindIcon, PanelRow, PanelSection, SearchBox, SidePanel } from '../../components/platformUi.tsx';
import { useToast } from '../../components/Toast.tsx';
import { Badge, Button, Card, DeleteButton, EmptyState, PageHeader, Spinner } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { formatDateTime, timeAgo } from '../../lib/format.ts';

interface ContactRequest {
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

const TOPIC: Record<ContactRequest['topic'], { label: string; tone: 'green' | 'amber' | 'blue'; icon: ReactNode }> = {
  demo: { label: 'Tanıtım isteği', tone: 'green', icon: <Presentation className="size-4" /> },
  quote: { label: 'Fiyat teklifi', tone: 'amber', icon: <Receipt className="size-4" /> },
  question: { label: 'Soru', tone: 'blue', icon: <HelpCircle className="size-4" /> },
};

/**
 * Platform yöneticisi: tanıtım sitesinin iletişim formundan gelen talepler. Yanıtlananlar 1 yıl, yanıtlanmayanlar
 * 2 yıl sonra kendiliğinden silinir (KVKK).
 */
export function ContactRequestsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<'new' | 'done' | 'all'>('new');
  const [query, setQuery] = useState('');
  const list = useQuery({ queryKey: ['platform', 'contact'], queryFn: () => api<ContactRequest[]>('/api/platform/contact'), refetchInterval: 60_000 });
  const refresh = () => qc.invalidateQueries({ queryKey: ['platform', 'contact'] });
  const setStatus = useMutation({
    mutationFn: (v: { id: string; status: ContactRequest['status'] }) => api(`/api/platform/contact/${v.id}`, { method: 'PATCH', body: { status: v.status } }),
    onSuccess: refresh,
    onError: (e: Error) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/platform/contact/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Talep silindi.');
      setParams({});
      void refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const all = list.data ?? [];
  const count = (k: 'new' | 'done') => all.filter((r) => r.status === k).length;
  const q = query.trim().toLocaleLowerCase('tr');
  const rows = all.filter((r) => (filter === 'all' || r.status === filter) && (!q || [r.school, r.name, r.city, r.email].some((t) => t.toLocaleLowerCase('tr').includes(q))));
  const openId = params.get('id');
  const open = all.find((r) => r.id === openId) ?? null;

  return (
    <div>
      <PageHeader title="İletişim talepleri" description="Tanıtım sitesindeki iletişim formundan gelen tanıtım, teklif ve soru talepleri." />
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
        <SearchBox value={query} onChange={setQuery} placeholder="Okul, kişi ya da il" label="Talep ara" />
        <FilterChips
          label="Duruma göre süz"
          value={filter}
          onChange={setFilter}
          items={[
            { key: 'new', label: 'Yeni', count: count('new') },
            { key: 'done', label: 'Yanıtlandı', count: count('done') },
            { key: 'all', label: 'Tümü', count: all.length },
          ]}
        />
      </div>
      {list.isLoading ? (
        <Spinner />
      ) : !rows.length ? (
        <Card>
          <EmptyState icon={<Inbox className="size-6" />} title={q ? 'Bu aramaya uyan talep yok' : filter === 'new' ? 'Yeni talep yok' : 'Talep yok'} />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          {rows.map((r) => (
            <InboxRow
              key={r.id}
              unread={r.status === 'new'}
              selected={r.id === openId}
              icon={<KindIcon tone={TOPIC[r.topic].tone} title={TOPIC[r.topic].label}>{TOPIC[r.topic].icon}</KindIcon>}
              title={`${TOPIC[r.topic].label} · ${r.school}`}
              sub={`${[r.name, r.role, r.city].filter(Boolean).join(' · ')} — ${r.message}`}
              status={r.status === 'done' ? <Badge tone="green" dot>Yanıtlandı</Badge> : <Badge tone="red" dot>Yeni</Badge>}
              time={timeAgo(r.createdAt)}
              onOpen={() => setParams({ id: r.id })}
            />
          ))}
        </Card>
      )}
      <p className="mt-3 text-xs text-slate-500">Yanıtlananlar 1 yıl, yanıtlanmayanlar 2 yıl sonra kendiliğinden silinir.</p>

      {open && (
        <SidePanel
          title={open.school}
          onClose={() => setParams({})}
          icon={<KindIcon tone={TOPIC[open.topic].tone}>{TOPIC[open.topic].icon}</KindIcon>}
          head={
            <div className="flex flex-wrap items-center gap-2">
              {open.status === 'done' ? <Badge tone="green" dot>Yanıtlandı</Badge> : <Badge tone="red" dot>Yeni</Badge>}
              <span className="text-xs text-slate-500">
                {TOPIC[open.topic].label} · {formatDateTime(open.createdAt)}
              </span>
            </div>
          }
          footer={
            <>
              <DeleteButton what="Bu talep" onConfirm={() => remove.mutate(open.id)} />
              {open.status === 'new' ? (
                <Button icon={<Check className="size-4" />} loading={setStatus.isPending} onClick={() => setStatus.mutate({ id: open.id, status: 'done' })}>
                  Yanıtlandı
                </Button>
              ) : (
                <Button variant="secondary" icon={<Undo2 className="size-4" />} loading={setStatus.isPending} onClick={() => setStatus.mutate({ id: open.id, status: 'new' })}>
                  Yeniye al
                </Button>
              )}
            </>
          }
        >
          <PanelSection title="Kişi">
            <PanelRow label="Ad">{open.name}</PanelRow>
            {open.role && <PanelRow label="Görev">{open.role}</PanelRow>}
            {open.city && <PanelRow label="İl">{open.city}</PanelRow>}
          </PanelSection>
          <PanelSection title="İletişim">
            <PanelRow label="E-posta">
              <a className="font-semibold break-all text-brand-700 hover:underline dark:text-brand-300" href={`mailto:${open.email}?subject=${encodeURIComponent('Okul Yayın')}`}>
                {open.email}
              </a>
            </PanelRow>
            {open.phone && (
              <PanelRow label="Telefon">
                <a className="font-semibold text-brand-700 hover:underline dark:text-brand-300" href={`tel:${open.phone.replace(/[^\d+]/g, '')}`}>
                  {formatPhone(open.phone)}
                </a>
              </PanelRow>
            )}
            {open.preferredTime && <PanelRow label="Uygun zaman">{open.preferredTime}</PanelRow>}
          </PanelSection>
          <PanelSection title="Mesaj">
            <p className="text-sm whitespace-pre-line text-ink">{open.message}</p>
          </PanelSection>
        </SidePanel>
      )}
    </div>
  );
}
