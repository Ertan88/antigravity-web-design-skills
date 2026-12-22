import { useAuth } from '../lib/auth.tsx';
import { LockScreen } from './LockScreen.tsx';

/** Çalışırken kilitlenme: açık sayfa yerinde kalır, üstüne kilit ekranı gelir */
export function IdleLock() {
  const { me, lockedName } = useAuth();
  return me && lockedName !== null ? <LockScreen name={lockedName} /> : null;
}
