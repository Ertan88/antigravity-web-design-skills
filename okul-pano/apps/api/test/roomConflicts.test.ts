import { describe, expect, it } from 'vitest';
import { lessonFor, roomCandidates, roomConflicts } from '../src/lib/boards.ts';

// Uydurma veri: atölyeyi 9-B ve 11-B kullanır; Salı 3-4. derste ikisinin de atölye dersi var
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const names = new Map([
  [A, '9-B'],
  [B, '11-B'],
]);
const rows = [
  { weekday: 2, periodNo: 3, classGroupId: A, teacherId: 't1', subject: 'Bilgisayar Donanımı' },
  { weekday: 2, periodNo: 4, classGroupId: A, teacherId: 't1', subject: 'Bilgisayar Donanımı' },
  { weekday: 2, periodNo: 3, classGroupId: B, teacherId: 't2', subject: 'Web Programcılığı' },
  { weekday: 2, periodNo: 4, classGroupId: B, teacherId: 't2', subject: 'Web Programcılığı' },
  { weekday: 2, periodNo: 5, classGroupId: B, teacherId: 't2', subject: 'Web Programcılığı' },
  { weekday: 3, periodNo: 1, classGroupId: A, teacherId: 't3', subject: 'Matematik' },
];
const board = { roomClassIds: [A, B], roomSubjects: ['Bilgisayar Donanımı', 'Web Programcılığı'], roomSlots: null };

describe('atölye çakışmaları', () => {
  it('arka arkaya aynı sınıfların çakıştığı dersler tek satırdır; seçilmemiş', () => {
    const c = roomConflicts(rows, board, names);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ weekday: 2, periods: [3, 4], chosen: null });
    expect(c[0]!.options.map((o) => o.className)).toEqual(['9-B', '11-B']);
  });

  it('seçilen sınıf kaydedilir; atölyede olmayan sınıf seçimi sayılmaz', () => {
    expect(roomConflicts(rows, { ...board, roomSlots: { '2-3': B, '2-4': B } }, names)[0]).toMatchObject({ periods: [3, 4], chosen: B });
    expect(roomConflicts(rows, { ...board, roomSlots: { '2-3': 'baska' } }, names)[0]!.chosen).toBeNull();
  });

  it('art arda saatlerde ders ya da öğretmen değişirse ayrı satırdır', () => {
    const r2 = rows.map((r) => (r.classGroupId === B && r.periodNo === 4 ? { ...r, teacherId: 't4' } : r));
    expect(roomConflicts(r2, board, names).map((c) => c.periods)).toEqual([[3], [4]]);
  });

  it('seçilen dersler dışındaki ders çakışma sayılmaz', () => {
    expect(roomCandidates(rows, board, names, 3).size).toBe(0);
  });

  it('çakışmada öğretmenin kendi dersi bulunur', () => {
    const l = { teacherIds: ['t1', 't2'], subject: 'x', options: [...roomCandidates(rows, board, names, 2).get('2-3')!.values()] };
    expect(lessonFor(l, 't2')).toMatchObject({ classGroupId: B, subject: 'Web Programcılığı' });
    expect(lessonFor(l, 't9')).toBe(l);
  });
});
