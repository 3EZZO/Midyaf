import { GEOFENCE_RING_META, type GeofenceRingName } from "@shared/constants";
import type { TaskStatus } from "@shared/domain";
import type { Bilingual } from "../../lib/demo/data";

export const pick = (text: Bilingual | null | undefined, isArabic: boolean) =>
  text ? (isArabic ? text.ar : text.en) : "";

export const RING_LABEL: Record<GeofenceRingName | "OUTSIDE", Bilingual> = {
  OUTER_APPROACH: { en: "Approach", ar: "الاقتراب" },
  STAGING_HOLD: { en: "Staging", ar: "الاصطفاف" },
  CURBSIDE_GATE: { en: "Curbside", ar: "الرصيف" },
  DOCKED_BAY: { en: "Docked", ar: "الرسو" },
  OUTSIDE: { en: "Outside", ar: "خارج النطاق" }
};

export const TASK_STATUS_LABEL: Record<TaskStatus, Bilingual> = {
  PENDING: { en: "PENDING", ar: "قيد الانتظار" },
  ASSIGNED: { en: "ASSIGNED", ar: "مُسندة" },
  ACCEPTED: { en: "ACCEPTED", ar: "مقبولة" },
  EN_ROUTE: { en: "EN ROUTE", ar: "في الطريق" },
  ARRIVED: { en: "ARRIVED", ar: "وصلت" },
  PICKED_UP: { en: "PICKED UP", ar: "تم الاستلام" },
  COMPLETED: { en: "COMPLETED", ar: "مكتملة" },
  DELAYED: { en: "DELAYED", ar: "متأخرة" },
  CANCELLED: { en: "CANCELLED", ar: "ملغاة" }
};

export function taskStatusLabel(status: TaskStatus, isArabic: boolean): string {
  const entry = TASK_STATUS_LABEL[status];
  return entry ? pick(entry, isArabic) : status;
}

export const ringColor = (ring: GeofenceRingName | "OUTSIDE") =>
  ring === "OUTSIDE" ? "#8890A4" : GEOFENCE_RING_META[ring].color;

/** mm:ss from seconds; "—" when not applicable. */
export function clock(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  const s = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
