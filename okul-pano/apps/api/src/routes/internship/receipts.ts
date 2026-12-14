import { MONTH_NAMES, monthSchema } from '@okulpano/shared';
import { and, eq, lt } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { audit, UUID_RE } from '../../context.ts';
import { internshipReceipts, memberships } from '../../db/schema.ts';
import { badRequest, forbidden, notFound, parse } from '../../lib/errors.ts';
import { notifyUsers } from '../../lib/push.ts';
import { addToInbox } from '../notifications.ts';
import { internStudents, isVp, roleOf, requireModule, settingsOf, today, userName } from './common.ts';
import type { Ctx } from './context.ts';

/*
 * Mesleki eğitim dekontları: ayda bir, öğrenci başına bir dosya (fotoğraf ya da PDF). İşletme dekontu koordinatör
 * öğretmene verir, öğretmen uygulamadan yükler; koordinatör müdür yardımcısına bildirim gider. Dekontta IBAN ve
 * ücret bulunduğu için (kişisel veri) yalnızca işletmenin koordinatörü ve koordinatör müdür yardımcısı görür, okul
 * müdürü ve alan şefi dahil başka kimse görmez. Dosya 30 gün sonra kendiliğinden silinir.
 */

export const RECEIPT_KEEP_DAYS = 30;
const RECEIPT_MAX_MB = 10;

