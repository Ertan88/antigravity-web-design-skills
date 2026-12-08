import { MEB_VOCATIONAL_AREAS, trCompare } from '@okulpano/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import clsx from "clsx";
import { useState } from 'react';
import { useToast } from '../../components/Toast.tsx';
import { Badge, Button, Input, Select, Spinner } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { useSchoolPath } from '../../lib/data.ts';
import { SettingsPanel } from '../InternshipSettings.tsx';
import { useAreas } from './Coordinators.tsx';

/** Alanlar (meslek alanı olan branşlar) ve branşı girilmemiş öğretmenler */
export function AreasDialog({
  open,
  onClose,
  inline,
}: {
  open: boolean;
  onClose: () => void;
  inline?: boolean;
}) {
  const { schoolId } = useAuth();
  const base = useSchoolPath("internship");
  const areas = useAreas();
  const qc = useQueryClient();
  const toast = useToast();
  const [pending, setPending] = useState<Record<string, string>>({});
  const refresh = () =>
    void qc.invalidateQueries({ queryKey: [schoolId, "internship"] });
  const toggle = useMutation({
    mutationFn: (v: { id: string; vocational: boolean | null }) =>
      api(`${base}/areas/${v.id}`, {
        method: "PATCH",
        body: { vocational: v.vocational },
      }),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });
  const setBranch = useMutation({
    mutationFn: (v: { id: string; value: string }) =>
      api(`${base}/teachers/${v.id}/branch`, {
        method: "PUT",
        body: v.value.startsWith("id:")
          ? { branchId: v.value.slice(3) }
          : { newBranch: v.value },
      }),
    onSuccess: (_r, v) => {
      setPending((p) => {
        const n = { ...p };
        delete n[v.id];
        return n;
      });
      refresh();
      void qc.invalidateQueries({ queryKey: [schoolId, "teachers"] });
    },
    onError: (e) => toast.error(e.message),
  });
  const d = areas.data;
  const branches = [...(d?.branches ?? [])].sort(
    (a, b) =>
      Number(b.isVocational) - Number(a.isVocational) ||
      trCompare(a.name, b.name),
  );
  const known = new Set(branches.map((b) => b.name.toLocaleLowerCase("tr-TR")));
  const suggestions = MEB_VOCATIONAL_AREAS.filter(
    (n) => !known.has(n.toLocaleLowerCase("tr-TR")),
  );

  return (
    <SettingsPanel
      inline={inline}
      open={open}
      onClose={onClose}
      size="xl"
      title="Alanlar ve meslek öğretmenleri"
      description="Meslek öğretmeni, Öğretmen Kadrosu'ndaki branşından anlaşılır. MEB alan adları kendiliğinden tanınır; gerekirse açıp kapatın."
    >
      {!d ? (
        <Spinner />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <div>
            <div className="mb-2 text-sm font-extrabold">Branşlar</div>
            <div className="max-h-[55vh] divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
              {branches.map((b) => (
                <div
                  key={b.id}
                  className="flex items-center gap-2 px-3 py-2 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{b.name}</div>
                    <div className="text-xs text-slate-500">
                      {b.teachers} öğretmen ·{" "}
                      {b.vocational === null ? "otomatik" : "okul ayarı"}
                    </div>
                  </div>
                  <Select
                    value={
                      b.vocational === null
                        ? "auto"
                        : b.vocational
                          ? "yes"
                          : "no"
                    }
                    onChange={(e) =>
                      toggle.mutate({
                        id: b.id,
                        vocational:
                          e.target.value === "auto"
                            ? null
                            : e.target.value === "yes",
                      })
                    }
                    className={clsx(
                      "w-44! text-xs",
                      b.isVocational && "font-bold",
                    )}
                    aria-label={`${b.name} meslek alanı`}
                  >
                    <option value="auto">
                      Otomatik:{" "}
                      {b.vocational === null && b.isVocational
                        ? "evet"
                        : "hayır"}
                    </option>
                    <option value="yes">Meslek alanı</option>
                    <option value="no">Meslek alanı değil</option>
                  </Select>
                </div>
              ))}
              {!branches.length && (
                <div className="p-4 text-center text-sm text-slate-500">
                  Branş yok.
                </div>
              )}
            </div>
          </div>
          <div>
            <div className="mb-1 text-sm font-extrabold">
              Branşı girilmemiş öğretmenler · {d.unbranched.length}
            </div>
            <p className="mb-2 text-xs text-slate-500">
              Ders programında meslek dersi okutanlar üstte (yalnızca sıralama
              ipucu). Branşı seçin ya da MEB alan adını yazın. Öğretmen
              Kadrosu'ndan Excel ile de toplu girilebilir.
            </p>
            <datalist id="meb-areas">
              {suggestions.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
            <div className="max-h-[55vh] divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
              {d.unbranched.map((t) => (
                <div key={t.id} className="space-y-1.5 px-3 py-2.5 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{t.fullName}</span>
                    {t.likely && (
                      <Badge tone="green">Meslek dersi okutuyor</Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      list="meb-areas"
                      value={pending[t.id] ?? ""}
                      onChange={(e) =>
                        setPending((p) => ({ ...p, [t.id]: e.target.value }))
                      }
                      placeholder="Branş"
                      className="h-9! flex-1 text-xs"
                    />
                    <Select
                      value=""
                      onChange={(e) =>
                        e.target.value &&
                        setBranch.mutate({
                          id: t.id,
                          value: `id:${e.target.value}`,
                        })
                      }
                      className="h-9! w-10! px-1! text-xs"
                      aria-label={`${t.fullName} branş seç`}
                      title="Var olan branştan seç"
                    >
                      <option value=""></option>
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </Select>
                    <Button
                      size="sm"
                      disabled={!(pending[t.id] ?? "").trim()}
                      loading={
                        setBranch.isPending && setBranch.variables?.id === t.id
                      }
                      onClick={() =>
                        setBranch.mutate({
                          id: t.id,
                          value: pending[t.id]!.trim(),
                        })
                      }
                    >
                      Kaydet
                    </Button>
                  </div>
                </div>
              ))}
              {!d.unbranched.length && (
                <div className="p-4 text-center text-sm text-slate-500">
                  Bütün öğretmenlerin branşı girilmiş.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </SettingsPanel>
  );
}
