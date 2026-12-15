import { faqFor } from '@okulpano/shared';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, HelpCircle, Search } from '../components/icons.tsx';
import { Button, Card, EmptyState, Input, PageHeader } from '../components/ui.tsx';
import { useAuth } from '../lib/auth.tsx';
import { useSignupConfig } from './Public.tsx';

const norm = (s: string) => s.toLocaleLowerCase('tr-TR');

/** Yardım (İletişim altında): sık sorulan sorular ortak listeden (`faqFor('panel')`); arama ve açılır cevaplar */
export function Help() {
  const { school } = useAuth();
  const navigate = useNavigate();
  const config = useSignupConfig();
  const [query, setQuery] = useState('');
  const manager = school?.role === 'owner' || school?.role === 'admin';
  const items = useMemo(
    () => faqFor('panel', { trialDays: config.data?.trialDays, region: config.data?.dataRegion ?? 'Türkiye', manager }),
    [config.data, manager],
  );
  const words = norm(query).split(/\s+/).filter(Boolean);
  const shown = words.length ? items.filter((f) => words.every((w) => norm(`${f.q} ${f.a}`).includes(w))) : items;

  return (
    <>
      <PageHeader title="Yardım" description="Sık sorulan sorular" />
      <div className="max-w-3xl space-y-4">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Soru ara (ör. şifre, pano, paket)" aria-label="Soru ara" className="pl-9" />
        </div>
        {shown.length ? (
          <Card className="divide-y divide-slate-200/70 dark:divide-white/10">
            {shown.map((f) => (
              <details key={f.q} className="group" open={words.length > 0 && shown.length <= 3}>
                <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-4 font-semibold text-ink [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0 flex-1">{f.q}</span>
                  <ChevronDown className="size-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180" aria-hidden />
                </summary>
                <p className="px-5 pb-4 text-sm leading-relaxed text-slate-600">{f.a}</p>
              </details>
            ))}
          </Card>
        ) : (
          <EmptyState icon={<HelpCircle className="size-6" />} title="Bu aramayla eşleşen soru yok" description="Başka bir kelimeyle arayın ya da sorunuzu bize yazın." />
        )}
        <Card className="flex flex-wrap items-center gap-3 p-5">
          <span className="min-w-0 flex-1 text-sm text-ink">Cevabı bulamadınız mı?</span>
          <Button variant="secondary" onClick={() => navigate('/platforma-yaz')}>
            Platforma Yaz
          </Button>
        </Card>
      </div>
    </>
  );
}
