import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, LayoutDashboard, RefreshCw } from './icons.tsx';
import { Button, Card } from './ui.tsx';

const RELOAD_KEY = 'okulpano:chunk-reload';

/** Yeni sürüm yayımlanınca açık kalan sekme eski sayfa dosyasını bulamaz (dosya adları her sürümde değişir) */
export function isChunkError(err: unknown): boolean {
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Unable to preload CSS/i.test(text);
}

/**
 * Sayfa bir kez kendiliğinden yenilenir. Son yenilemeden bu yana 30 saniye geçmediyse yenilenmez (dosya gerçekten
 * yoksa sonsuz döngüye girilmesin); o zaman hata kartı görünür. Yenilendiyse true döner.
 */
export function reloadOnce(): boolean {
  let last = 0;
  try {
    last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
  } catch {
    // Saklama kapalıysa da bir kez yenilenir
  }
  if (Date.now() - last < 30_000) return false;
  try {
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // yok sayılır
  }
  location.reload();
  return true;
}

type Props = {
  children: ReactNode;
  /** Değişince (ör. başka sayfaya geçilince) hata kartı kalkar ve sayfa yeniden çizilir */
  resetKey?: string;
  /** Genel Bakış düğmesi; giriş ekranı gibi menüsüz yerlerde gösterilmez */
  home?: () => void;
};
type State = { error: unknown; key: string | undefined };

/**
 * Beklenmeyen bir hata panelin tamamını beyaz bırakmasın: yalnızca bozulan sayfanın yerinde kart görünür, menü ve
 * üst bar yerinde kalır (kullanıcı kararı A, 8 Aralık 2026).
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    // Başka sayfaya geçildi: önceki sayfanın hatası temizlenir
    if (props.resetKey !== state.key) return { key: props.resetKey, error: null };
    return null;
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    if (isChunkError(error) && reloadOnce()) return;
    console.error('[panel] Sayfa hatası:', error, info.componentStack);
  }

  override render() {
    if (!this.state.error) return this.props.children;
    const { home } = this.props;
    return (
      <Card className="mx-auto my-6 max-w-md">
        <div className="flex flex-col items-center px-6 py-10 text-center">
          <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-tile-rose text-tile-rose-ink">
            <AlertTriangle className="size-6" />
          </div>
          <h2 className="text-base font-semibold text-ink">Bu sayfa açılamadı</h2>
          <p className="mt-1 max-w-sm text-sm text-slate-500">Beklenmeyen bir hata oluştu. Sayfayı yenileyerek tekrar deneyebilirsiniz.</p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Button icon={<RefreshCw className="size-4" />} onClick={() => location.reload()}>
              Sayfayı yenile
            </Button>
            {home && (
              <Button variant="secondary" icon={<LayoutDashboard className="size-4" />} onClick={home}>
                Genel Bakış
              </Button>
            )}
          </div>
        </div>
      </Card>
    );
  }
}
