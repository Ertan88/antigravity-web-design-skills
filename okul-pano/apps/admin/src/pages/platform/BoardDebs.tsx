import { BOARD_DEB_MAX_MB, BOARD_PACKAGE_RE, errorText } from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Presentation, Upload } from '../../components/icons.tsx';
import { useToast } from '../../components/Toast.tsx';
import { Button, Card, DeleteButton, EmptyState, Field, Input, PageHeader, Spinner } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { formatDateTime } from '../../lib/format.ts';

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
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      setError(errorText(e, 'Yüklenemedi'));
    } finally {
      setPercent(null);
    }
  };
  const remove = async (d: Deb) => {
    try {
      await api(`/api/platform/board-debs/${d.id}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      toast.error(errorText(e, 'Kaldırılamadı'));
    }
  };

  return (
    <div>
      <PageHeader
        title="Tahta programları"
        description="Denetlediğiniz .deb dosyaları. Okullar bunları Akıllı tahtalar › Kurulumlar'da kendi adıyla görür ve deneme kurulumu yapmadan kurar."
      />
      <Card className="mb-5 space-y-4 p-5">
        <h2 className="text-base font-extrabold">Program ekle</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Yalnızca kaynağını bildiğiniz, Pardus ETAP tahtada denediğiniz dosyaları ekleyin. Dosya bütün okulların tahtalarında tam yetkiyle kurulabilir.
        </p>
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
        <Button loading={percent !== null} disabled={!ok || percent !== null} onClick={() => void add()}>
          {percent !== null ? `Yükleniyor… %${percent}` : 'Listeye ekle'}
        </Button>
      </Card>
      {list.isLoading ? (
        <Spinner />
      ) : !list.data?.length ? (
        <EmptyState icon={<Presentation className="size-6" />} title="Listede program yok" />
      ) : (
        <Card className="divide-y divide-slate-100 px-5 py-1 dark:divide-white/10">
          {list.data.map((d) => (
            <div key={d.id} className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-extrabold">
                  {d.name}
                  {d.version ? ` ${d.version}` : ''}
                </div>
                <div className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {[d.hint, d.pkg, d.fileName, mb(d.size), formatDateTime(d.createdAt)].filter(Boolean).join(' · ')}
                </div>
                <div className="truncate font-mono text-[11px] text-slate-400" title="SHA-256">
                  {d.sha256}
                </div>
              </div>
              <DeleteButton
                label={`${d.name} sil`}
                what={`“${d.name}”`}
                message="Okullar bu programı artık listede görmez. Tahtalara kurulmuş olan kaldırılmaz; bekleyen kurulumlar yapılmaz."
                onConfirm={() => void remove(d)}
              />
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
