import { BOARD_DEB_MAX_MB, BOARD_PACKAGE_RE, errorText } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import clsx from 'clsx';
import { confirm } from '../../components/confirm.tsx';
import { Copy, PackageIcon, Plus, Presentation, Trash2, Upload } from '../../components/icons.tsx';
import { KindIcon, MoreMenu } from '../../components/platformUi.tsx';
import { useToast } from '../../components/Toast.tsx';
import { Button, Card, EmptyState, Field, Input, Modal, PageHeader, Spinner } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { formatDate } from '../../lib/format.ts';

interface Deb {
  id: string;
  name: string;
  hint: string | null;
  pkg: string | null;
  version: string | null;
  fileName: string;
  size: number;
  sha256: string;
  createdAt: string;
}

const mb = (n: number) => `${Math.max(1, Math.round(n / 1048576))} MB`;

/**
 * Platform yöneticisi: doğrulanmış tahta programları. Platform .deb dosyasını kendisi denetler (kaynağı, betikleri,
 * Pardus'ta kurulumu) ve buraya koyar; okullar Akıllı tahtalar › Kurulumlar'da bunları doğrudan kurar. Platform
 * okulların kurulumlarını görmez.
 */
export function BoardDebsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const key = ['platform', 'board-debs'];
  const list = useQuery({ queryKey: key, queryFn: () => api<Deb[]>('/api/platform/board-debs') });
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [hint, setHint] = useState('');
  const [pkg, setPkg] = useState('');
  const [version, setVersion] = useState('');
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const ok = file && name.trim().length >= 2 && BOARD_PACKAGE_RE.test(pkg.trim().toLowerCase());

  const add = async () => {
    if (!file || !ok) return;
    if (file.size > BOARD_DEB_MAX_MB * 1048576) return setError(`Dosya en çok ${BOARD_DEB_MAX_MB} MB olabilir.`);
    setError(null);
    const form = new FormData();
    form.append('file', file);
    const q = new URLSearchParams({ name: name.trim(), hint: hint.trim(), pkg: pkg.trim().toLowerCase(), version: version.trim() });
    setPercent(0);
    try {
      await api(`/api/platform/board-debs?${q}`, { method: 'POST', form, onProgress: (p) => setPercent(p.phase === 'upload' ? p.percent : 100) });
      toast.success(`${name.trim()} listeye eklendi.`);
      setFile(null);
      setName('');
      setHint('');
      setPkg('');
      setVersion('');
      setAdding(false);
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      setError(errorText(e, 'Yüklenemedi'));
    } finally {
      setPercent(null);
    }
  };
  const remove = async (d: Deb) => {
    const ok = await confirm({
      title: `“${d.name}” listeden kaldırılsın mı?`,
      message: 'Okullar bu programı artık listede görmez. Tahtalara kurulmuş olan kaldırılmaz; bekleyen kurulumlar yapılmaz.',
      confirmLabel: 'Kaldır',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await api(`/api/platform/board-debs/${d.id}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      toast.error(errorText(e, 'Kaldırılamadı'));
    }
  };
  const copySha = async (d: Deb) => {
    try {
      await navigator.clipboard.writeText(d.sha256);
      toast.success('SHA-256 kopyalandı.');
    } catch {
      toast.error('Kopyalanamadı.');
    }
  };
  const closeAdd = () => {
    if (percent !== null) return;
    setAdding(false);
    setError(null);
  };

  return (
    <div>
      <PageHeader
        title="Tahta programları"
        description="Denetlediğiniz .deb dosyaları. Okullar bunları Akıllı tahtalar › Kurulumlar'da kendi adıyla görür ve deneme kurulumu yapmadan kurar."
        actions={
          <Button icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>
            Program ekle
          </Button>
        }
      />
      {list.isLoading ? (
        <Spinner />
      ) : !list.data?.length ? (
        <Card>
          <EmptyState icon={<Presentation className="size-6" />} title="Listede program yok" description="Denetlediğiniz bir .deb dosyasını “Program ekle” ile ekleyin." />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {list.data.map((d) => (
            <Card key={d.id} className="flex flex-col gap-3 p-4">
              <div className="flex items-start gap-3">
                <KindIcon tone="blue">
                  <PackageIcon className="size-4" />
                </KindIcon>
                <div className="min-w-0 flex-1">
                  <div className="leading-snug font-bold break-words text-ink">{d.name}</div>
                  {d.hint && <div className="mt-0.5 text-xs text-slate-500">{d.hint}</div>}
                </div>
                {d.version && <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-xs font-bold text-ink dark:bg-white/10">{d.version}</span>}
                <MoreMenu
                  label={`${d.name}: diğer işlemler`}
                  items={[
                    { label: 'SHA-256 kopyala', icon: <Copy className="size-4" />, onClick: () => void copySha(d) },
                    { label: 'Listeden kaldır', icon: <Trash2 className="size-4" />, onClick: () => void remove(d), danger: true },
                  ]}
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <Box label="Paket" value={d.pkg ?? '—'} mono />
                <Box label="Boyut" value={mb(d.size)} />
                <Box label="Eklendi" value={formatDate(d.createdAt.slice(0, 10))} />
              </div>
              <div className="mt-auto flex items-center gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-white/10">
                <span className="truncate font-mono" title={`${d.fileName} · SHA-256 ${d.sha256}`}>
                  SHA-256 {d.sha256.slice(0, 8)}…{d.sha256.slice(-6)}
                </span>
                <button type="button" onClick={() => void copySha(d)} className="ml-auto shrink-0 font-semibold text-brand-700 hover:underline dark:text-brand-300">
                  Kopyala
                </button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={adding}
        onClose={closeAdd}
        title="Program ekle"
        description="Yalnızca kaynağını bildiğiniz, Pardus ETAP tahtada denediğiniz dosyaları ekleyin. Dosya bütün okulların tahtalarında tam yetkiyle kurulabilir."
        footer={
          <>
            <Button variant="secondary" disabled={percent !== null} onClick={closeAdd}>
              Vazgeç
            </Button>
            <Button loading={percent !== null} disabled={!ok || percent !== null} onClick={() => void add()}>
              {percent !== null ? `Yükleniyor… %${percent}` : 'Listeye ekle'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <input ref={input} type="file" accept=".deb,application/vnd.debian.binary-package" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <div className="flex items-center gap-3">
            <Button size="sm" variant="secondary" icon={<Upload className="size-4" />} onClick={() => input.current?.click()}>
              {file ? 'Başka dosya seç' : 'Dosya seç'}
            </Button>
            <span className="min-w-0 truncate text-sm">{file ? `${file.name} · ${mb(file.size)}` : <span className="text-slate-500 dark:text-slate-400">{`En çok ${BOARD_DEB_MAX_MB} MB`}</span>}</span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Programın adı">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Ör. Zoom" />}</Field>
            <Field label="Kısa açıklama">{(id) => <Input id={id} value={hint} onChange={(e) => setHint(e.target.value)} maxLength={120} placeholder="Ör. Görüntülü görüşme" />}</Field>
            <Field label="Paket adı" help="Dosyadaki adı (dpkg-deb -f dosya.deb Package).">
              {(id) => <Input id={id} value={pkg} onChange={(e) => setPkg(e.target.value)} maxLength={63} spellCheck={false} placeholder="Ör. zoom" />}
            </Field>
            <Field label="Sürüm">{(id) => <Input id={id} value={version} onChange={(e) => setVersion(e.target.value)} maxLength={60} placeholder="Ör. 6.2.0" />}</Field>
          </div>
          {error && <p className="text-sm font-medium text-red-600 dark:text-red-400">{error}</p>}
        </div>
      </Modal>
    </div>
  );
}

function Box({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0 rounded-2xl bg-slate-100/70 px-2.5 py-2 dark:bg-white/5">
      <div className="text-[11px] font-semibold text-slate-500">{label}</div>
      <div className={clsx('truncate text-sm font-bold text-ink', mono && 'font-mono text-xs')} title={value}>
        {value}
      </div>
    </div>
  );
}
