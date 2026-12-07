import { schoolSettingsSchema, specialDayFor, zonedParts, type SpecialDaySettings } from '@okulpano/shared';
import { and, eq } from 'drizzle-orm';
import type { AppDeps } from '../context.ts';
import { notifications, schools } from '../db/schema.ts';
import { addToInbox } from '../routes/notifications.ts';
import { notifyUsers, schoolMembers } from './push.ts';

/** Özel gün bildirimi okulun saatiyle bu saatten sonra gider (gece ya da sabah erken gitmez) */
const SEND_FROM_HOUR = 8;
const SEND_UNTIL_HOUR = 20;

/**
 * Özel günlerde (bayram, anma günü…) okulun bütün kullanıcılarının telefonuna bir kez bildirim gider; dokununca
 * uygulama açılır ve özel gün penceresi görünür. Okul özel gün mesajlarını kapattıysa ya da o günü kapattıysa gitmez.
 * Saatte bir çalışır; aynı özel gün için ikinci kez gitmez (bildirim anahtarı).
 */
export async function runSpecialDayNotices(deps: AppDeps, now = new Date()): Promise<number> {
  const rows = await deps.db.select().from(schools).where(eq(schools.isActive, true));
  let sent = 0;
  for (const school of rows) {
    const local = zonedParts(now, school.timezone);
    if (local.hour < SEND_FROM_HOUR || local.hour >= SEND_UNTIL_HOUR) continue;
    const settings = schoolSettingsSchema.parse(school.settings ?? {});
    const day = specialDayFor(local.isoDate, settings.specialDays as Partial<SpecialDaySettings> | undefined);
    if (!day) continue;
    const key = `special-day:${day.occurrence}`;
    const [done] = await deps.db
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.schoolId, school.id), eq(notifications.key, key)))
      .limit(1);
    if (done) continue;
    const users = await schoolMembers(deps, school.id);
    if (!users.length) continue;
    const body = day.message.length > 160 ? `${day.message.slice(0, 157)}…` : day.message;
    await addToInbox(deps.db, users, { key, kind: 'special-day', title: day.title, body, to: '/', schoolId: school.id });
    notifyUsers(deps, users, { kind: 'special-day', title: day.title, body, url: '/' });
    sent++;
  }
  return sent;
}
