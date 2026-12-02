import {
  ANNOUNCEMENT_TEMPLATES,
  DESIGN_PALETTE_IDS,
  DESIGN_PALETTES,
  designDateIso,
  designDateText,
  designFields,
  designMonthIso,
  designMonthText,
  designTemplate,
  designTimeJoin,
  designTimeSplit,
  type AnnouncementDesign,
  type DesignField,
} from '@okulpano/shared';
import { DesignSlide } from '@okulpano/slides';
import clsx from 'clsx';
import { Check } from '../../components/icons.tsx';
import { ImageUpload } from '../../components/ImageUpload.tsx';
import { DateInput, TimeInput } from '../../components/pickers.tsx';
import { Field, Input, MonthPicker, Textarea } from '../../components/ui.tsx';
import { useSchool } from '../../lib/data.ts';

export const emptyDesign = (): AnnouncementDesign => ({ template: 'parents', palette: 'petrol', fields: {} });

/** Küçük, oranı korunmuş slayt önizlemesi */
export function DesignThumb({ design, sample, className }: { design: AnnouncementDesign; sample?: boolean; className?: string }) {
  const school = useSchool();
  return (
    <div className={clsx('aspect-video overflow-hidden', className)}>
      <DesignSlide design={design} sample={sample} schoolName={school.data?.name} schoolType={school.data?.settings.schoolType} logoUrl={school.data?.logoUrl} />
    </div>
  );
}

/**
 * Seçicili alan: tarih takvimle, saat kadranla, ay ay/yıl seçiciyle; değer slayta yazı olarak gider. Elle yazılmış eski
 * bir değer seçiciye çevrilemiyorsa yazı kutusu kalır (hiçbir şey kaybolmaz).
 */
function PickerField({ f, id, value, onChange }: { f: DesignField; id: string; value: string; onChange: (v: string) => void }) {
  if (f.input === 'date') {
    const iso = designDateIso(value);
    if (value && !iso) return <Input id={id} maxLength={f.max} value={value} onChange={(e) => onChange(e.target.value)} />;
    return <DateInput id={id} value={iso} placeholder={f.placeholder} onChange={(e) => onChange(e.target.value ? designDateText(e.target.value) : '')} />;
  }
  if (f.input === 'month') {
    const ym = designMonthIso(value);
    if (value && !ym) return <Input id={id} maxLength={f.max} value={value} onChange={(e) => onChange(e.target.value)} />;
    return <MonthPicker id={id} value={ym ?? ''} onChange={(m) => onChange(m ? designMonthText(m) : '')} />;
  }
  if (f.input === 'time') {
    const { time, note } = designTimeSplit(value);
    if (value && (!time || note)) return <Input id={id} maxLength={f.max} value={value} onChange={(e) => onChange(e.target.value)} />;
    return <TimeInput id={id} value={time} onChange={(e) => onChange(e.target.value)} />;
  }
  // Saat ve altında not (ör. "2. ders", "Okul önü")
  const { time, note } = designTimeSplit(value);
  return (
    <div className="grid gap-2">
      <TimeInput id={id} value={time} onChange={(e) => onChange(designTimeJoin(e.target.value, note))} />
      <Input aria-label={`${f.label} notu`} maxLength={Math.max(0, f.max - 8)} value={note} placeholder={designTimeSplit(f.placeholder).note || 'Not (isteğe bağlı)'} onChange={(e) => onChange(designTimeJoin(time, e.target.value))} />
    </div>
  );
}

/**
 * Hazır şablon tasarımcısı: şablonu ve rengi seç, metinleri yaz. Tek önizleme sihirbazın sağındaki "Panoda nasıl
 * görünecek" alanıdır (slayt panoda birebir aynı bileşenle çizilir).
 */
export function DesignEditor({ value, onChange }: { value: AnnouncementDesign; onChange: (d: AnnouncementDesign) => void }) {
  const t = designTemplate(value.template);
  const setField = (key: string, v: string) => onChange({ ...value, fields: { ...value.fields, [key]: v } });

  return (
    <div className="space-y-5">
      <div>
        <div className="mb-2 text-sm font-medium text-slate-700">Şablon</div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {/* Ayın öğrencisi ve başarı şablonları Başarılar sayfasında; eski bir duyuruda seçiliyse yine görünür */}
          {[...ANNOUNCEMENT_TEMPLATES, ...(ANNOUNCEMENT_TEMPLATES.some((t) => t.id === value.template) ? [] : [designTemplate(value.template)])].map((x) => {
            const active = x.id === value.template;
            return (
              <button
                key={x.id}
                type="button"
                // Şablon değişince o şablonun önerilen rengi gelir; yazılan metinler korunur
                onClick={() => onChange({ ...value, template: x.id, palette: x.palette })}
                className={clsx(
                  'group overflow-hidden rounded-xl text-left ring-1 transition',
                  active ? 'ring-2 ring-brand-500' : 'ring-slate-200 hover:ring-slate-300',
                )}
              >
                <div className="pointer-events-none">
                  <DesignThumb design={{ template: x.id, palette: x.palette, fields: {} }} sample />
                </div>
                <div className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-ink">
                  {active && <Check className="size-3.5 text-brand-600" />}
                  {x.name}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <div className="space-y-4">
          {designFields(t).map((f) => (
            <Field key={f.key} label={f.label} help={f.multiline ? `${(value.fields[f.key] ?? '').length}/${f.max}` : undefined}>
              {(id) =>
                f.type === 'image' ? (
                  <ImageUpload
                    value={value.fields[f.key] || null}
                    onChange={(url) => setField(f.key, url ?? '')}
                    aspect="aspect-square max-w-36"
                    hint="Kare fotoğraf · velinin izni alınmış olsun (KVKK)"
                  />
                ) : f.input ? (
                  <PickerField f={f} id={id} value={value.fields[f.key] ?? ''} onChange={(v) => setField(f.key, v)} />
                ) : f.multiline ? (
                  <Textarea id={id} rows={2} maxLength={f.max} value={value.fields[f.key] ?? ''} placeholder={f.placeholder} onChange={(e) => setField(f.key, e.target.value)} />
                ) : (
                  <Input id={id} maxLength={f.max} value={value.fields[f.key] ?? ''} placeholder={f.placeholder} onChange={(e) => setField(f.key, e.target.value)} />
                )
              }
            </Field>
          ))}
          <div>
            <div className="mb-2 text-sm font-medium text-slate-700">Renk</div>
            <div className="flex flex-wrap gap-2">
              {DESIGN_PALETTE_IDS.map((id) => {
                const p = DESIGN_PALETTES[id];
                return (
                  <button
                    key={id}
                    type="button"
                    title={p.name}
                    aria-label={p.name}
                    onClick={() => onChange({ ...value, palette: id })}
                    className={clsx('size-9 rounded-full ring-offset-2 ring-offset-surface transition', value.palette === id ? 'ring-2 ring-brand-500' : 'ring-1 ring-slate-200')}
                    style={{ background: `linear-gradient(135deg, ${p.from} 0 55%, ${p.accent} 55% 100%)` }}
                  />
                );
              })}
            </div>
          </div>
        </div>
        <p className="mt-3 text-xs text-slate-500">Boş bıraktığınız satırlar slayta eklenmez.</p>
      </div>
    </div>
  );
}
