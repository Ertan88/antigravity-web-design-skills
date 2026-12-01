import { randomBytes } from 'node:crypto';

/*
 * Telefondan tahtaya ekran yansıtma: okul ağında telefon ile tahta doğrudan bağlanamadığı için kareler sunucudan geçer.
 * Bellekte tutulur (yalnızca son kare); oturum 20 sn kare gelmezse ya da 1 saat dolunca biter. Tek sunucu varsayımı.
 */

interface Session {
  key: string;
  boardId: string;
  by: string;
  frame: Buffer | null;
  seq: number;
  lastFrame: number;
  started: number;
  waiters: Set<() => void>;
}

const IDLE_MS = 20_000;
const MAX_MS = 60 * 60_000;
const byKey = new Map<string, Session>();
const byBoard = new Map<string, Session>();

const expired = (s: Session, now = Date.now()) => now - s.lastFrame > IDLE_MS || now - s.started > MAX_MS;

function end(s: Session) {
  byKey.delete(s.key);
  if (byBoard.get(s.boardId) === s) byBoard.delete(s.boardId);
  for (const w of s.waiters) w();
  s.waiters.clear();
}

/** Yeni yansıtma (tahtada önceki varsa biter) */
export function startMirror(boardId: string, by: string): string {
  const old = byBoard.get(boardId);
  if (old) end(old);
  const s: Session = { key: randomBytes(24).toString('base64url'), boardId, by, frame: null, seq: 0, lastFrame: Date.now(), started: Date.now(), waiters: new Set() };
  byKey.set(s.key, s);
  byBoard.set(boardId, s);
  return s.key;
}

/** Telefondan kare: oturum yoksa ya da bittiyse false (telefon yansıtmayı durdurur) */
export function pushFrame(key: string, frame: Buffer): boolean {
  const s = byKey.get(key);
  if (!s) return false;
  if (expired(s)) {
    end(s);
    return false;
  }
  s.frame = frame;
  s.seq += 1;
  s.lastFrame = Date.now();
  for (const w of s.waiters) w();
  s.waiters.clear();
  return true;
}

export function stopMirrorByKey(key: string): string | null {
  const s = byKey.get(key);
  if (!s) return null;
  end(s);
  return s.boardId;
}

export function stopBoardMirror(boardId: string): boolean {
  const s = byBoard.get(boardId);
  if (!s) return false;
  end(s);
  return true;
}

export function mirrorOf(boardId: string): { by: string } | null {
  const s = byBoard.get(boardId);
  if (!s) return null;
  if (expired(s)) {
    end(s);
    return null;
  }
  return { by: s.by };
}

/**
 * Tahta yeni kareyi bekler (uzun yoklama): `after`'dan yeni kare gelince döner, süre dolarsa "none",
 * yansıtma yoksa ya da bittiyse "ended".
 */
export async function waitFrame(boardId: string, after: number, timeoutMs: number): Promise<{ seq: number; frame: Buffer } | 'none' | 'ended'> {
  const s = byBoard.get(boardId);
  if (!s || expired(s)) {
    if (s) end(s);
    return 'ended';
  }
  if (s.frame && s.seq > after) return { seq: s.seq, frame: s.frame };
  await new Promise<void>((resolve) => {
    const t = setTimeout(done, timeoutMs);
    function done() {
      clearTimeout(t);
      s!.waiters.delete(done);
      resolve();
    }
    s.waiters.add(done);
  });
  if (byBoard.get(boardId) !== s) return 'ended';
  return s.frame && s.seq > after ? { seq: s.seq, frame: s.frame } : 'none';
}
