import { academicYearOf, zonedParts } from '@okulpano/shared';
import { and, eq, gte, inArray, lt, lte } from 'drizzle-orm';
import type { AppDeps } from '../context.ts';
import type { DB } from '../db/client.ts';
import { boards, boardUsageDays, schools } from '../db/schema.ts';
import { activeExam, boardDay, periodNow, type Board } from './boards.ts';

/*
 * Akıllı tahta kullanım raporu: kişi bilgisi içermeyen günlük özet (öğretim yılı boyunca saklanır). Kimin açtığını
 * gösteren kayıtlar (board_events) 30 günde silinir; rapor bu özetten hesaplanır.
 */

type School = typeof schools.$inferSelect;

async function upsertDay(db: DB, board: Pick<Board, 'id' | 'schoolId'>, date: string, weekday: number, change: (row: { periods: Record<string, { lesson: number; open: number }>; opens: number }) => void) {
  const [row] = await db.select().from(boardUsageDays).where(and(eq(boardUsageDays.boardId, board.id), eq(boardUsageDays.date, date)));
  const cur = { periods: { ...(row?.periods ?? {}) }, opens: row?.opens ?? 0 };
  change(cur);
  if (row) await db.update(boardUsageDays).set(cur).where(eq(boardUsageDays.id, row.id));
  else await db.insert(boardUsageDays).values({ schoolId: board.schoolId, boardId: board.id, date, weekday, ...cur }).onConflictDoNothing();
}

/** Tahta açıldı: günün açılma sayısı bir artar */
export async function recordBoardOpen(db: DB, board: Pick<Board, 'id' | 'schoolId'>, timezone: string, now = new Date()) {
  const z = zonedParts(now, timezone);
  await upsertDay(db, board, z.isoDate, z.weekday, (r) => {
    r.opens += 1;
  });
}

const lastRun = new Map<string, string>();

/**
 * Dakikada bir: ders saatindeki her tahta için o dersin ders dakikası, tahta açıksa (ya da sınav sayacı sürüyorsa)
 * açık dakikası bir artar. Okulun genel zili kullanılır (sınıfa özel zil yaklaşık sayılır).
 */
export async function runBoardUsage(deps: Pick<AppDeps, 'db'>, now = new Date()): Promise<number> {
  const { db } = deps;
  const all = await db.select().from(boards);
  const paired = all.filter((b) => b.tokenHash && !b.needsSetup);
  if (!paired.length) return 0;
  const schoolRows = await db.select().from(schools).where(inArray(schools.id, [...new Set(paired.map((b) => b.schoolId))]));
  let counted = 0;
  for (const school of schoolRows as School[]) {
    const z = zonedParts(now, school.timezone);
    const minuteKey = `${z.isoDate}T${z.hour}:${z.minute}`;
    // Aynı dakika iki kez sayılmaz (yeniden başlatma, iki kez çalışma)
    if (lastRun.get(school.id) === minuteKey) continue;
    lastRun.set(school.id, minuteKey);
    const mine = paired.filter((b) => b.schoolId === school.id);
    const day = await boardDay(db, school, { ...mine[0]!, classGroupId: null, floor: null, kind: 'class' }, now);
    const p = periodNow(day);
    if (!p) continue;
    for (const b of mine) {
      const open = Boolean((b.unlockedUntil && b.unlockedUntil > now) || activeExam(b, now));
      await upsertDay(db, b, z.isoDate, z.weekday, (r) => {
        const cur = r.periods[String(p.no)] ?? { lesson: 0, open: 0 };
        r.periods[String(p.no)] = { lesson: cur.lesson + 1, open: cur.open + (open ? 1 : 0) };
      });
      counted++;
    }
  }
  return counted;
}

/** Öğretim yılı başlamadan önceki özetler silinir (1 Eylül) */
export async function runBoardUsageRetention(deps: Pick<AppDeps, 'db'>, today = new Date()) {
  const iso = today.toISOString().slice(0, 10);
  const start = `${academicYearOf(iso)}-09-01`;
  await deps.db.delete(boardUsageDays).where(lt(boardUsageDays.date, start));
}

export interface BoardUsageReport {
  from: string;
  to: string;
  /** Bütün tahtalar: derslerin yüzde kaçında açık */
  openShare: number | null;
  opens: number;
  boards: { id: string; name: string; lessonMin: number; openMin: number; share: number | null; opens: number }[];
  /** Hafta günü (1-5) × ders saati: açık / ders dakikası oranı */
  heat: { weekday: number; periodNo: number; share: number | null }[];
  periods: number[];
}

export async function boardUsageReport(db: DB, schoolId: string, from: string, to: string): Promise<BoardUsageReport> {
  const rows = await db.select().from(boardUsageDays).where(and(eq(boardUsageDays.schoolId, schoolId), gte(boardUsageDays.date, from), lte(boardUsageDays.date, to)));
  const list = await db.select({ id: boards.id, name: boards.name }).from(boards).where(eq(boards.schoolId, schoolId));
  const per = new Map(list.map((b) => [b.id, { id: b.id, name: b.name, lessonMin: 0, openMin: 0, opens: 0 }]));
  const heat = new Map<string, { lesson: number; open: number }>();
  const periodNos = new Set<number>();
  for (const r of rows) {
    const b = per.get(r.boardId);
    if (!b) continue;
    b.opens += r.opens;
    for (const [no, v] of Object.entries(r.periods)) {
      b.lessonMin += v.lesson;
      b.openMin += v.open;
      periodNos.add(Number(no));
      const k = `${r.weekday}:${no}`;
      const h = heat.get(k) ?? { lesson: 0, open: 0 };
      heat.set(k, { lesson: h.lesson + v.lesson, open: h.open + v.open });
    }
  }
  const share = (open: number, lesson: number) => (lesson ? Math.round((open / lesson) * 100) : null);
  const boardsOut = [...per.values()].map((b) => ({ ...b, share: share(b.openMin, b.lessonMin) })).sort((a, b) => (b.share ?? -1) - (a.share ?? -1) || a.name.localeCompare(b.name, 'tr'));
  const totalLesson = boardsOut.reduce((n, b) => n + b.lessonMin, 0);
  const totalOpen = boardsOut.reduce((n, b) => n + b.openMin, 0);
  const periods = [...periodNos].sort((a, b) => a - b);
  return {
    from,
    to,
    openShare: share(totalOpen, totalLesson),
    opens: boardsOut.reduce((n, b) => n + b.opens, 0),
    boards: boardsOut,
    heat: [1, 2, 3, 4, 5].flatMap((weekday) => periods.map((periodNo) => {
      const h = heat.get(`${weekday}:${periodNo}`);
      return { weekday, periodNo, share: h ? share(h.open, h.lesson) : null };
    })),
    periods,
  };
}
