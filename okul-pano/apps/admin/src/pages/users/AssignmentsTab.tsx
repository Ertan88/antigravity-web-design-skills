import { ISSUE_CATEGORIES, ISSUE_CATEGORY_KEYS, normalizeName, RESPONSIBILITY_AREAS, errorText, type IssueCategory, type ResponsibilityArea, type SchoolSettings } from '@okulpano/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Building2, CalendarCheck2, CalendarX2, Megaphone, Presentation, Search, ShieldCheck, X } from '../../components/icons.tsx';
import { SettingsLink } from '../../components/SettingsLink.tsx';
import { useToast } from '../../components/Toast.tsx';
import { Button, Input, Modal } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { useSchool, useSchoolPath, type School } from '../../lib/data.ts';
import { CategoryPill } from '../Issues.tsx';
import { Avatar } from './PersonCard.tsx';
import type { Person } from './people.ts';

/** Bildirim ve onay kartları (okul sorunları "Sorumlular" bölümündeki kartta, kategoriyle birlikte seçilir) */
const AREA_ICON: Partial<Record<ResponsibilityArea, typeof Megaphone>> = { leaves: CalendarX2, announcements: Megaphone, duties: ShieldCheck };
const AREAS = RESPONSIBILITY_AREAS.filter((a) => a.key !== 'issues');

type Pick =
  | { kind: 'area'; area: ResponsibilityArea; title: string }
  | { kind: 'issue'; category: IssueCategory }
  | { kind: 'issueFallback' }
  | { kind: 'boards' };

type Account = { id: string; fullName: string; sub: string; manager: boolean };

/**
 * Kişiler ve Yetkiler › Görev dağılımı, 2. ve 3. bölüm: işin kime gittiği (bildirim ve onay) ve sorumlular (okul sorunları,
 * akıllı tahta, mesleki eğitim). Her değişiklik hemen kaydedilir; çıkarma "Geri al" bildirimiyle geri alınır.
 * Düzenleme okul ayarı yetkisi ister (settings.manage); yetkisi olmayan yalnızca görür.
 */
