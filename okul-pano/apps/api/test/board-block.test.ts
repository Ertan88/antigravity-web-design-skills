import { describe, expect, it } from 'vitest';
import { accessFor, type BoardDay, type Board } from '../src/lib/boards.ts';

// 9-10. ders blok (arada teneffüs yok), 11. ders ayrı
const periods = [
  { no: 9, start: '15:20', end: '16:00' },
  { no: 10, start: '16:00', end: '16:40', block: true },
  { no: 11, start: '16:50', end: '17:30' },
];
const sec = (hm: string) => Number(hm.slice(0, 2)) * 3600 + Number(hm.slice(3)) * 60;
const day = (at: string, lessons: [number, string][]): BoardDay =>
  ({
    date: '2026-12-02',
    secondsOfDay: sec(at),
    periods,
    lessons: new Map(lessons.map(([no, t]) => [no, { teacherIds: [t], subject: 'Matematik' }])),
    covers: new Map(),
    dutyTeacherIds: [],
    duty: [],
    dutyAll: [],
    lunchThresholdMin: 30,
    afterHoursMin: 30,
    staff: new Map(),
  }) as unknown as BoardDay;
const board = { kind: 'class', classGroupId: 'c1', breakExempt: false } as unknown as Board;

describe('blok derste tahta', () => {
  it('bloğun iki dersini de veren öğretmen açınca tahta bloğun sonuna kadar açık kalır', () => {
    const a = accessFor(day('15:30', [[9, 'A'], [10, 'A'], [11, 'B']]), board, { admin: false, teacherId: 'A' });
    expect(a).toMatchObject({ allowed: true, as: 'lesson', until: '16:40' });
  });

  it('blokta öğretmen değişiyorsa kendi dersinin sonunda kilitlenir; idare de dersin sonuna kadar açar', () => {
    const d = day('15:30', [[9, 'A'], [10, 'B']]);
    expect(accessFor(d, board, { admin: false, teacherId: 'A' })).toMatchObject({ allowed: true, until: '16:00' });
    expect(accessFor(d, board, { admin: true, teacherId: null })).toMatchObject({ allowed: true, as: 'admin', until: '16:00' });
  });

  it('bloğun ikinci dersinde açılınca bloğun sonuna kadar', () => {
    expect(accessFor(day('16:10', [[9, 'A'], [10, 'A']]), board, { admin: false, teacherId: 'A' })).toMatchObject({ until: '16:40' });
  });
});
