import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { confirm } from '../../components/confirm.tsx';
import { Mail, MailCheck, Trash2 } from '../../components/icons.tsx';
import { useToast } from '../../components/Toast.tsx';
import { Alert, Button, Card, Field, Input, PageHeader, PasswordInput } from '../../components/ui.tsx';
import { KindIcon, MoreMenu } from '../../components/platformUi.tsx';
import { api } from '../../lib/api.ts';
import { formatDateTime } from '../../lib/format.ts';

export interface MailView {
  source: 'env' | 'panel' | null;
  envConfigured: boolean;
  keyMask: string | null;
  from: string | null;
  broken: boolean;
  updatedAt: string | null;
}

/** E-posta gönderiminin durumu (Genel Bakış'taki Durum kartı da kullanır) */
export function mailState(d: MailView): { tone: 'green' | 'amber' | 'red'; short: string; title: string; detail: string } {
  if (d.broken) return { tone: 'red', short: 'Anahtar çözülemedi', title: 'Gönderim çalışmıyor', detail: 'Kayıtlı anahtar çözülemedi. API anahtarını yeniden girip kaydedin.' };
  if (d.source === 'env') return { tone: 'green', short: 'Ayarlı', title: 'Gönderim ayarlı', detail: 'Kaynak: sunucunun ortam değişkenleri' };
  if (d.source === 'panel') return { tone: 'green', short: 'Ayarlı', title: 'Gönderim ayarlı', detail: `Kaynak: panelden girilen anahtar (${d.keyMask})` };
  return { tone: 'amber', short: 'Ayarlı değil', title: 'E-posta gönderilmiyor', detail: 'Brevo API anahtarı ve gönderen adresi girilince gönderim başlar.' };
}

/**
 * Platform yöneticisi: e-posta gönderim ayarı. Sunucuya erişmeden (ör. Render) Brevo API anahtarı ve gönderen adresi
 * buradan girilir. Anahtar şifreli saklanır, kaydedildikten sonra yalnızca son 4 hanesi görünür.
 */
