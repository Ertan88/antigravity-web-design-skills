import { REPORT_ANSWER_TEXT, REPORT_ANSWERS, REPORT_D_TITLE, REPORT_NOTE, type ReportAnswer, type ReportSettings } from "@okulpano/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { confirm } from "../components/confirm.tsx";
import { Plus } from "../components/icons.tsx";
import { useToast } from "../components/Toast.tsx";
import { Alert, Button, DeleteButton, Input, Modal, Select, Textarea } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { useAuth } from "../lib/auth.tsx";
import { useSchoolPath } from "../lib/data.ts";

/**
 * Aylık rehberlik raporunun soruları (A, B, C bölümleri), değerlendirme sütununa kendiliğinden yazılan cevaplar ve
 * rehberlik konuları. Varsayılan MEB formudur; yönetmelik değişince okul düzenler. D bölümü ve alttaki açıklama sabittir.
 */
export function ReportSettingsDialog({ open, onClose, value, isDefault }: { open: boolean; onClose: () => void; value: ReportSettings; isDefault: boolean }) {
  const { schoolId } = useAuth();
  const path = useSchoolPath("internship");
  const qc = useQueryClient();
  const toast = useToast();
  const [v, setV] = useState<ReportSettings>(value);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setV(structuredClone(value));
  }, [open, value]);

  const setSection = (si: number, patch: Partial<ReportSettings["sections"][number]>) =>
    setV({ ...v, sections: v.sections.map((s, i) => (i === si ? { ...s, ...patch } : s)) });
  const setItem = (si: number, ii: number, patch: Partial<{ text: string; answer: ReportAnswer }>) =>
    setSection(si, { items: v.sections[si]!.items.map((it, i) => (i === ii ? { ...it, ...patch } : it)) });
  const invalid = v.sections.some((s) => !s.title.trim() || s.items.some((it) => !it.text.trim())) || v.topics.some((t) => !t.trim());

  const save = async (next: ReportSettings | null) => {
    setBusy(true);
    try {
      await api(`${path}/settings`, { method: "PUT", body: { internshipReport: next } });
      await qc.invalidateQueries({ predicate: (x) => x.queryKey[0] === schoolId && x.queryKey[1] === "internship" });
      toast.success(next ? "Rapor soruları kaydedildi" : "MEB formuna dönüldü");
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const reset = async () => {
    const ok = await confirm({
      title: "MEB formuna dönülsün mü?",
      message: "Sorular, cevaplar ve rehberlik konuları varsayılan forma döner. Yaptığınız değişiklikler silinir.",
      tone: "warning",
      confirmLabel: "MEB formuna dön",
    });
    if (ok) await save(null);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="2xl"
      title="Aylık rehberlik raporu soruları"
      description="Değerlendirme sütununa yazılacak cevap her sorunun yanında seçilir. Yazdırırken “Değerlendirme sütununu doldur” kapatılırsa sütun boş kalır."
      footer={
        <>
          {!isDefault && (
            <Button variant="secondary" disabled={busy} onClick={() => void reset()} className="mr-auto">
              MEB formuna dön
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            Vazgeç
          </Button>
          <Button loading={busy} disabled={invalid} onClick={() => void save(v)}>
            Kaydet
          </Button>
        </>
      }
    >
      <div className="grid gap-5">
        {v.sections.map((s, si) => (
          <section key={si} className="grid gap-2 rounded-2xl border border-slate-200 p-3 dark:border-white/10">
            <Input aria-label="Bölüm başlığı" value={s.title} maxLength={120} onChange={(e) => setSection(si, { title: e.target.value })} className="font-bold" />
            <ol className="grid gap-2">
              {s.items.map((it, ii) => (
                <li key={ii} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-2 sm:grid-cols-[1.5rem_minmax(0,1fr)_11rem_auto] sm:items-start">
                  <span className="pt-2.5 text-right text-sm font-bold text-slate-500">{ii + 1}.</span>
                  <Textarea aria-label={`${ii + 1}. soru`} value={it.text} maxLength={300} rows={2} onChange={(e) => setItem(si, ii, { text: e.target.value })} className="min-h-0" />
                  <Select
                    aria-label={`${ii + 1}. sorunun cevabı`}
                    value={it.answer}
                    onChange={(e) => setItem(si, ii, { answer: e.target.value as ReportAnswer })}
                    className="col-start-2 sm:col-start-auto"
                  >
                    {REPORT_ANSWERS.map((a) => (
                      <option key={a} value={a}>
                        {REPORT_ANSWER_TEXT[a]}
                      </option>
                    ))}
                  </Select>
                  <DeleteButton
                    label="Soruyu çıkar"
                    what={`${ii + 1}. soru`}
                    message="Kaydet'e basana kadar rapora yansımaz."
                    disabled={s.items.length <= 1}
                    onConfirm={() => setSection(si, { items: s.items.filter((_, i) => i !== ii) })}
                    className="col-start-2 justify-self-start sm:col-start-auto"
                  />
                </li>
              ))}
            </ol>
            {s.items.length < 15 && (
              <Button variant="secondary" size="sm" icon={<Plus className="size-4" />} className="justify-self-start" onClick={() => setSection(si, { items: [...s.items, { text: "", answer: "" }] })}>
                Soru ekle
              </Button>
            )}
          </section>
        ))}
        <p className="text-xs text-slate-500">
          Sabit satırlar: “{REPORT_D_TITLE}” ve “{REPORT_NOTE}”
        </p>

        <section className="grid gap-2 rounded-2xl border border-slate-200 p-3 dark:border-white/10">
          <div>
            <p className="text-sm font-bold text-ink">Rehberlik konuları</p>
            <p className="text-xs text-slate-500">Cevabı “Rehberlik konuları” olan soruya yazılır. Yazdırırken otomatik (her işletmeye iki konu) ya da seçerek eklenir.</p>
          </div>
          {v.topics.map((t, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input aria-label={`${i + 1}. konu`} value={t} maxLength={120} onChange={(e) => setV({ ...v, topics: v.topics.map((x, j) => (j === i ? e.target.value : x)) })} />
              <DeleteButton label="Konuyu çıkar" what="Bu konu" message="Kaydet'e basana kadar rapora yansımaz." onConfirm={() => setV({ ...v, topics: v.topics.filter((_, j) => j !== i) })} />
            </div>
          ))}
          {v.topics.length < 30 && (
            <Button variant="secondary" size="sm" icon={<Plus className="size-4" />} className="justify-self-start" onClick={() => setV({ ...v, topics: [...v.topics, ""] })}>
              Konu ekle
            </Button>
          )}
        </section>
        {invalid && <Alert tone="amber">Boş soru, bölüm başlığı ya da konu var. Doldurun ya da çıkarın.</Alert>}
      </div>
    </Modal>
  );
}
