import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { dropDutyAlarmsOn } from './alarms.ts';
import { localIso } from './day.ts';
import { holidayPayload } from './holidayPayload.ts';

/**
 * Okul tatil ilan edince (ör. kar tatili) sunucu görünen bildirimin yanında sessiz bir ileti de gönderir. Uygulama
 * kapalıyken de bu görev çalışır ve tatil günlerinin nöbet hatırlatmalarını ve alarmlarını siler; böylece uygulamayı
 * hiç açmayan öğretmene "Bugün nöbetçisiniz" çalmaz. Görev uygulamanın girişinde (index.ts) tanımlanmalıdır.
 */
export const HOLIDAY_TASK = 'okulpano-school-holiday';

/** Tatil günlerinin nöbet hatırlatmalarını (akşamdan hatırlatma dahil) ve alarmlarını siler */
export async function dropDutyRemindersOn(dates: readonly string[], userId?: string) {
  if (Platform.OS === 'web') return;
  const days = new Set(dates);
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((n) => {
        const d = n.content.data as { kind?: string; user?: string; day?: string } | undefined;
        if (d?.kind !== 'duty' || (userId && d.user && d.user !== userId)) return false;
        if (d.day) return days.has(d.day);
        // Eski sürümün hatırlatmaları gün bilgisi taşımaz: çalacağı güne bakılır
        const t = n.trigger as { value?: number; date?: number | string } | null;
        const at = t?.value ?? t?.date;
        return at != null && days.has(localIso(new Date(at)));
      })
      .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)),
  );
  await dropDutyAlarmsOn(dates, userId);
}

if (Platform.OS !== 'web') {
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(HOLIDAY_TASK, async ({ data, error }) => {
    if (error) return;
    const p = holidayPayload(data);
    if (p) await dropDutyRemindersOn(p.dates, p.userId).catch(() => undefined);
  });
  void Notifications.registerTaskAsync(HOLIDAY_TASK).catch(() => undefined);
}
