/** Son açılan tahta (bu oturumda): "Okut" düğmesine basılı tutunca kilitleme kısayolu */
let last: { id: string; name: string } | null = null;

export const rememberBoard = (b: { id: string; name: string } | null) => {
  last = b;
};
export const lastBoard = () => last;

/** Son okutmanın sonucu: kontrol ekranı internetsiz kodu ya da açılmama nedenini gösterir (yalnızca bir kez) */
import type { UnlockResult } from './boards.tsx';
let lastResult: UnlockResult | null = null;
export const setLastResult = (r: UnlockResult | null) => {
  lastResult = r;
};
export const takeLastResult = (boardId: string) => {
  const r = lastResult && lastResult.boardId === boardId ? lastResult : null;
  lastResult = null;
  return r;
};
