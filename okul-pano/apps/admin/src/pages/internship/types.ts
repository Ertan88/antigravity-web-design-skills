import { type InternCell, type InternDay, type InternHalf, type InternTotals } from '@okulpano/shared';


export interface Business {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  contactName: string | null;
  trainerName: string | null;
  formSigner?: "contact" | "trainer";
  email: string | null;
  field: string | null;
  notes: string | null;
  areaId: string | null;
  areaName: string | null;
  coordinatorTeacherId: string | null;
  coordinatorName: string | null;
  visitWeekday: number | null;
  isActive: boolean;
  students: number;
  canEdit: boolean;
  /** Kişinin kendi işletmesi: koordinatörü olduğu ya da eklediği (koordinatör atanmamış) */
  mine?: boolean;
  canManage: boolean;
}

export interface Area {
  id: string;
  name: string;
  vocational: boolean | null;
  isVocational: boolean;
  businesses: number;
  teachers: number;
}
export interface AreasData {
  areas: Area[];
  branches: Area[];
  unbranched: {
    id: string;
    fullName: string;
    share: number;
    likely: boolean;
  }[];
}

export interface SheetStudent {
  id: string;
  fullName: string;
  schoolNo: string;
  listNo: number | null;
  classId: string | null;
  className: string | null;
  businessId: string;
  businessName: string;
  areaId: string | null;
  editable: boolean;
  /** Kişinin kendi işletmesindeki öğrenci (alan şefi ve koordinatörlüğü olan yönetici önce bunları görür) */
  mine?: boolean;
  cells: [InternCell, InternCell][];
  /** Gönderilmemiş devamsızlıklar: "YYYY-AA-GG|am" */
  unsent?: string[];
  totals: InternTotals;
}

export interface PendingMark {
  id: string;
  studentId: string;
  fullName: string;
  className: string | null;
  businessName: string | null;
  date: string;
  half: InternHalf;
  code: "D" | "İ" | "R" | "H";
  userName: string;
}

export interface Sheet {
  month: string;
  today: string;
  days: InternDay[];
  classes: { id: string; name: string }[];
  businesses: { id: string; name: string }[];
  areas: { id: string; name: string }[];
  managerAssigned: boolean;
  students: SheetStudent[];
}
