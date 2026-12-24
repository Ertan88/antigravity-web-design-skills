import { PLAN_END_EFFECTS, planEndTitle, planStatus, schoolFullName } from '@okulpano/shared';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useAuth } from './auth.tsx';
import { openConfirm } from './confirm.tsx';
import { useSchoolInfo } from './data.ts';
import { fullDate } from './day.ts';

/** Bu açılışta gösterilenler (kişi, okul, gün) */
const shown = new Set<string>();

/** Ücretli paketin son haftası: idareye uygulama her açıldığında uyarı penceresi (web panelindekiyle aynı metin) */
export function PlanEndNotice() {
  const { me, school } = useAuth();
  const info = useSchoolInfo().data;
  // Uygulama arka planda günlerce açık kalabilir: öne gelince gün yeniden hesaplanır
  const [, wake] = useState(0);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s === 'active' && wake((n) => n + 1));
    return () => sub.remove();
  }, []);
  const status = info && info.id === school?.id ? planStatus(info) : null;
  const days = status && !status.expired && status.daysLeft <= 7 && !school?.support && (school?.role === 'owner' || school?.role === 'admin') ? status.daysLeft : null;
  const userId = me?.user.id;
  const endsAt = status?.endsAt;
  useEffect(() => {
    if (days == null || !info || !endsAt) return;
    const key = `${userId}:${info.id}:${days}`;
    if (shown.has(key)) return;
    shown.add(key);
    void openConfirm({
      title: planEndTitle(days),
      subtitle: schoolFullName(info.name, info.settings?.schoolType),
      message: `Bitiş tarihi: ${fullDate(endsAt)}. Yenilenmezse:`,
      effects: PLAN_END_EFFECTS,
      tone: 'warning',
      icon: 'time-outline',
      info: true,
    });
  }, [days, info, endsAt, userId]);
  return null;
}
