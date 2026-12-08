import type { FastifyInstance, FastifyRequest } from 'fastify';
import { schoolGuard } from '../../context.ts';
import { forbidden } from '../../lib/errors.ts';
import { isManager } from './common.ts';

/** internshipRoutes bölümlerinin ortak yardımcıları */
export function makeCtx(app: FastifyInstance) {
  const deps = app.deps;
  const { db } = deps;
  const base = '/api/schools/:schoolId/internship';
  const member = { preHandler: [app.authenticate, schoolGuard()] };
  // Yönetim: müdür, koordinatör müdür yardımcısı ve "Mesleki eğitimi yönetir" yetkisi verilenler (diğer müdür yardımcıları değil)
  const manage = {
    preHandler: [
      app.authenticate,
      schoolGuard(),
      async (req: FastifyRequest) => {
        if (!isManager(req)) throw forbidden('İşletmeleri okul müdürü, koordinatör müdür yardımcısı ve yetki verilen kişiler yönetir.');
      },
    ],
  };


  return { deps, db, base, member, manage };
}

export type Ctx = ReturnType<typeof makeCtx>;
