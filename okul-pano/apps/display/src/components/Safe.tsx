import { Component, useEffect, type ErrorInfo, type ReactNode } from 'react';

type Props = {
  children: ReactNode;
  /** Bölüm bozulursa yerinde kalan boş kutu (düzen kaymasın); verilmezse hiçbir şey çizilmez */
  fallback?: ReactNode;
  /** Değişince (ör. sonraki slayt) yeniden denenir */
  resetKey?: string;
};
type State = { failed: boolean; key: string | undefined };

/**
 * Panoda hata kartı gösterilmez (TV'de düğmeye basan yoktur): bozulan slayt ya da kart yalnızca kendi alanında boş
 * kalır, üst bar, sütunlar ve kayan yazı çalışmaya devam eder (kullanıcı kararı, 8 Aralık 2026).
 */
export class Safe extends Component<Props, State> {
  override state: State = { failed: false, key: this.props.resetKey };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.key ? { key: props.resetKey, failed: false } : null;
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('[pano] Bölüm hatası:', error, info.componentStack);
  }

  override render() {
    return this.state.failed ? (this.props.fallback ?? null) : this.props.children;
  }
}

const RESTART_SEC = 15;

function Restarting() {
  useEffect(() => {
    const t = setTimeout(() => location.reload(), RESTART_SEC * 1000);
    return () => clearTimeout(t);
  }, []);
  return <div className="pano-restart">Pano yeniden başlatılıyor…</div>;
}

/** Panonun tamamı çökerse 15 saniye sonra kendiliğinden yeniden yüklenir */
export class RootSafe extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('[pano] Beklenmeyen hata, yeniden yüklenecek:', error, info.componentStack);
  }

  override render() {
    return this.state.failed ? <Restarting /> : this.props.children;
  }
}
