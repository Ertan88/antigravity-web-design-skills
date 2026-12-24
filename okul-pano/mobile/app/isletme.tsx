import { errorText, formatPhone, INTERN_END_REASONS, PHONE_TEMPLATE_ANY, phoneProblem, type InternEndReason } from "@okulpano/shared";
import { useQueryClient } from "@tanstack/react-query";
import * as Clipboard from "expo-clipboard";
import { useEffect, useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { api } from "../src/api.ts";
import { useAuth, useSchoolPath } from "../src/auth.tsx";
import {
  VISIT_DAYS,
  VisitDayPicker,
} from "../src/internshipForms.tsx";
import {
  AddStudentsSheet,
  useStudentsTab,
  type Intern,
} from "../src/internshipStudents.tsx";
import { useInternshipAccess, useSchoolQuery } from "../src/data.ts";
import { CoordinatorsTab, InlineSelect, SearchBox } from "../src/internshipManage.tsx";
import { Sheet, SheetScroll } from "../src/sheet.tsx";
import { Text } from "../src/text.tsx";
import { colors, font } from "../src/theme.ts";
import {
  Icon,
  Button,
  Card,
  confirm,
  DeleteIconButton,
  EditIconButton,
  Segmented,
  Choice,
  Empty,
  ErrorNote,
  Field,
  PhoneField,
  ListRow,
  Loading,
  Screen,
  type ScreenList,
  T,
} from "../src/ui.tsx";
import { withFeature } from '../src/lockedFeature.tsx';

/*
 * İşletmede eğitim: "İşletmeler" ve "Öğrenciler" sekmeleri. Öğrenciler sekmesinde bütün stajyerler (No · Sınıf Ad Soyad,
 * altta işyeri) listelenir; ada dokununca öğrenci sayfası açılır, "Öğrenci ekle" ile sistemden öğrenci eklenir.
 * İşletmelerim: öğretmenin eklediği ya da koordinatörü olduğu işletmeler (idarede bütün işletmeler). İşletmeye dokununca
 * bilgileri açılır: yetkili, usta öğretici, telefon (dokununca arar), adres (dokununca harita). Bilgiler buradan
 * düzenlenir; işletmeyi idare siler. Devam işaretleri "İşletmede devam" ekranından girilir.
 */

interface Business {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  contactName: string | null;
  trainerName: string | null;
  /** Formlarda işletme adına imzalayan */
  formSigner?: "contact" | "trainer";
  email: string | null;
  notes: string | null;
  areaId: string | null;
  areaName: string | null;
  coordinatorTeacherId: string | null;
  coordinatorName: string | null;
  visitWeekday: number | null;
  students: number;
  canEdit: boolean;
  /** Kişinin kendi işletmesi: koordinatörü olduğu ya da eklediği (koordinatör atanmamış) */
  mine?: boolean;
  canManage: boolean;
}
type InfoKey =
  | "name"
  | "contactName"
  | "trainerName"
  | "phone"
  | "email"
  | "address"
  | "notes";

const INFO_FIELDS: {
  key: InfoKey;
  label: string;
  multiline?: boolean;
  keyboard?: "email-address";
}[] = [
  { key: "name", label: "İşletme adı" },
  { key: "contactName", label: "İşletme yetkilisi" },
  { key: "trainerName", label: "Usta öğretici / eğitici personel" },
  { key: "phone", label: "Telefon" },
  { key: "email", label: "E-posta", keyboard: "email-address" },
  { key: "address", label: "Adres", multiline: true },
  { key: "notes", label: "Notlar", multiline: true },
];

export default withFeature('internship', 'İşletmeler', Isletmelerim);

function Isletmelerim() {
  const { school } = useAuth();
  const access = useInternshipAccess();
  const list = useSchoolQuery<Business[]>("internship/businesses");
  const path = useSchoolPath("internship/businesses");
  const qc = useQueryClient();
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Business | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Menüde üç giriş: İşletmeler (/isletme), Öğrenciler (/isletme?sekme=ogrenciler), Formlar (/formlar, tam sayfa).
  // Eski bağlantı (/isletme?formlar=1) Formlar sayfasına yönlenir.
  const { sekme, formlar } = useLocalSearchParams<{ sekme?: string; formlar?: string }>();
  useEffect(() => {
    if (formlar === "1") router.replace("/formlar");
  }, [formlar]);
  const tab: "businesses" | "students" = sekme === "ogrenciler" ? "students" : "businesses";
  const [adding, setAdding] = useState(false);
  // İşletme kartından "Öğrenci ekle": işletme belli, doğrudan öğrenci seçilir
  const [addingFor, setAddingFor] = useState<string | null>(null);
  // Yerleştirilmeyi bekleyenler (idare hepsini; alan şefi ve koordinatör öğretmen kendi alanınınkileri)
  const unplaced = useSchoolQuery<{ id: string; fullName: string; schoolNo: string; className: string | null; lastBusinessName: string; endDate: string | null; endReason: string | null }[]>("internship/unplaced");
  const interns = useSchoolQuery<{ canAdd: boolean; students: Intern[] }>(
    "internship/interns",
  );
  const canAdd = Boolean(access.data?.manage || access.data?.teacher);
  // İdare sekmeleri (1A): İşletmeler · Koordinatörler · Ayarlar (webdeki gibi)
  const manager = Boolean(access.data?.manage);
  const [mgrTab, setMgrTab] = useState<"list" | "coord">("list");
  const [editingCoords, setEditingCoords] = useState(false);
  // Alan şefi: önce kendi işletmeleri (koordinatörü olduğu ya da eklediği), isterse alanının bütün işletmeleri
  const areaHead = !manager && Boolean(access.data?.areaHead);
  const [view, setView] = useState<"mine" | "area" | null>(null);
  const [q, setQ] = useState("");
  const [area, setArea] = useState("");
  const [coordinator, setCoordinator] = useState("");
  const everything = list.data ?? [];
  // Kendi işletmesi olan alan şefi ve yönetimdeki kişi (müdür, koordinatör müdür yardımcısı aynı zamanda koordinatörse)
  // önce kendi işletmelerini görür
  const mineCount = everything.filter((b) => b.mine).length;
  const scopeView = (areaHead || manager) && mineCount ? (view ?? "mine") : "area";
  const all = scopeView === "mine" ? everything.filter((b) => b.mine) : everything;
  const mineIds = new Set(everything.filter((b) => b.mine).map((b) => b.id));
  const businessCounts = everything.reduce(
    (m, b) => (b.coordinatorTeacherId ? m.set(b.coordinatorTeacherId, (m.get(b.coordinatorTeacherId) ?? 0) + 1) : m),
    new Map<string, number>(),
  );
  const areaOptions = [...new Map(all.filter((b) => b.areaId).map((b) => [b.areaId!, b.areaName ?? ""])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], "tr"))
    .map(([id, name]) => ({ value: id, label: name, count: all.filter((b) => b.areaId === id).length }));
  const noArea = all.filter((b) => !b.areaId).length;
  const coordOptions = [...new Map(all.filter((b) => b.coordinatorTeacherId).map((b) => [b.coordinatorTeacherId!, b.coordinatorName ?? ""])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], "tr"))
    .map(([id, name]) => ({ value: id, label: name }));
  const needle = q.trim().toLocaleLowerCase("tr-TR");
  const shown = all.filter(
    (b) =>
      (!area || (area === "none" ? !b.areaId : b.areaId === area)) &&
      (!coordinator || (coordinator === "none" ? !b.coordinatorTeacherId : b.coordinatorTeacherId === coordinator)) &&
      (!needle || [b.name, b.contactName, b.address].some((x) => x?.toLocaleLowerCase("tr-TR").includes(needle))),
  );
  const refresh = () =>
    void qc.invalidateQueries({
      predicate: (q) =>
        q.queryKey[0] === school?.id &&
        String(q.queryKey[1] ?? "").startsWith("internship"),
    });

  // Görev günü: idare ve işletmenin koordinatör öğretmeni seçer (haftada bir gün); rehberlik formlarının tarihi buradan gelir
  const setDay = async (b: Business, visitWeekday: number | null) => {
    setError(null);
    qc.setQueryData<Business[]>([school?.id, "internship/businesses"], (old) =>
      old?.map((x) => (x.id === b.id ? { ...x, visitWeekday } : x)),
    );
    try {
      await api(`${path}/${b.id}/info`, {
        method: "PATCH",
        body: { visitWeekday },
      });
    } catch (e) {
      setError(errorText(e, "Görev günü kaydedilemedi"));
    }
    refresh();
  };

  const remove = async (b: Business) => {
    if (
      !(await confirm(
        `${b.name} silinsin mi?`,
        "Öğrencilerin işletme bağı kalkar; geçmiş devam işaretleri silinmez.",
        "Sil",
      ))
    )
      return;
    setError(null);
    try {
      await api(`${path}/${b.id}`, { method: "DELETE" });
      setOpen(null);
      refresh();
    } catch (e) {
      setError(errorText(e, "Silinemedi"));
    }
  };

  const studentsTab = useStudentsTab({
    data:
      interns.data && scopeView === "mine"
        ? { ...interns.data, students: interns.data.students.filter((x) => mineIds.has(x.businessId)) }
        : interns.data,
    error: interns.error,
    // İdare bütün okulu görürken öğrenciler işletmelere göre kapalı gruplar hâlinde gelir (hepsi bir anda açılmaz)
    grouped: manager && scopeView !== "mine",
  });
  // İşletme kartları ekranın FlatList'inde çizilir (büyük okulda yüzlerce işletme olabilir)
  const businessList: ScreenList<Business> = {
    data: tab === "businesses" && !(manager && mgrTab === "coord") && list.data ? shown : [],
    keyOf: (b) => b.id,
    gap: 12,
    extra: open,
    render: (b) => {
      const expanded = open === b.id;
      return (
        <Card key={b.id} style={{ gap: 8 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={() => setOpen(expanded ? null : b.id)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
            }}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                style={{
                  fontSize: font.lg,
                  fontWeight: "800",
                  color: colors.ink,
                }}
                numberOfLines={1}
              >
                {b.name}
              </Text>
              <T size={font.sm} color={colors.faint}>
                {b.students} öğrenci ·{" "}
                {b.coordinatorName
                  ? `Koordinatör: ${b.coordinatorName}`
                  : "Koordinatör seçilmedi"}
              </T>
              <T
                size={font.sm}
                weight="600"
                color={b.visitWeekday ? colors.muted : colors.warning}
              >
                {b.visitWeekday
                  ? `Görev günü: ${VISIT_DAYS[b.visitWeekday - 1]}`
                  : "Görev günü seçilmedi"}
              </T>
            </View>
            <Icon
              name={expanded ? "chevron-up" : "chevron-down"}
              size={20}
              color={colors.faint}
            />
          </Pressable>
          {expanded && (
            <>
              <View
                style={{
                  gap: 6,
                  paddingTop: 8,
                  borderTopWidth: 1,
                  borderTopColor: colors.divider,
                }}
              >
                <Text
                  style={{
                    fontSize: font.sm,
                    fontWeight: "600",
                    color: colors.faint,
                  }}
                >
                  Görev günü (her hafta)
                </Text>
                <VisitDayPicker
                  value={b.visitWeekday}
                  editable={b.canEdit}
                  onChange={(v) => void setDay(b, v)}
                />
              </View>
              <InfoRows b={b} />
              {(b.canEdit || b.canManage) && (
                // Düzenle ve Sil yan yana, ortak simge düğmeleriyle (webdeki satır düzeni)
                <View
                  style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, marginTop: 4 }}
                >
                  {b.canEdit && (
                    <Button variant="secondary" size="sm" icon="person-add-outline" onPress={() => setAddingFor(b.id)}>
                      Öğrenci ekle
                    </Button>
                  )}
                  {b.canEdit && <EditIconButton label="Düzenle" onPress={() => setEditing(b)} />}
                  {b.canManage && <DeleteIconButton label="Sil" onPress={() => void remove(b)} />}
                </View>
              )}
            </>
          )}
        </Card>
      );
    },
  };

  // Yerleştirilmeyi bekleyenler listenin altında (öğrenciler önce)
  const unplacedCard = unplaced.data?.length ? (
    <View style={{ marginTop: 12 }}>
<Card style={{ gap: 8 }}>
              <Text style={{ fontSize: font.base, fontWeight: "800", color: colors.ink }}>Yerleştirilmeyi bekleyenler · {unplaced.data!.length}</Text>
              {unplaced.data!.map((u) => (
                <View key={u.id} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.divider }}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ fontSize: font.base, fontWeight: "700", color: colors.ink }} numberOfLines={1}>
                      {u.fullName}
                    </Text>
                    <T size={font.sm} color={colors.faint}>
                      {[u.className, `No ${u.schoolNo}`, u.lastBusinessName, u.endReason && INTERN_END_REASONS[u.endReason as InternEndReason]].filter(Boolean).join(" · ")}
                    </T>
                  </View>
                  <Button
                    variant="secondary"
                    size="sm"
                    onPress={() => router.push({ pathname: "/stajyer/tasi", params: { id: u.id, ad: u.fullName, yerlestir: "1" } } as never)}
                  >
                    Yerleştir
                  </Button>
                </View>
              ))}
            </Card>
    </View>
  ) : null;

  return (
    <>
    <Screen<Intern | Business>
      title={tab === "students" ? "Öğrenciler" : "İşletmeler"}
      list={(tab === "students" ? { ...studentsTab.list, after: (<>{studentsTab.list.after}{unplacedCard}</>) } : businessList) as unknown as ScreenList<Intern | Business>}
      subtitle={
        tab === "students"
          ? interns.data
            ? `${interns.data.students.length} öğrenci`
            : undefined
          : list.data
            ? `${list.data.length} işletme`
            : access.data?.all
              ? "Okulun bütün işletmeleri"
              : "Eklediğiniz ve koordinatörü olduğunuz işletmeler"
      }
      back
      refreshing={list.isRefetching || interns.isRefetching}
      onRefresh={() => {
        void list.refetch();
        void interns.refetch();
      }}
      footer={
        tab === "businesses" && manager && mgrTab === "coord" ? (
          <Button icon="create-outline" onPress={() => setEditingCoords(true)}>
            Değiştir
          </Button>
        ) : tab === "students" ? (
          interns.data?.canAdd ? (
            <Button icon="person-add-outline" onPress={() => setAdding(true)}>
              Öğrenci ekle
            </Button>
          ) : undefined
        ) : canAdd ? (
          <Button icon="add" onPress={() => setEditing("new")}>
            İşletme ekle
          </Button>
        ) : undefined
      }
    >
      {tab === "students" ? (
        <>
          {/* Öğrenciler de önce kendi işletmelerinizinkiler (işletmeler ekranıyla aynı kural) */}
          {(areaHead || manager) && mineCount > 0 && (
            <Segmented<"mine" | "area">
              value={scopeView}
              onChange={setView}
              options={[
                { value: "mine", label: "Benim öğrencilerim" },
                { value: "area", label: manager ? "Bütünü" : "Alanımın" },
              ]}
            />
          )}
          {studentsTab.header}
        </>
      ) : (
        <>
          {manager && (
            <Segmented<"list" | "coord">
              value={mgrTab}
              onChange={setMgrTab}
              options={[
                { value: "list", label: `İşletmeler${list.data ? ` · ${everything.length}` : ""}` },
                { value: "coord", label: "Koordinatörler" },
              ]}
            />
          )}
          {manager && mgrTab === "coord" ? (
            <>
              <CoordinatorsTab businessCounts={businessCounts} editing={editingCoords} onCloseEdit={() => setEditingCoords(false)} />
              {/* Staj ayarları tek yerde: Genel ayarlar › Mesleki eğitim */}
              <Card style={{ paddingVertical: 4, gap: 0 }}>
                <ListRow title="Staj ayarları" subtitle="Koordinatör müdür yardımcısı, program adı, teknik program stajı" icon="settings-outline" onPress={() => router.push("/genel-ayarlar/mesleki")} last />
              </Card>
            </>
          ) : (
          <>
          {manager && access.data?.why && (
            <T size={font.sm} color={colors.muted}>
              {access.data.why === "owner"
                ? "Okul müdürü olduğunuz için okulun bütün işletmelerini görürsünüz."
                : access.data.why === "vp"
                  ? "Koordinatör müdür yardımcısı olduğunuz için okulun bütün işletmelerini görürsünüz."
                  : "“Mesleki eğitimi yönetir” yetkiniz olduğu için okulun bütün işletmelerini görürsünüz (Kişiler ve yetkiler)."}
            </T>
          )}
          {(areaHead || manager) && mineCount > 0 && (
            <Segmented<"mine" | "area">
              value={scopeView}
              onChange={(v) => {
                setView(v);
                setArea("");
                setCoordinator("");
              }}
              options={[
                { value: "mine", label: `Benim işletmelerim · ${mineCount}` },
                { value: "area", label: `${manager ? "Bütünü" : "Alanımın"} · ${everything.length}` },
              ]}
            />
          )}
          {all.length > 3 && <SearchBox value={q} onChange={setQ} placeholder="İşletme, yetkili, adres ara" />}
          {areaOptions.length > 1 && (
            <InlineSelect
              label="Alan"
              value={area}
              onChange={setArea}
              options={[
                { value: "", label: "Bütün alanlar", count: all.length },
                ...areaOptions,
                ...(noArea ? [{ value: "none", label: "Alanı seçilmemiş", count: noArea }] : []),
              ]}
            />
          )}
          {manager && coordOptions.length > 1 && (
            <InlineSelect
              label="Koordinatör"
              value={coordinator}
              onChange={setCoordinator}
              options={[{ value: "", label: "Bütün koordinatörler" }, ...coordOptions, { value: "none", label: "Koordinatörü seçilmemiş" }]}
            />
          )}
          <ErrorNote error={list.error} />
          {error && (
            <T size={font.md} color={colors.danger}>
              {error}
            </T>
          )}
          {!list.data ? (
            <Loading />
          ) : !shown.length ? (
            all.length ? (
              <Empty icon="business-outline" title="Bu süzgeçte işletme yok" />
            ) : (
              <Empty
                icon="business-outline"
                title="İşletme yok"
                text={manager ? "Henüz işletme yok. Yeni işletmeyi aşağıdan ekleyebilirsiniz." : "Eklediğiniz ya da koordinatörü olduğunuz işletme yok. Yeni işletmeyi aşağıdan ekleyebilirsiniz."}
              />
            )
          ) : null}
          </>
          )}
        </>
      )}
    </Screen>
      {/* Alttan açılan sayfalar listenin dışında durur: liste kayınca ya da klavye açılınca etkilenmez */}
      {adding && <AddStudentsSheet onClose={() => setAdding(false)} />}
      {addingFor && <AddStudentsSheet presetBusinessId={addingFor} onClose={() => setAddingFor(null)} />}
      {editing && (
        <InfoSheet
          business={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}
    </>
  );
}

/** İşletme bilgileri: telefon dokununca arar, e-posta yazar, adres haritada açılır; üçü de basılı tutunca kopyalanır */
function InfoRows({ b }: { b: Business }) {
  // Kopyalanan satırda kısa süre sonuç yazar
  const [copied, setCopied] = useState<{ label: string; ok: boolean } | null>(null);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 1800);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = async (label: string, v: string) => {
    const ok = await Clipboard.setStringAsync(v).then((r) => r !== false, () => false);
    setCopied({ label, ok });
  };
  const rows: [string, string | null, "tel" | "mail" | "map" | null][] = [
    ["Alan", b.areaName, null],
    ["İşletme yetkilisi", b.contactName, null],
    ["Usta öğretici", b.trainerName, null],
    ["Formları imzalayan", b.formSigner === "trainer" ? `Usta öğretici${b.trainerName ? ` (${b.trainerName})` : ""}` : `İşletme yetkilisi${b.contactName ? ` (${b.contactName})` : ""}`, null],
    ["Telefon", formatPhone(b.phone) || null, "tel"],
    ["E-posta", b.email, "mail"],
    ["Adres", b.address, "map"],
    ["Notlar", b.notes, null],
  ];
  const open = (kind: "tel" | "mail" | "map", v: string) => {
    if (kind === "tel") void Linking.openURL(`tel:${v.replace(/[^\d+]/g, "")}`);
    else if (kind === "mail") void Linking.openURL(`mailto:${v}`);
    else
      void Linking.openURL(
        `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${b.name} ${v}`)}`,
      );
  };
  return (
    <View
      style={{
        gap: 6,
        paddingTop: 8,
        borderTopWidth: 1,
        borderTopColor: colors.divider,
      }}
    >
      {rows.map(([label, v, kind]) => (
        <Pressable
          key={label}
          disabled={!v || !kind}
          onPress={() => v && kind && open(kind, v)}
          onLongPress={() => v && kind && void copy(label, v)}
          accessibilityHint={v && kind ? "Kopyalamak için basılı tutun" : undefined}
          style={{ flexDirection: "row", gap: 10 }}
        >
          <Text
            style={{
              width: 112,
              fontSize: font.sm,
              fontWeight: "600",
              color: copied?.label !== label ? colors.faint : copied.ok ? colors.success : colors.danger,
            }}
          >
            {copied?.label !== label ? label : copied.ok ? "Kopyalandı" : "Kopyalanamadı"}
          </Text>
          <Text
            style={{
              flex: 1,
              fontSize: font.md,
              fontWeight: "600",
              color: !v ? colors.subtle : kind ? colors.info : colors.ink,
            }}
          >
            {v ?? "Girilmemiş"}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

/** Ekle ya da düzenle: öğretmenin eklediği işletmenin alanı branşından gelir, koordinatörü kendisi olur */
function InfoSheet({
  business,
  onClose,
  onSaved,
}: {
  business: Business | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const path = useSchoolPath("internship/businesses");
  const [form, setForm] = useState<Record<InfoKey, string>>(
    () =>
      Object.fromEntries(
        INFO_FIELDS.map((f) => [f.key, f.key === "phone" ? formatPhone(business?.phone) : (business?.[f.key] ?? "")]),
      ) as Record<InfoKey, string>,
  );
  const [signer, setSigner] = useState<"contact" | "trainer">(business?.formSigner ?? "contact");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!form.name.trim()) return setError("İşletme adı gerekli.");
    // Dokunulmamış eski numara (ör. dahili yazılmış) başka alanların kaydını engellemez
    const samePhone = Boolean(business) && form.phone === formatPhone(business?.phone);
    const badPhone = samePhone ? null : phoneProblem(form.phone);
    if (badPhone) return setError(badPhone);
    setBusy(true);
    setError(null);
    try {
      const body = {
        ...Object.fromEntries(INFO_FIELDS.map((f) => [f.key, form[f.key].trim() || null])),
        ...(samePhone ? { phone: business?.phone ?? null } : {}),
        formSigner: signer,
      };
      if (business)
        await api(`${path}/${business.id}/info`, { method: "PATCH", body });
      else await api(path, { method: "POST", body });
      onSaved();
    } catch (e) {
      setError(errorText(e, "Kaydedilemedi"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open onClose={onClose}>
      <Text
        style={{
          fontSize: font.lg,
          fontWeight: "800",
          color: colors.ink,
          marginBottom: 4,
        }}
      >
        {business ? business.name : "İşletme ekle"}
      </Text>
      {!business && (
        <T size={font.sm} color={colors.faint} style={{ marginBottom: 8 }}>
          Alanı öğretmen kadrosundaki branşınızdan gelir; koordinatörü siz
          olursunuz. Öğrencileri Menü › Mesleki eğitim › Öğrenciler ekranındaki “Öğrenci
          ekle” ile ekleyebilirsiniz.
        </T>
      )}
      <SheetScroll
        style={{ maxHeight: 440 }}
        contentContainerStyle={{ gap: 10 }}
      >
        {INFO_FIELDS.map((f) => f.key === "phone" ? (
          <PhoneField key={f.key} label={f.label} template={PHONE_TEMPLATE_ANY} value={form.phone} onChange={(phone) => setForm((x) => ({ ...x, phone }))} />
        ) : (
          <Field
            key={f.key}
            label={f.label}
            value={form[f.key]}
            onChangeText={(v) => setForm((x) => ({ ...x, [f.key]: v }))}
            multiline={f.multiline}
            keyboardType={f.keyboard}
            autoCapitalize={
              f.keyboard === "email-address" ? "none" : "sentences"
            }
          />
        ))}
        <View style={{ gap: 6 }}>
          <T size={font.md} weight="700" color={colors.muted}>
            Formları işletme adına imzalayan
          </T>
          <Choice<"contact" | "trainer">
            value={signer}
            onChange={setSigner}
            options={[
              { value: "contact", label: "İşletme yetkilisi", description: form.contactName.trim() || "Adı girilmemiş" },
              { value: "trainer", label: "Usta öğretici", description: form.trainerName.trim() || "Adı girilmemiş" },
            ]}
          />
        </View>
      </SheetScroll>
      {error && (
        <T size={font.md} color={colors.danger} style={{ marginTop: 8 }}>
          {error}
        </T>
      )}
      <View style={{ marginTop: 12 }}>
        <Button loading={busy} onPress={() => void save()}>
          Kaydet
        </Button>
      </View>
    </Sheet>
  );
}
