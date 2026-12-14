import type { FastifyInstance } from 'fastify';
import { settingsRoutes } from './internship/settings.ts';
import { businessesRoutes } from './internship/businesses.ts';
import { studentsRoutes } from './internship/students.ts';
import { areasRoutes } from './internship/areas.ts';
import { sheetRoutes } from './internship/sheet.ts';
import { formsRoutes } from './internship/forms.ts';
import { marksRoutes } from './internship/marks.ts';
import { receiptsRoutes } from './internship/receipts.ts';
import { makeCtx } from './internship/context.ts';

/*
 * İşletmelerde mesleki eğitim: işletmeler, öğrencilerin işletmeleri ve aylık devam çizelgesi.
 * Görme (KVKK): bütün işletmeleri ve öğrencileri yalnızca okul müdürü, koordinatör müdür yardımcısı ve Okul Ayarları'nda
 * seçilen ek kişiler görür; işletme ekler, koordinatör atar. Diğer müdür yardımcıları dahil herkes yalnızca koordinatörü
 * olduğu işletmeleri (branşı ne olursa olsun) ve kendi eklediği, henüz koordinatörü atanmamış işletmeleri görür.
 * "İşletmede" (X) da koordinatörün koyduğu işarettir; işaretsiz geçmiş gün "kontrol edilmedi" (?) görünür. Devamsızlıklar
 * (D, İ, R, H) hemen bildirilmez: koordinatör kontrol edip "Gönder" deyince koordinatör müdür yardımcısına (okul ayarlarında
 * seçilen kullanıcı) gider. KVKK: destek erişimi öğrenci devam kayıtlarını
 * göremez; panoya hiçbir şey gitmez.
 */


export async function internshipRoutes(app: FastifyInstance) {
  const ctx = makeCtx(app);
  settingsRoutes(app, ctx);
  businessesRoutes(app, ctx);
  studentsRoutes(app, ctx);
  areasRoutes(app, ctx);
  sheetRoutes(app, ctx);
  formsRoutes(app, ctx);
  marksRoutes(app, ctx);
  receiptsRoutes(app, ctx);
}
