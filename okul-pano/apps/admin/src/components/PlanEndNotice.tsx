import { PLAN_END_EFFECTS, planEndTitle, planStatus, schoolFullName } from '@okulpano/shared';
import { useEffect } from 'react';
import { useAuth } from '../lib/auth.tsx';
import { useSchool } from '../lib/data.ts';
import { formatDate } from '../lib/format.ts';
import { confirm } from './confirm.tsx';
import { Clock } from './icons.tsx';

/** Bu açılışta gösterilenler (kişi, okul, gün): sayfa değişince yinelenmez, panel yeniden açılınca yine çıkar */
const shown = new Set<string>();

/** Ücretli paketin son haftası: okul müdürüne ve müdür yardımcılarına panel her açıldığında uyarı penceresi */
export function PlanEndNotice() {
  const { me, school } = useAuth();
  const info = useSchool().data;
  const status = info && info.id === school?.id ? planStatus(info) : null;
  const days = status && !status.expired && status.daysLeft <= 7 && !school?.support && (school?.role === 'owner' || school?.role === 'admin') ? status.daysLeft : null;
  const userId = me?.user.id;
  useEffect(() => {
    if (days == null || !info || !status) return;
    const key = `${userId}:${info.id}:${days}`;
    if (shown.has(key)) return;
    shown.add(key);
    void confirm({
      title: planEndTitle(days),
      subtitle: schoolFullName(info.name, info.settings?.schoolType),
      message: `Bitiş tarihi: ${formatDate(status.endsAt.slice(0, 10))}. Yenilenmezse:`,
      effects: PLAN_END_EFFECTS,
      tone: 'warning',
      icon: Clock,
      info: true,
    });
  }, [days, info, status, userId]);
  return null;
}