export function MailSettingsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['platform', 'mail'], queryFn: () => api<MailView>('/api/platform/mail') });
  const [key, setKey] = useState('');
  const [fromName, setFromName] = useState('Okulyayın');
  const [fromEmail, setFromEmail] = useState('');

  useEffect(() => {
    const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(q.data?.from ?? '');
    if (m) {
      setFromName(m[1]!.trim());
      setFromEmail(m[2]!.trim());
    }
  }, [q.data?.from]);

  const from = `${fromName.trim() || 'Okulyayın'} <${fromEmail.trim()}>`;
  const body = () => ({ from, ...(key.trim() ? { brevoApiKey: key.trim() } : {}) });
  const save = useMutation({
    mutationFn: () => api<MailView>('/api/platform/mail', { method: 'PUT', body: body() }),
    onSuccess: (data) => {
      qc.setQueryData(['platform', 'mail'], data);
      setKey('');
      toast.success('E-posta ayarı kaydedildi');
    },
    onError: (e) => toast.error(e.message),
  });
  const test = useMutation({
    mutationFn: () => api<{ to: string }>('/api/platform/mail/test', { method: 'POST', body: body() }),
    onSuccess: (r) => toast.success(`Deneme e-postası ${r.to} adresine gönderildi. Gelen kutusuna ve istenmeyen klasörüne bakın.`),
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: () => api('/api/platform/mail', { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['platform', 'mail'] });
      setFromEmail('');
      toast.success('E-posta ayarı silindi');
    },
    onError: (e) => toast.error(e.message),
  });

  const d = q.data;
  const hasKey = Boolean(d?.keyMask);
  const emailOk = /.+@.+\..+/.test(fromEmail.trim());
  const canSend = emailOk && (hasKey || key.trim().length > 10);

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="E-posta ayarları"
        description="Doğrulama kodları, davetler ve şifre yenileme e-postaları bu ayarla gönderilir. Sunucuya erişmeden buradan girilir; anahtar şifreli saklanır."
      />

      {/* Durum kartı (5A): durum, kaynak, son değişiklik; deneme e-postası ve silme burada */}
      {d && (
        <Card className="mb-5 flex flex-wrap items-center gap-3 p-5">
          <KindIcon tone={mailState(d).tone === 'green' ? 'green' : mailState(d).tone === 'red' ? 'red' : 'amber'}>
            {mailState(d).tone === 'green' ? <MailCheck className="size-5" /> : <Mail className="size-5" />}
          </KindIcon>
          <div className="min-w-0 flex-1 basis-56">
            <div className="font-bold text-ink">{mailState(d).title}</div>
            <div className="text-xs text-slate-500">
              {mailState(d).detail}
              {d.updatedAt && ` · Son değişiklik ${formatDateTime(d.updatedAt)}`}
            </div>
          </div>
          <Button variant="secondary" size="sm" icon={<MailCheck className="size-4" />} loading={test.isPending} disabled={!canSend} onClick={() => test.mutate()}>
            Deneme e-postası gönder
          </Button>
          {d.source === 'panel' && (
            <MoreMenu
              label="E-posta ayarı: diğer işlemler"
              items={[
                {
                  label: 'Ayarı sil',
                  icon: <Trash2 className="size-4" />,
                  danger: true,
                  onClick: async () => {
                    if (await confirm({ title: 'E-posta ayarı silinsin mi?', message: 'Doğrulama kodları ve davetler gönderilmez; hesaplar yetkilinin onayıyla açılır.', confirmLabel: 'Sil', tone: 'danger' })) remove.mutate();
                  },
                },
              ]}
            />
          )}
        </Card>
      )}

      <Card className="p-6">
        {d?.envConfigured && (
          <div className="mb-5">
            <Alert tone="blue">Sunucuda e-posta ortam değişkenleri tanımlı; onlar geçerlidir. Buradaki ayar yalnızca ortam değişkenleri kaldırılırsa kullanılır.</Alert>
          </div>
        )}
        <div className="grid gap-4">
          <Field
            label="Brevo API anahtarı"
            help={
              hasKey
                ? `Kayıtlı anahtar ${d!.keyMask}. Değiştirmek istemiyorsanız boş bırakın.`
                : 'Brevo → sağ üstte hesap adı → SMTP & API → API Keys → “Generate a new API key”. “xkeysib-” ile başlar.'
            }
          >
            {(id) => <PasswordInput id={id} value={key} onChange={(e) => setKey(e.target.value)} placeholder={hasKey ? d!.keyMask! : 'xkeysib-…'} autoComplete="off" />}
          </Field>
          <div className="grid gap-4 sm:grid-cols-[1fr_1.4fr]">
            <Field label="Gönderen adı" help="E-postada “Kimden” olarak görünür">
              {(id) => <Input id={id} value={fromName} onChange={(e) => setFromName(e.target.value)} maxLength={60} />}
            </Field>
            <Field label="Gönderen e-posta" help="Brevo’da Senders bölümünde doğruladığınız adres">
              {(id) => <Input id={id} type="email" value={fromEmail} onChange={(e) => setFromEmail(e.target.value)} placeholder="ornek@gmail.com" invalid={Boolean(fromEmail) && !emailOk} />}
            </Field>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-2">
          <Button icon={<Mail className="size-4" />} loading={save.isPending} disabled={!canSend} onClick={() => save.mutate()}>
            Kaydet
          </Button>
        </div>
      </Card>

      <details className="mt-5 rounded-3xl bg-surface p-5 text-sm text-slate-600 ring-1 ring-slate-200/70 dark:ring-white/10">
        <summary className="cursor-pointer font-bold text-ink">Kendi alan adınız yoksa</summary>
        <p className="mt-2">
          Gönderen olarak Gmail adresi kullanılabilir; Brevo bu adrese bir onay e-postası gönderir. Ancak Gmail adresiyle başka bir sunucudan giden e-postalar
          bazı okullarda <strong>istenmeyen</strong> klasörüne düşebilir. Kalıcı çözüm, bir alan adı (ör. okulyayin.com) alıp Brevo’da doğrulamaktır; o zaman
          gönderen “bildirim@alanadınız” olur.
        </p>
      </details>
    </div>
  );
}
