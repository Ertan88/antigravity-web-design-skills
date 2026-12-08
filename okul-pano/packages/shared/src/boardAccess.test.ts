import { describe, expect, it } from 'vitest';
import { boardAccess, extendUntil, faultCause, type BoardAccessInput } from './boardAccess.ts';
import { parseClock } from './time.ts';

const periods = [
  { no: 1, start: '08:30', end: '09:10' },
  { no: 2, start: '09:20', end: '10:00' },
  { no: 3, start: '10:10', end: '10:50' },
  { no: 4, start: '11:30', end: '12:10' },
];

const base = (at: string, over: Partial<BoardAccessInput> = {}): BoardAccessInput => ({
  secondsOfDay: parseClock(at),
  periods,
  board: { shared: false, breakExempt: false },
  actor: { admin: false, teacherId: 't-ayse' },
  lessonTeacherIds: ['t-ayse'],
  coverTeacherIds: [],
  dutyTeacherIds: ['t-nobet'],
  ...over,
});

describe('tahta: kim açar', () => {
  it('derste dersin öğretmeni açar, ders bitişine kadar', () => {
    expect(boardAccess(base('09:30'))).toMatchObject({ allowed: true, as: 'lesson', until: '10:00', periodNo: 2, phase: 'lesson' });
  });

  it('dersi olmayan öğretmen açamaz; görevlendirilen ve nöbetçi açar', () => {
    const other = { admin: false, teacherId: 't-baska' };
    expect(boardAccess(base('09:30', { actor: other }))).toMatchObject({ allowed: false, phase: 'lesson' });
    expect(boardAccess(base('09:30', { actor: other, coverTeacherIds: ['t-baska'] }))).toMatchObject({ allowed: true, as: 'cover' });
    expect(boardAccess(base('09:30', { actor: { admin: false, teacherId: 't-nobet' } }))).toMatchObject({ allowed: true, as: 'duty' });
  });

  it('teneffüste öğretmen, nöbetçi ve idare açar; sıradaki ders bitince kilitlenir', () => {
    expect(boardAccess(base('10:05'))).toMatchObject({ allowed: true, as: 'teacher', phase: 'break', until: '10:50' });
    expect(boardAccess(base('10:05', { actor: { admin: false, teacherId: 't-nobet' } }))).toMatchObject({ allowed: true, until: '10:50' });
    expect(boardAccess(base('10:05', { actor: { admin: true, teacherId: null } }))).toMatchObject({ allowed: true, as: 'admin', until: '10:50' });
  });

  it('öğle arasında ve dersten önce sıradaki ders bitene kadar; tatilde okulun süresi; öğretmen olmayan açamaz', () => {
    expect(boardAccess(base('11:00'))).toMatchObject({ allowed: true, phase: 'lunch', until: '12:10' });
    expect(boardAccess(base('08:00'))).toMatchObject({ allowed: true, phase: 'before', until: '09:10' });
    expect(boardAccess(base('10:00', { periods: [] }))).toMatchObject({ allowed: true, phase: 'off', until: '10:30' });
    expect(boardAccess(base('11:00', { actor: { admin: false, teacherId: null } }))).toMatchObject({ allowed: false, phase: 'lunch' });
    expect(boardAccess(base('13:00', { actor: { admin: false, teacherId: null } }))).toMatchObject({ allowed: false, phase: 'after', nextOpen: null });
  });

  it('ortak derslikte derste bütün öğretmenler açar; teneffüste de açar', () => {
    const shared = { board: { shared: true, breakExempt: false }, actor: { admin: false, teacherId: 't-baska' }, lessonTeacherIds: [] };
    expect(boardAccess(base('09:30', shared))).toMatchObject({ allowed: true, as: 'shared' });
    expect(boardAccess(base('10:05', shared))).toMatchObject({ allowed: true, phase: 'break' });
  });

  it('teneffüste açık istisnası: gün içinde açılır ve gün sonuna kadar açık kalır', () => {
    const exempt = { board: { shared: false, breakExempt: true } };
    expect(boardAccess(base('10:05', exempt))).toMatchObject({ allowed: true, as: 'lesson', until: '12:10' });
    expect(boardAccess(base('13:00', exempt))).toMatchObject({ allowed: true, phase: 'after', until: '13:30' });
  });

  it('okul ayarı "bütün öğretmenler": derste her öğretmen karekodla açar', () => {
    const other = { actor: { admin: false, teacherId: 't-baska' }, anyTeacher: true };
    expect(boardAccess(base('09:30', other))).toMatchObject({ allowed: true, as: 'teacher', until: '10:00' });
    // Dersin öğretmeni yine "lesson" olarak kaydedilir
    expect(boardAccess(base('09:30', { anyTeacher: true }))).toMatchObject({ allowed: true, as: 'lesson' });
    expect(boardAccess(base('09:30', { actor: { admin: false, teacherId: null }, anyTeacher: true }))).toMatchObject({ allowed: false });
  });

  it('öğretmen olmayan hesap (kadroda yok) derste de açamaz', () => {
    expect(boardAccess(base('09:30', { actor: { admin: false, teacherId: null } }))).toMatchObject({ allowed: false });
  });

  it('uzatma 2 dakika, dersin bitişinden en çok 10 dakika sonrasına kadar', () => {
    expect(extendUntil('10:00', '10:00')).toBe('10:02');
    expect(extendUntil('10:09', '10:00')).toBe('10:10');
    expect(extendUntil('10:10', '10:00')).toBe('10:10');
  });

  it('dersler bitince öğretmen ve idare açar; okulun belirlediği süre sonra kilitlenir', () => {
    expect(boardAccess(base('13:00', { actor: { admin: false, teacherId: 't-baska' } }))).toMatchObject({ allowed: true, as: 'teacher', phase: 'after', until: '13:30' });
    expect(boardAccess(base('13:00', { actor: { admin: true, teacherId: null }, afterHoursMin: 90 }))).toMatchObject({ allowed: true, as: 'admin', until: '14:30' });
    // Teneffüste öğretmen yine açamaz
    expect(boardAccess(base('10:05', { actor: { admin: false, teacherId: 't-baska' } }))).toMatchObject({ allowed: true, phase: 'break', until: '10:50' });
  });
});

describe('faultCause', () => {
  const ok = { touch: 1, displays: 1, audio: 1, muted: false, latencyMs: 80, diskFreePct: 40, clockOffsetSec: 2, uptimeSec: 3600 };
  it('dokunmatik çerçeve görünmüyorsa donanım', () => {
    expect(faultCause('pen', { ...ok, touch: 0 })).toEqual({ text: expect.stringContaining('dokunmatik çerçeveyi görmüyor'), hardware: true });
    expect(faultCause('pen', ok).hardware).toBe(false);
  });
  it('ses kapalıysa söyler', () => {
    expect(faultCause('sound', { ...ok, muted: true }).text).toContain('sesi kapalı');
    expect(faultCause('sound', { ...ok, audio: 0 }).hardware).toBe(true);
  });
  it('disk ve saat uyarıları eklenir', () => {
    const r = faultCause('other', { ...ok, diskFreePct: 2, clockOffsetSec: -600 });
    expect(r.text).toContain('%2 boş');
    expect(r.text).toContain('10 dakika kaymış');
  });
  it('bilinmeyen değer donanım arızası sayılmaz', () => {
    expect(faultCause('display', { ...ok, displays: null }).hardware).toBe(false);
  });
});