/** Dosyanın gerçek türü (ilk baytlar): PDF, JPEG, PNG, WEBP */
function receiptType(b: Buffer): string | null {
  if (b.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

/** Süresi dolan dekontları siler (saatlik işte ve liste açılırken) */
export async function runReceiptRetention(deps: { db: Ctx['db'] }, now = new Date()) {
  await deps.db.delete(internshipReceipts).where(lt(internshipReceipts.expiresAt, now));
}

const monthText = (m: string) => `${MONTH_NAMES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

export function receiptsRoutes(app: FastifyInstance, ctx: Ctx) {
  const { deps, db, base, member } = ctx;

  /** Dekontu görebilir mi: işletmenin koordinatörü ya da koordinatör müdür yardımcısı */
  async function access(req: FastifyRequest) {
    requireModule(req);
    const r = await roleOf(deps, req);
    const vp = isVp(req) && !req.ctx.isSupport;
    if (!vp && !r.mine.size) throw forbidden('Dekontları işletmenin koordinatör öğretmeni ve koordinatör müdür yardımcısı görür.');
    return { vp, sees: (businessId: string | null) => vp || (Boolean(businessId) && r.mine.has(businessId!)) };
  }

  const purge = () => runReceiptRetention({ db });

  /** Ayın listesi: görebildiği öğrenciler ve dekont durumu (dosyanın kendisi değil) */
  app.get(`${base}/receipts`, member, async (req) => {
    const a = await access(req);
    await purge();
    const q = req.query as { month?: string };
    const month = q.month ? parse(monthSchema, q.month) : today(req).slice(0, 7);
    const list = (await internStudents(deps, req.ctx.schoolId)).filter((s) => a.sees(s.businessId));
    const rows = await db
      .select({ id: internshipReceipts.id, studentId: internshipReceipts.studentId, userId: internshipReceipts.userId, userName: internshipReceipts.userName, contentType: internshipReceipts.contentType, createdAt: internshipReceipts.createdAt, expiresAt: internshipReceipts.expiresAt })
      .from(internshipReceipts)
      .where(and(eq(internshipReceipts.schoolId, req.ctx.schoolId), eq(internshipReceipts.month, month)));
    const byStudent = new Map(rows.map((r) => [r.studentId, r]));
    return {
      month,
      keepDays: RECEIPT_KEEP_DAYS,
      vp: a.vp,
      students: list.map((s) => {
        const r = byStudent.get(s.id);
        return {
          id: s.id,
          fullName: s.fullName,
          className: s.className,
          businessId: s.businessId,
          businessName: s.businessName,
          receipt: r ? { id: r.id, userName: r.userName, mine: r.userId === req.ctx.userId, pdf: r.contentType === 'application/pdf', createdAt: r.createdAt, expiresAt: r.expiresAt } : null,
        };
      }),
    };
  });

  /** Yükle (aynı ay ikinci yükleme öncekinin yerine geçer); koordinatör müdür yardımcısına bildirim */
  app.post(`${base}/receipts`, { ...member, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const a = await access(req);
    const q = req.query as { studentId?: string; month?: string };
    if (!q.studentId || !UUID_RE.test(q.studentId)) throw badRequest('Öğrenci seçilmedi.');
    const month = parse(monthSchema, q.month ?? '');
    const now = today(req).slice(0, 7);
    if (month > now) throw badRequest('Gelecek ayın dekontu yüklenemez.');
    const student = (await internStudents(deps, req.ctx.schoolId)).find((s) => s.id === q.studentId);
    if (!student) throw notFound('Öğrenci bulunamadı ya da bir işletmede değil.');
    if (!a.sees(student.businessId)) throw forbidden('Bu öğrencinin dekontunu işletmenin koordinatörü yükler.');
    let file;
    try {
      file = await req.file({ limits: { fileSize: RECEIPT_MAX_MB * 1024 * 1024, files: 1 } });
    } catch {
      throw badRequest('Dosya okunamadı.');
    }
    if (!file) throw badRequest('Dosya bulunamadı.');
    let data: Buffer;
    try {
      data = await file.toBuffer();
    } catch {
      throw badRequest(`Dosya en çok ${RECEIPT_MAX_MB} MB olabilir.`);
    }
    const type = receiptType(data);
    if (!type) throw badRequest('Dekontun fotoğrafını ya da PDF dosyasını yükleyin.');
    const sender = await userName(deps, req.ctx.userId);
    const values = {
      schoolId: req.ctx.schoolId,
      studentId: student.id,
      businessId: student.businessId,
      month,
      contentType: type,
      size: data.length,
      data,
      userId: req.ctx.userId,
      userName: sender,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + RECEIPT_KEEP_DAYS * 86400_000),
    };
    await db
      .insert(internshipReceipts)
      .values(values)
      .onConflictDoUpdate({ target: [internshipReceipts.studentId, internshipReceipts.month], set: values });
    // Koordinatör müdür yardımcısına: bildirim kutusunda ad, telefon bildiriminde ad yok (KVKK)
    const vp = settingsOf(req).internshipManagerUserId;
    if (vp && vp !== req.ctx.userId) {
      const [m] = await db.select({ id: memberships.id }).from(memberships).where(and(eq(memberships.schoolId, req.ctx.schoolId), eq(memberships.userId, vp)));
      if (m) {
        await addToInbox(db, [vp], {
          key: `internship-receipt:${randomUUID()}`,
          kind: 'internship',
          title: 'Dekont yüklendi',
          body: `${student.fullName}${student.className ? ` (${student.className})` : ''} · ${student.businessName ?? ''}\n${monthText(month)} dekontu · Yükleyen: ${sender}`,
          to: `/isletme-devam/dekontlar?ay=${month}`,
          schoolId: req.ctx.schoolId,
        });
        notifyUsers(deps, [vp], { kind: 'internship', title: 'Dekont yüklendi', body: `Bir öğrencinin ${monthText(month)} dekontu yüklendi. Ayrıntı uygulamada.`, url: `/isletme-devam/dekontlar?ay=${month}` });
      }
    }
    await audit(req, 'create', 'Dekont', student.id, monthText(month));
    return { ok: true };
  });

  async function load(req: FastifyRequest) {
    const a = await access(req);
    const { id } = req.params as { id: string };
    if (!UUID_RE.test(id)) throw notFound('Dekont bulunamadı.');
    const [r] = await db
      .select()
      .from(internshipReceipts)
      .where(and(eq(internshipReceipts.id, id), eq(internshipReceipts.schoolId, req.ctx.schoolId)));
    if (!r || r.expiresAt < new Date()) throw notFound('Dekont bulunamadı (süresi dolmuş olabilir).');
    // Öğrenci başka işletmeye geçtiyse de dekontu yükleyen işletmenin koordinatörü görmeye devam eder
    const student = (await internStudents(deps, req.ctx.schoolId)).find((s) => s.id === r.studentId);
    if (!a.sees(r.businessId) && !a.sees(student?.businessId ?? null)) throw forbidden('Bu dekontu göremezsiniz.');
    return { r, a };
  }

  /** Dosyanın kendisi (önbelleğe alınmaz) */
  app.get(`${base}/receipts/:id/file`, member, async (req, reply) => {
    const { r } = await load(req);
    const ext = r.contentType === 'application/pdf' ? 'pdf' : r.contentType.split('/')[1];
    return reply
      .header('Cache-Control', 'private, no-store')
      .header('Content-Disposition', `inline; filename="dekont-${r.month}.${ext}"`)
      .type(r.contentType)
      .send(r.data);
  });

  /** Sil: yükleyen ya da koordinatör müdür yardımcısı */
  app.delete(`${base}/receipts/:id`, member, async (req) => {
    const { r, a } = await load(req);
    if (!a.vp && r.userId !== req.ctx.userId) throw forbidden('Dekontu yükleyen ya da koordinatör müdür yardımcısı siler.');
    await db.delete(internshipReceipts).where(eq(internshipReceipts.id, r.id));
    await audit(req, 'delete', 'Dekont', r.studentId, monthText(r.month));
    return { ok: true };
  });
}
