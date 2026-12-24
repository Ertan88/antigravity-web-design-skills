import { faqByTopic, faqFor, type FaqTopic } from '@okulpano/shared';
import clsx from 'clsx';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  GraduationCap,
  HelpCircle,
  Lifebuoy2,
  Presentation,
  Rocket,
  Search,
  Send,
  ShieldLock,
  Tv,
  Users,
  Briefcase,
  type AppIcon,
} from '../components/icons.tsx';
import { Card, EmptyState, Input, Modal, PageHeader } from '../components/ui.tsx';
import { useAuth } from '../lib/auth.tsx';
import { useSignupConfig } from './Public.tsx';

const norm = (s: string) => s.toLocaleLowerCase('tr-TR');
const TOPIC: Record<FaqTopic, { icon: AppIcon; tile: string }> = {
  start: { icon: Rocket, tile: 'bg-tile-lilac text-tile-lilac-ink' },
  panel: { icon: Tv, tile: 'bg-tile-sky text-tile-sky-ink' },
  boards: { icon: Presentation, tile: 'bg-tile-mint text-tile-mint-ink' },
  planning: { icon: CalendarClock, tile: 'bg-tile-peach text-tile-peach-ink' },
  staff: { icon: Users, tile: 'bg-tile-sun text-tile-sun-ink' },
  students: { icon: GraduationCap, tile: 'bg-tile-rose text-tile-rose-ink' },
  vocational: { icon: Briefcase, tile: 'bg-tile-lilac text-tile-lilac-ink' },
  phone: { icon: Bell, tile: 'bg-tile-sky text-tile-sky-ink' },
  data: { icon: ShieldLock, tile: 'bg-tile-mint text-tile-mint-ink' },
};

function TopicIcon({ topic }: { topic: FaqTopic }) {
  const { icon: I, tile } = TOPIC[topic];
  return (
    <span className={clsx('grid size-11 shrink-0 place-items-center rounded-xl', tile)}>
      <I className="size-5" />
    </span>
  );
}

/** Açılır soru listesi; `open` verilen soru açık gelir */
function Questions({ items, open }: { items: { q: string; a: string }[]; open?: (q: string) => boolean }) {
  return (
    <div className="divide-y divide-slate-200/70 dark:divide-white/10">
      {items.map((f) => (
        <details key={f.q} className="group" open={open?.(f.q)}>
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 py-3.5 font-semibold text-ink [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 flex-1">{f.q}</span>
            <ChevronDown className="size-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <p className="pb-4 text-sm leading-relaxed text-slate-600">{f.a}</p>
        </details>
      ))}
    </div>
  );
}

/** Yardım: üstte Platforma Yaz şeridi, arama ve konu kartları. Sorular ortak listeden gelir (`faqFor('panel')`) */
export function Help() {
  const { school } = useAuth();
  const navigate = useNavigate();
  const config = useSignupConfig();
  const [query, setQuery] = useState('');
  // Açık konu; `q`: karttan tıklanan soru (cevabı açık gelir)
  const [shown, setShown] = useState<{ topic: FaqTopic; q?: string } | null>(null);
  const manager = school?.role === 'owner' || school?.role === 'admin';
  const items = useMemo(
    () => faqFor('panel', { trialDays: config.data?.trialDays, region: config.data?.dataRegion ?? 'Türkiye', manager }),
    [config.data, manager],
  );
  const words = norm(query).split(/\s+/).filter(Boolean);
  const found = words.length ? items.filter((f) => words.every((w) => norm(`${f.q} ${f.a}`).includes(w))) : items;
  const topics = faqByTopic(found);
  const current = topics.find((t) => t.topic === shown?.topic);

  return (
    <>
      <PageHeader title="Yardım" description="Konu seçin ya da sorunuzu arayın" />
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-4 rounded-3xl bg-petrol p-5 text-white sm:px-6">
          <span className="grid size-13 shrink-0 place-items-center rounded-2xl bg-white/15">
            <Lifebuoy2 className="size-6" />
          </span>
          <div className="min-w-0 flex-1 basis-56">
            <div className="text-lg leading-snug font-bold">Cevabı bulamadınız mı? Okul Yayın ekibine yazın.</div>
            <div className="text-sm text-white/85">Hata, öneri, şikâyet ya da soru. Yanıt gelince haber veririz.</div>
          </div>
          <button type="button" onClick={() => navigate('/platforma-yaz')} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-5 text-sm font-bold text-petrol transition hover:bg-white/90">
            <Send className="size-4" /> Platforma Yaz
          </button>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-slate-400" aria-hidden />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Soru ara (ör. şifre, pano, paket)" aria-label="Soru ara" className="min-h-13 pl-12" />
        </div>
        {!found.length ? (
          <Card>
            <EmptyState icon={<HelpCircle className="size-6" />} title="Bu aramayla eşleşen soru yok" description="Başka bir kelimeyle arayın ya da sorunuzu bize yazın." />
          </Card>
        ) : words.length ? (
          topics.map((t) => (
            <Card key={t.topic} className="p-5">
              <div className="mb-2 flex items-center gap-3">
                <TopicIcon topic={t.topic} />
                <h2 className="text-lg font-bold text-ink">{t.title}</h2>
              </div>
              <Questions items={t.items} open={() => found.length <= 3} />
            </Card>
          ))
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {topics.map((t) => (
              <Card key={t.topic} className="p-5">
                <button type="button" onClick={() => setShown({ topic: t.topic })} className="mb-2 flex w-full items-center gap-3 text-left">
                  <TopicIcon topic={t.topic} />
                  <h2 className="min-w-0 flex-1 text-lg font-bold text-ink">{t.title}</h2>
                </button>
                {t.items.slice(0, 3).map((f) => (
                  <button
                    key={f.q}
                    type="button"
                    onClick={() => setShown({ topic: t.topic, q: f.q })}
                    className="-mx-2 flex min-h-10 w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-1.5 text-left text-sm text-slate-600 transition hover:bg-slate-100 hover:text-ink"
                  >
                    <span className="min-w-0 flex-1">{f.q}</span>
                    <ChevronRight className="size-4 shrink-0 text-slate-400" aria-hidden />
                  </button>
                ))}
              </Card>
            ))}
          </div>
        )}
      </div>
      {current && !words.length && (
        <Modal open size="lg" title={current.title} onClose={() => setShown(null)}>
          <Questions items={current.items} open={(q) => q === shown?.q} />
        </Modal>
      )}
    </>
  );
}
