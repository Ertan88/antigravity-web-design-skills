import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { accessUser } from '../context.ts';
import { passkeys, users } from '../db/schema.ts';
import { notFound, parse, unauthorized } from '../lib/errors.ts';
import { registerPasskey, registrationOptions, relyingParty } from '../lib/passkeys.ts';
import { deviceName } from '../lib/deviceName.ts';

/** Hesabım › Bu cihaz: geçiş anahtarıyla (Face ID / parmak izi) tahta açmak için cihazı tanıtma (tasarım 5A) */
export async function passkeyRoutes(app: FastifyInstance) {
  const { db, env } = app.deps;
  const auth = { preHandler: app.authenticate };
  const limited = { ...auth, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  app.get('/api/me/passkeys', auth, async (req) => {
    const { sub } = accessUser(req);
    return db
      .select({ id: passkeys.id, deviceName: passkeys.deviceName, createdAt: passkeys.createdAt, lastUsedAt: passkeys.lastUsedAt })
      .from(passkeys)
      .where(eq(passkeys.userId, sub))
      .orderBy(desc(passkeys.createdAt));
  });

  app.post('/api/me/passkeys/options', limited, async (req) => {
    const { sub } = accessUser(req);
    const [u] = await db.select({ id: users.id, email: users.email, fullName: users.fullName }).from(users).where(eq(users.id, sub));
    if (!u) throw unauthorized();
    return registrationOptions(db, relyingParty(env.PUBLIC_URL, req), u);
  });

  app.post('/api/me/passkeys', limited, async (req, reply) => {
    const { sub } = accessUser(req);
    const body = parse(z.object({ response: z.record(z.string(), z.unknown()) }), req.body);
    const id = await registerPasskey(db, relyingParty(env.PUBLIC_URL, req), sub, body.response as unknown as RegistrationResponseJSON, deviceName(req.headers['user-agent'] ?? null));
    return reply.status(201).send({ id });
  });

  app.delete('/api/me/passkeys/:id', auth, async (req, reply) => {
    const { sub } = accessUser(req);
    const { id } = req.params as { id: string };
    const rows = await db.delete(passkeys).where(and(eq(passkeys.id, id), eq(passkeys.userId, sub))).returning({ id: passkeys.id });
    if (!rows.length) throw notFound();
    return reply.status(204).send();
  });
}
