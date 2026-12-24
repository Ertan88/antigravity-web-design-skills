import { WEEKDAY_NAMES } from '@okulpano/shared';
import { Pencil, Plus } from '../../components/icons.tsx';
import { IconButton } from '../../components/ui.tsx';

type Duty = { id: string; weekday: number; area: string; teacherId: string; sortOrder: number };

/**
 * Haftalık nöbet tablosu (tasarım C): satırlar nöbet yerleri, sütunlar günler. Öğretmene basınca düzenleme açılır,
 * boş hücrede "+ ekle" vardır, yer adının yanındaki kalemle yerin adı değişir. Telefonda tablo yana kayar,
 * nöbet yeri sütunu sabit kalır.
 */
export function WeekGrid({
  duties,
  names,
  editable,
  onEdit,
  onAdd,
  onRename,
}: {
  duties: Duty[];
  names: Map<string, string>;
  editable: boolean;
  onEdit: (id: string) => void;
  onAdd: (weekday: number, area: string) => void;
  onRename: (area: string) => void;
}) {
  // Hafta sonu sütunları yalnızca o günlere nöbet girilmişse görünür
  const days = [1, 2, 3, 4, 5, ...[6, 7].filter((d) => duties.some((x) => x.weekday === d))];
  // Yerlerin sırası: çizelgedeki ilk görünüşleri (Excel'deki sıra), eşitse ada göre
  const first = new Map<string, number>();
  for (const d of duties) first.set(d.area, Math.min(first.get(d.area) ?? Infinity, d.sortOrder));
  const areas = [...first.keys()].sort((a, b) => first.get(a)! - first.get(b)! || a.localeCompare(b, 'tr'));
  const cell = (area: string, day: number) => duties.filter((d) => d.area === area && d.weekday === day).sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-slate-100 bg-slate-50">
            <th scope="col" className="sticky left-0 z-10 w-px bg-slate-50 px-4 py-3 whitespace-nowrap text-left text-xs font-semibold tracking-wide text-slate-500 uppercase">
              Nöbet yeri
            </th>
            {days.map((d) => (
              <th key={d} scope="col" className="px-3 py-3 text-left text-xs font-semibold tracking-wide text-slate-500 uppercase">
                {WEEKDAY_NAMES[d]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {areas.map((area) => (
            <tr key={area} className="align-middle">
              <th scope="row" className="sticky left-0 z-10 bg-surface px-4 py-3 text-left font-semibold text-ink">
                <span className="flex items-center gap-1.5">
                  {/* Sütun en uzun ada göre genişler; çok uzun ad kelime arasından ikinci satıra iner */}
                  <span className="w-max max-w-28 break-words sm:max-w-44">{area}</span>
                  {editable && (
                    <IconButton label={`${area} adını değiştir`} onClick={() => onRename(area)} className="size-7">
                      <Pencil className="size-3.5" />
                    </IconButton>
                  )}
                </span>
              </th>
              {days.map((day) => {
                const list = cell(area, day);
                return (
                  <td key={day} className="px-3 py-3">
                    {list.length ? (
                      <div className="flex flex-wrap gap-1.5">
                        {list.map((d) =>
                          editable ? (
                            <button
                              key={d.id}
                              type="button"
                              onClick={() => onEdit(d.id)}
                              title="Düzenle"
                              className="rounded-lg bg-brand-50 px-2.5 py-1 text-left text-xs whitespace-nowrap font-semibold text-brand-800 ring-1 ring-brand-100 transition hover:bg-brand-100 hover:ring-brand-200"
                            >
                              {names.get(d.teacherId) ?? '—'}
                            </button>
                          ) : (
                            <span key={d.id} className="rounded-lg bg-brand-50 px-2.5 py-1 text-xs whitespace-nowrap font-semibold text-brand-800 ring-1 ring-brand-100">
                              {names.get(d.teacherId) ?? '—'}
                            </span>
                          ),
                        )}
                        {editable && (
                          <button
                            type="button"
                            onClick={() => onAdd(day, area)}
                            aria-label={`${area}, ${WEEKDAY_NAMES[day]} için bir nöbetçi daha ekle`}
                            title="Nöbetçi ekle"
                            className="inline-flex size-6 items-center justify-center rounded-lg border border-dashed border-slate-300 text-slate-400 transition hover:border-brand-300 hover:text-brand-700"
                          >
                            <Plus className="size-3.5" />
                          </button>
                        )}
                      </div>
                    ) : editable ? (
                      <button
                        type="button"
                        onClick={() => onAdd(day, area)}
                        aria-label={`${area}, ${WEEKDAY_NAMES[day]} için nöbet ekle`}
                        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-400 border border-dashed border-slate-300 transition hover:border-brand-300 hover:text-brand-700"
                      >
                        <Plus className="size-3.5" />
                        ekle
                      </button>
                    ) : (
                      <span className="text-slate-300">—</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