export function AssignmentsTab({ people }: { people: Person[] }) {
  const { schoolId, can } = useAuth();
  const school = useSchool();
  const schoolPath = useSchoolPath();
  const qc = useQueryClient();
  const toast = useToast();
  const edit = can('settings.manage');
  const [picking, setPicking] = useState<Pick | null>(null);
  const [busy, setBusy] = useState(false);

  const s = school.data?.settings;
  const accounts: Account[] = people
    .filter((p) => p.member)
    .map((p) => ({ id: p.member!.userId, fullName: p.fullName, sub: p.sub, manager: p.member!.role === 'owner' || p.member!.role === 'admin' }));
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const managers = accounts.filter((a) => a.manager);
  const resp = s?.responsibilities ?? { leaves: [], duties: [], issues: [], announcements: [] };
  const owners = s?.issueOwners ?? {};
  const helpers = s?.issueHelpers ?? {};
  const boards = s?.boardFaultContacts ?? [];

  const save = async (patch: Partial<SchoolSettings>, ok: string, undo?: Partial<SchoolSettings>) => {
    setBusy(true);
    try {
      const data = await api<School>(schoolPath, { method: 'PATCH', body: { settings: patch } });
      qc.setQueryData([schoolId, 'school'], data);
      toast.success(ok, undo ? { label: 'Geri al', onClick: () => void save(undo, 'Geri alındı') } : undefined);
    } catch (e) {
      toast.error(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(false);
    }
  };

  const nameOf = (id: string) => byId.get(id)?.fullName ?? 'Silinmiş kullanıcı';
  const without = (list: string[], id: string) => list.filter((x) => x !== id);

  // ---- Değişiklikler ----
  const setArea = (area: ResponsibilityArea, list: string[]) => ({ responsibilities: { ...resp, [area]: list } });
  const setOwner = (c: IssueCategory, id: string | null) => {
    const next = { ...owners };
    if (id) next[c] = id;
    else delete next[c];
    return { issueOwners: next };
  };
  const setHelpers = (c: IssueCategory, list: string[]) => {
    const next = { ...helpers };
    if (list.length) next[c] = list;
    else delete next[c];
    return { issueHelpers: next };
  };

  const add = (t: Pick, a: Account) => {
    setPicking(null);
    if (t.kind === 'area') return void save(setArea(t.area, [...resp[t.area], a.id]), `${t.title}: ${a.fullName} eklendi`);
    if (t.kind === 'issueFallback') return void save(setArea('issues', [...resp.issues, a.id]), `${a.fullName} eklendi`);
    if (t.kind === 'boards') return void save({ boardFaultContacts: [...boards, a.id] }, `Tahta sorumlusu: ${a.fullName} eklendi`);
    const label = ISSUE_CATEGORIES[t.category];
    if (a.manager) return void save(setOwner(t.category, a.id), `${label}: ${a.fullName} idareci oldu`);
    return void save(setHelpers(t.category, [...(helpers[t.category] ?? []), a.id]), `${label}: ${a.fullName} ek sorumlu oldu`);
  };

  const candidates = (t: Pick): { title: string; list: Account[] }[] => {
    if (t.kind === 'area') return [{ title: 'İdareciler', list: managers.filter((m) => !resp[t.area].includes(m.id)) }];
    if (t.kind === 'issueFallback') return [{ title: 'İdareciler', list: managers.filter((m) => !resp.issues.includes(m.id)) }];
    if (t.kind === 'boards') {
      const free = accounts.filter((a) => !boards.includes(a.id));
      return [
        { title: 'İdareciler', list: free.filter((a) => a.manager) },
        { title: 'Öğretmenler ve diğer hesaplar', list: free.filter((a) => !a.manager) },
      ];
    }
    const hs = helpers[t.category] ?? [];
    return [
      ...(owners[t.category] ? [] : [{ title: 'İdareci (bildirimi alır)', list: managers }]),
      { title: 'Ek sorumlu (ör. bilişim ya da meslek öğretmeni)', list: accounts.filter((a) => !a.manager && !hs.includes(a.id)) },
    ];
  };

  const chip = (id: string, onRemove: (() => void) | null, note?: string) => (
    <span key={id} className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 py-1 pr-1.5 pl-1 text-sm font-semibold text-ink dark:bg-white/10">
      <Avatar name={nameOf(id)} className="size-6 text-2xs" />
      {nameOf(id)}
      {note && <span className="text-xs font-medium text-slate-500">· {note}</span>}
      {edit && onRemove && (
        <button type="button" aria-label={`${nameOf(id)} çıkar`} disabled={busy} onClick={onRemove} className="rounded-full p-0.5 text-slate-400 hover:bg-slate-200 hover:text-ink dark:hover:bg-white/15">
          <X className="size-3.5" />
        </button>
      )}
    </span>
  );
  const addButton = (t: Pick, label: string) =>
    edit && (
      <button
        type="button"
        aria-label={label}
        disabled={busy}
        onClick={() => setPicking(t)}
        className="inline-flex h-8 items-center rounded-full border border-dashed border-slate-300 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-ink dark:border-white/20 dark:hover:bg-white/10"
      >
        + Ekle
      </button>
    );

  if (!s) return null;

  return (
    <>
      <SectionTitle n={2} title="Bildirim ve onay" hint="iş kime gider" />
      {!edit && <p className="mb-3 text-sm text-slate-500">Bu bölümü okul ayarlarını düzenleme yetkisi olanlar değiştirir.</p>}
      <div className="grid gap-3.5 sm:grid-cols-2 2xl:grid-cols-4">
        {AREAS.map((a) => {
          const Icon = AREA_ICON[a.key]!;
          const list = resp[a.key];
          return (
            <Box key={a.key} icon={<Icon className="size-4" />} title={a.label} text={a.text}>
              {list.map((id) => chip(id, () => void save(setArea(a.key, without(list, id)), `${a.label}: ${nameOf(id)} çıkarıldı`, setArea(a.key, list))))}
              {!list.length && <Empty>Seçilmedi · yetkisi olan bütün idarecilere gider</Empty>}
              {addButton({ kind: 'area', area: a.key, title: a.label }, `${a.label} için idareci ekle`)}
            </Box>
          );
        })}
        <Box icon={<CalendarCheck2 className="size-4" />} title="Ders görevlendirme" text="İzinli öğretmenin boş kalan dersleri">
          <Link to="/nobet" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline dark:text-slate-100">
            <ArrowRight className="size-3.5" />
            Günün nöbetçi müdür yardımcısı · Nöbet Çizelgesi
          </Link>
        </Box>
      </div>

      <SectionTitle n={3} title="Sorumlular" />
      <div className="grid items-start gap-3.5 lg:grid-cols-[3fr_2fr]">
        <Box icon={<AlertTriangle className="size-4" />} title="Okul sorunları" text="Her kategoride bildirimi alan idareci ve ek sorumlular. Ek sorumlu durumu “İşlemde” ya da “Çözüldü” yapabilir.">
          <div className="-mx-1 w-full divide-y divide-slate-100 dark:divide-white/10">
            {ISSUE_CATEGORY_KEYS.map((c) => {
              const owner = owners[c];
              const hs = helpers[c] ?? [];
              return (
                <div key={c} className="grid gap-2 px-1 py-2.5 sm:grid-cols-[9rem_1fr] sm:items-center">
                  <div>
                    <CategoryPill category={c} />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {owner ? chip(owner, () => void save(setOwner(c, null), `${ISSUE_CATEGORIES[c]}: idareci çıkarıldı`, setOwner(c, owner))) : <Empty>{resp.issues.length ? 'Aşağıdaki idarecilere gider' : 'Bütün idarecilere gider'}</Empty>}
                    {hs.map((id) => chip(id, () => void save(setHelpers(c, without(hs, id)), `${ISSUE_CATEGORIES[c]}: ${nameOf(id)} çıkarıldı`, setHelpers(c, hs)), 'ek sorumlu'))}
                    {hs.length < 10 && addButton({ kind: 'issue', category: c }, `${ISSUE_CATEGORIES[c]} için sorumlu ekle`)}
                  </div>
                </div>
              );
            })}
            <div className="grid gap-2 px-1 pt-2.5 sm:grid-cols-[9rem_1fr] sm:items-center">
              <div className="text-xs font-semibold text-slate-500">İdarecisi seçilmeyen kategoriler</div>
              <div className="flex flex-wrap items-center gap-1.5">
                {resp.issues.map((id) => chip(id, () => void save(setArea('issues', without(resp.issues, id)), `${nameOf(id)} çıkarıldı`, setArea('issues', resp.issues))))}
                {!resp.issues.length && <Empty>Bütün idareciler</Empty>}
                {addButton({ kind: 'issueFallback' }, 'İdarecisi seçilmeyen kategoriler için idareci ekle')}
              </div>
            </div>
          </div>
        </Box>
        <div className="grid gap-3.5">
          <Box icon={<Presentation className="size-4" />} title="Akıllı tahta sorumluları" text="Arızaları alır, bütün tahtaları görür, uzaktan açıp kilitler ve tahta ayarlarını değiştirir.">
            {boards.map((id) => chip(id, () => void save({ boardFaultContacts: without(boards, id) }, `${nameOf(id)} tahta sorumluluğundan çıkarıldı`, { boardFaultContacts: boards })))}
            {!boards.length && <Empty>Seçilmedi · arızalar müdür ve müdür yardımcılarına gider</Empty>}
            {boards.length < 20 && addButton({ kind: 'boards' }, 'Tahta sorumlusu ekle')}
          </Box>
          {s.internshipEnabled && (
            <Box icon={<Building2 className="size-4" />} title="Mesleki eğitim" text="Koordinatör müdür yardımcısı; alan şefleri ve koordinatör öğretmenler kendi sayfalarında seçilir.">
              {s.internshipManagerUserId ? chip(s.internshipManagerUserId, null, 'koordinatör') : <Empty>Koordinatör müdür yardımcısı seçilmedi</Empty>}
              <div className="flex w-full flex-wrap gap-2 pt-1">
                {edit && <SettingsLink tab="mesleki" label="Mesleki eğitim ayarları" />}
                <Link to="/isletmeler" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline dark:text-slate-100">
                  <ArrowRight className="size-3.5" />
                  İşletmeler ve koordinatörler
                </Link>
              </div>
            </Box>
          )}
        </div>
      </div>

      {picking && <PickDialog groups={candidates(picking)} title={pickTitle(picking)} onPick={(a) => add(picking, a)} onClose={() => setPicking(null)} />}
    </>
  );
}

const pickTitle = (t: Pick) =>
  t.kind === 'area' ? `${t.title}: idareci ekle` : t.kind === 'issue' ? `${ISSUE_CATEGORIES[t.category]}: sorumlu ekle` : t.kind === 'boards' ? 'Tahta sorumlusu ekle' : 'İdarecisi seçilmeyen kategoriler';

export function SectionTitle({ n, title, hint }: { n: number; title: string; hint?: string }) {
  return (
    <h2 className="mt-7 mb-3 flex items-baseline gap-2 text-base font-bold text-ink first:mt-0">
      {n}. {title}
      {hint && <span className="text-xs font-semibold text-slate-500">· {hint}</span>}
    </h2>
  );
}

function Box({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl bg-surface p-4 ring-1 ring-slate-200 dark:ring-white/10">
      <div className="flex items-center gap-2">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-ink dark:bg-white/10">{icon}</span>
        <div className="font-bold text-ink">{title}</div>
      </div>
      <p className="mt-1 text-xs text-slate-500">{text}</p>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <span className="text-xs text-slate-500">{children}</span>;

function PickDialog({ groups, title, onPick, onClose }: { groups: { title: string; list: Account[] }[]; title: string; onPick: (a: Account) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const needle = normalizeName(q);
  const match = (a: Account) => !needle || normalizeName(`${a.fullName} ${a.sub}`).includes(needle);
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      description="Hesabı olan kişilerden seçin."
      footer={
        <Button variant="secondary" onClick={onClose}>
          Kapat
        </Button>
      }
    >
      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ad ya da branş ara" className="pl-9" aria-label="Kişi ara" autoFocus />
        </div>
        {groups.map((g) => {
          const list = g.list.filter(match);
          return (
            <section key={g.title}>
              <h3 className="mb-1 text-xs font-bold text-slate-500">{g.title}</h3>
              <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-2xl ring-1 ring-slate-200 dark:divide-white/10 dark:ring-white/15">
                {list.map((a) => (
                  <li key={a.id}>
                    <button type="button" onClick={() => onPick(a)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-white/10">
                      <Avatar name={a.fullName} className="size-8" />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-ink">{a.fullName}</div>
                        <div className="truncate text-xs text-slate-500">{a.sub}</div>
                      </div>
                    </button>
                  </li>
                ))}
                {!list.length && <li className="px-3 py-3 text-center text-sm text-slate-500">Eklenebilecek kişi yok.</li>}
              </ul>
            </section>
          );
        })}
      </div>
    </Modal>
  );
}
