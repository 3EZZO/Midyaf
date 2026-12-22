import { useCallback, useMemo, useState } from "react";
import {
  CONCENTRIC_GEOFENCES,
  GEOFENCE_RING_META,
  GEOFENCE_RING_ORDER,
  type GeofenceRingName
} from "@shared/constants";
import type { Driver, Task, TaskStatus } from "@shared/domain";
import { DEMO_CONVOYS, type DemoDriverKey } from "../../lib/demo/data";
import type { ConvoySnapshot } from "../../lib/demo/director";
import { liveEvents } from "../../lib/liveEvents";
import { driverRingPosition, haversineMeters } from "../../lib/metrics";

export type WarRoomCarFilter =
  | "ALL"
  | "EN_ROUTE"
  | "STAGING"
  | "CURBSIDE"
  | "DOCKED"
  | "AVAILABLE";

export type WarRoomScheduleFilter = "all" | "past" | "now" | "next";
export type WarRoomMissionTab = "active" | "completed" | "feed";
export type WarRoomPriority = "normal" | "high" | "urgent";

export type SiteRule = {
  holdApproach: boolean;
  vipBayLock: boolean;
};

export type WarRoomTask = {
  id: string;
  title: string;
  titleAr?: string;
  siteCode: string;
  ring: GeofenceRingName;
  driverId: string | null;
  status: TaskStatus;
  priority: WarRoomPriority;
  scheduledAt: string; // HH:MM Riyadh or ISO
  delayed: boolean;
  directive?: "hold" | "vip" | null;
  source: "live" | "rehearsal" | "company";
  pickupLocation?: string;
  dropoffLocation?: string;
};

export type WarRoomSiteMeta = {
  code: string;
  id: string;
  shortEn: string;
  shortAr: string;
  nameEn: string;
  nameAr: string;
  centerLat: number;
  centerLng: number;
  capacity: Record<GeofenceRingName, number>;
};

export const WARROOM_SITES: WarRoomSiteMeta[] = CONCENTRIC_GEOFENCES.map((g) => {
  const shortMap: Record<string, { en: string; ar: string }> = {
    KKIA_ROYAL_T5: { en: "KKIA", ar: "المطار" },
    KAFD_PLENARY_HALL: { en: "KAFD", ar: "كافد" },
    RITZ_CARLTON_RIYADH: { en: "Ritz", ar: "الريتز" },
    DIRIYAH_BUJAIRI: { en: "Diriyah", ar: "الدرعية" }
  };
  const short = shortMap[g.code] ?? { en: g.code, ar: g.code };
  return {
    code: g.code,
    id: g.id,
    shortEn: short.en,
    shortAr: short.ar,
    nameEn: g.nameEn,
    nameAr: g.nameAr,
    centerLat: g.centerLat,
    centerLng: g.centerLng,
    capacity: {
      OUTER_APPROACH: 4,
      STAGING_HOLD: 3,
      CURBSIDE_GATE: 2,
      DOCKED_BAY: g.code === "KKIA_ROYAL_T5" ? 2 : 1
    }
  };
});

export function siteMetaByCode(code: string | null | undefined): WarRoomSiteMeta | undefined {
  if (!code) return undefined;
  return WARROOM_SITES.find((s) => s.code === code || s.id === code);
}

export function shortSiteLabel(code: string | null | undefined, isArabic: boolean): string {
  const meta = siteMetaByCode(code);
  if (!meta) return isArabic ? "الكل" : "All";
  return isArabic ? meta.shortAr : meta.shortEn;
}

/** Deterministic inference of which geofenced site a Task belongs to. */
export function inferSiteCodeForTask(task: Pick<Task, "pickupLocation" | "dropoffLocation" | "pickupLat" | "pickupLng" | "dropoffLat" | "dropoffLng">): string {
  const lat = task.dropoffLat ?? task.pickupLat;
  const lng = task.dropoffLng ?? task.pickupLng;
  if (typeof lat === "number" && typeof lng === "number") {
    let best = WARROOM_SITES[0].code;
    let bestDist = Infinity;
    for (const s of WARROOM_SITES) {
      const d = haversineMeters(s.centerLat, s.centerLng, lat, lng);
      if (d < bestDist) {
        bestDist = d;
        best = s.code;
      }
    }
    return best;
  }
  const text = `${task.pickupLocation ?? ""} ${task.dropoffLocation ?? ""}`.toLowerCase();
  if (text.includes("kkia") || text.includes("airport") || text.includes("مطار") || text.includes("terminal")) return "KKIA_ROYAL_T5";
  if (text.includes("kafd") || text.includes("plenary") || text.includes("كافد") || text.includes("مالي")) return "KAFD_PLENARY_HALL";
  if (text.includes("ritz") || text.includes("ريتز")) return "RITZ_CARLTON_RIYADH";
  if (text.includes("diriyah") || text.includes("bujairi") || text.includes("درعية") || text.includes("بجيري")) return "DIRIYAH_BUJAIRI";
  return WARROOM_SITES[0].code;
}

export function inferRingForTask(task: Pick<Task, "type" | "status">): GeofenceRingName {
  if (task.status === "COMPLETED") return "DOCKED_BAY";
  if (task.type === "VIP_ESCORT" || task.type === "AIRPORT_PICKUP") return "CURBSIDE_GATE";
  if (task.type === "HOTEL_TRANSFER") return "DOCKED_BAY";
  return "STAGING_HOLD";
}

export function formatHhMmRiyadh(value: string | number | Date | null | undefined): string {
  if (!value) return "—";
  if (typeof value === "string" && /^\d{2}:\d{2}$/.test(value.trim())) return value.trim();
  const ms = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(ms)) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(ms);
}

export function parseHhMmMinutes(hhmm: string): number {
  const [h, m] = String(hhmm || "00:00").split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export function currentRiyadhMinutes(nowMs = Date.now()): number {
  return parseHhMmMinutes(formatHhMmRiyadh(nowMs));
}

export function classifyScheduleBucket(
  task: Pick<WarRoomTask, "status" | "delayed" | "scheduledAt">,
  nowMinutes: number
): "past" | "now" | "next" {
  if (task.status === "COMPLETED") return "past";
  if (
    task.delayed ||
    task.status === "EN_ROUTE" ||
    task.status === "ARRIVED" ||
    task.status === "PICKED_UP" ||
    task.status === "ACCEPTED"
  ) {
    return "now";
  }
  if (task.status === "ASSIGNED" && parseHhMmMinutes(task.scheduledAt) <= nowMinutes) {
    return "now";
  }
  return "next";
}

export function isTaskClosed(status: TaskStatus): boolean {
  return status === "COMPLETED" || status === "CANCELLED";
}

export const NEXT_TASK_STATUS: Partial<Record<TaskStatus, TaskStatus>> = {
  PENDING: "ASSIGNED",
  ASSIGNED: "EN_ROUTE",
  ACCEPTED: "EN_ROUTE",
  EN_ROUTE: "ARRIVED",
  ARRIVED: "COMPLETED",
  PICKED_UP: "COMPLETED",
  DELAYED: "EN_ROUTE"
};

export type CarRowModel = {
  id: string;
  driverId: string;
  callsign: string;
  captainName: string;
  vehicleDetail: string;
  dedicatedSiteCode: string;
  physicalSiteCode: string;
  ring: GeofenceRingName | "OUTSIDE";
  depth: number; // 0 outside, 1..4 outer..docked
  speedKmh: number;
  etaSeconds: number;
  isVip: boolean;
  held: boolean;
  available: boolean;
  vipId: string | null;
  statusKey: "HOLDING" | "AVAILABLE" | "EN_ROUTE" | "STAGING" | "CURBSIDE" | "DOCKED";
};

export type SmartRadarSuggestion =
  | { kind: "healthy" }
  | { kind: "relieve"; siteCode: string; ring: GeofenceRingName }
  | { kind: "protect"; siteCode: string; ring: GeofenceRingName }
  | { kind: "dispatch"; siteCode: string; task: WarRoomTask; car: CarRowModel | null }
  | { kind: "release"; siteCode: string };

/** Docked Bay alerts congestion ONLY when strictly over capacity (`count > cap`), never at 1/1. */
export function isRingCongested(
  site: WarRoomSiteMeta,
  ring: GeofenceRingName,
  ringCount: number
): boolean {
  if (ring === "CURBSIDE_GATE") return ringCount >= site.capacity.CURBSIDE_GATE;
  if (ring === "DOCKED_BAY") return ringCount > site.capacity.DOCKED_BAY;
  return false;
}

export type ComposerDraft = {
  title: string;
  siteCode: string;
  ring: GeofenceRingName;
  driverId: string; // "auto" | "" | driverId
  priority: WarRoomPriority;
  scheduledAt: string;
};

export type WarRoomCommandInput = {
  drivers: Driver[];
  tasks: Task[];
  isDemoMode: boolean;
  scripted: boolean;
  convoys: Record<DemoDriverKey, ConvoySnapshot>;
  isArabic: boolean;
};

function defaultRehearsalMilestones(nowMs: number): WarRoomTask[] {
  const hhmm = (offsetMin: number) => formatHhMmRiyadh(nowMs + offsetMin * 60_000);
  return [
    {
      id: "reh-prior-1",
      title: "Royal apron security & protocol clear",
      titleAr: "تأمين المهبط الملكي وإتمام البروتوكول",
      siteCode: "KKIA_ROYAL_T5",
      ring: "DOCKED_BAY",
      driverId: null,
      status: "COMPLETED",
      priority: "high",
      scheduledAt: hhmm(-45),
      delayed: false,
      source: "rehearsal"
    },
    {
      id: "reh-prior-2",
      title: "Advance motorcade staging briefing",
      titleAr: "إحاطة اصطفاف الموكب المتقدم",
      siteCode: "RITZ_CARLTON_RIYADH",
      ring: "STAGING_HOLD",
      driverId: null,
      status: "COMPLETED",
      priority: "normal",
      scheduledAt: hhmm(-20),
      delayed: false,
      source: "rehearsal"
    },
    {
      id: "reh-next-1",
      title: "Ministerial roundtable VIP transfer",
      titleAr: "نقل كبار الشخصيات للمائدة الوزارية",
      siteCode: "KAFD_PLENARY_HALL",
      ring: "CURBSIDE_GATE",
      driverId: null,
      status: "PENDING",
      priority: "high",
      scheduledAt: hhmm(14),
      delayed: false,
      source: "rehearsal"
    },
    {
      id: "reh-next-2",
      title: "Royal gala convoy staging · Diriyah",
      titleAr: "تجهيز موكب العشاء الملكي · الدرعية",
      siteCode: "DIRIYAH_BUJAIRI",
      ring: "STAGING_HOLD",
      driverId: null,
      status: "PENDING",
      priority: "normal",
      scheduledAt: hhmm(35),
      delayed: false,
      source: "rehearsal"
    }
  ];
}

/**
 * Unified War Room v2 state & command controller.
 *
 * Strictly separates rehearsal mutations (in-memory only, zero live API calls)
 * from live workspace reads, and enforces deterministic bidirectional sync
 * across Status of Cars, Map, Command Ring Radar, Mission Log, Event Schedule
 * Bar, and Operational Entry Briefing.
 */
export function useWarRoomCommand({
  drivers,
  tasks,
  isDemoMode,
  scripted,
  convoys,
  isArabic
}: WarRoomCommandInput) {
  const [mountTime] = useState(() => Date.now());
  const [radarLinkEnabled, setRadarLinkEnabled] = useState(true);
  const [activeSiteCode, setActiveSiteCode] = useState<string | null>(null);
  const [activeRing, setActiveRing] = useState<GeofenceRingName | null>(null);
  const [selectedDriverId, setSelectedDriverId] = useState<string | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  const [radarSiteCode, setRadarSiteCode] = useState<string>(WARROOM_SITES[0].code);
  const [radarRing, setRadarRing] = useState<GeofenceRingName | null>(null);
  const [radarDriverId, setRadarDriverId] = useState<string | null>(null);

  const [carFilter, setCarFilter] = useState<WarRoomCarFilter>("ALL");
  const [missionTab, setMissionTab] = useState<WarRoomMissionTab>("active");
  const [scheduleFilter, setScheduleFilter] = useState<WarRoomScheduleFilter>("all");
  const [scheduleDrawerOpen, setScheduleDrawerOpen] = useState(false);
  const [briefingOpen, setBriefingOpen] = useState(true);
  const [flightCollapsed, setFlightCollapsed] = useState(
    () => typeof window !== "undefined" && window.innerHeight < 1000
  );
  const [showRoutes, setShowRoutes] = useState(true);

  const [ringRules, setRingRules] = useState<Record<string, SiteRule>>(() =>
    Object.fromEntries(
      WARROOM_SITES.map((s) => [s.code, { holdApproach: false, vipBayLock: false }])
    )
  );

  // Local rehearsal-safe overrides (never write to live DB during demo rehearsal).
  const [siteOverrides, setSiteOverrides] = useState<Partial<Record<string, string>>>({});
  const [ringOverrides, setRingOverrides] = useState<Partial<Record<string, GeofenceRingName>>>({});
  const [localTasks, setLocalTasks] = useState<WarRoomTask[]>(() =>
    isDemoMode ? defaultRehearsalMilestones(mountTime) : []
  );
  const [taskOverrides, setTaskOverrides] = useState<
    Record<string, Partial<Pick<WarRoomTask, "status" | "driverId" | "delayed" | "ring" | "siteCode">>>
  >({});
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerTouched, setComposerTouched] = useState({
    site: false,
    ring: false,
    driver: false
  });
  const [composer, setComposer] = useState<ComposerDraft>({
    title: "",
    siteCode: WARROOM_SITES[0].code,
    ring: "CURBSIDE_GATE",
    driverId: "auto",
    priority: "normal",
    scheduledAt: ""
  });

  // ── Unified Car Models (single source of truth for Status of Cars, Matrix, Map & Radar) ──
  const cars: CarRowModel[] = useMemo(() => {
    const byId = new Map(drivers.map((d) => [d.id, d]));
    const base: CarRowModel[] = [];

    if (scripted) {
      for (const convoy of DEMO_CONVOYS) {
        const snap = convoys[convoy.driver];
        const driver = snap.driverId ? byId.get(snap.driverId) : undefined;
        const driverId = snap.driverId ?? `demo-${convoy.driver}`;
        const dedicatedSite = siteOverrides[driverId] ?? convoy.destination;
        const physicalSiteCode =
          siteOverrides[driverId] ??
          snap.siteCode ??
          (driver ? driverRingPosition(driver)?.siteCode : null) ??
          dedicatedSite;
        const physicalRing: GeofenceRingName | "OUTSIDE" =
          ringOverrides[driverId] ?? snap.ring;
        const rule = ringRules[physicalSiteCode];
        const held = Boolean(
          rule?.holdApproach &&
            (physicalRing === "OUTER_APPROACH" || physicalRing === "STAGING_HOLD")
        );
        const depth =
          physicalRing === "OUTSIDE" ? 0 : GEOFENCE_RING_META[physicalRing].order + 1;
        const available = driver?.status === "AVAILABLE" && snap.speedKmh === 0 && depth === 0;
        const statusKey: CarRowModel["statusKey"] = held
          ? "HOLDING"
          : available
            ? "AVAILABLE"
            : physicalRing === "DOCKED_BAY"
              ? "DOCKED"
              : physicalRing === "CURBSIDE_GATE"
                ? "CURBSIDE"
                : physicalRing === "STAGING_HOLD"
                  ? "STAGING"
                  : "EN_ROUTE";

        base.push({
          id: driverId,
          driverId,
          callsign: isArabic ? convoy.callsign.ar : convoy.callsign.en,
          captainName: driver?.user?.name ?? convoy.driver,
          vehicleDetail: [
            isArabic ? convoy.vehicle.ar : convoy.vehicle.en,
            convoy.plate
          ].join(" · "),
          dedicatedSiteCode: dedicatedSite,
          physicalSiteCode,
          ring: physicalRing,
          depth,
          speedKmh: held || physicalRing === "DOCKED_BAY" ? 0 : snap.speedKmh,
          etaSeconds: held || physicalRing === "DOCKED_BAY" ? 0 : snap.etaSeconds,
          isVip: convoy.driver !== "rakan",
          held,
          available,
          vipId: convoy.vipId,
          statusKey
        });
      }
    }

    const includedIds = new Set(base.map((c) => c.driverId));
    for (const driver of drivers) {
      if (includedIds.has(driver.id) || driver.status === "OFFLINE") continue;
      if (driver.currentLat == null || driver.currentLng == null) continue;
      const pos = driverRingPosition(driver);
      const dedicatedSite =
        siteOverrides[driver.id] ?? pos?.siteCode ?? WARROOM_SITES[0].code;
      const physicalRing: GeofenceRingName | "OUTSIDE" =
        ringOverrides[driver.id] ?? pos?.ring ?? "OUTSIDE";
      const rule = ringRules[dedicatedSite];
      const held = Boolean(
        rule?.holdApproach &&
          (physicalRing === "OUTER_APPROACH" || physicalRing === "STAGING_HOLD")
      );
      const depth =
        physicalRing === "OUTSIDE" ? 0 : GEOFENCE_RING_META[physicalRing].order + 1;
      const available = driver.status === "AVAILABLE";
      const statusKey: CarRowModel["statusKey"] = held
        ? "HOLDING"
        : available
          ? "AVAILABLE"
          : physicalRing === "DOCKED_BAY"
            ? "DOCKED"
            : physicalRing === "CURBSIDE_GATE"
              ? "CURBSIDE"
              : physicalRing === "STAGING_HOLD"
                ? "STAGING"
                : "EN_ROUTE";

      const extra = driver as Driver & { vehicleModel?: string; plateNumber?: string };
      base.push({
        id: driver.id,
        driverId: driver.id,
        callsign: driver.user.name,
        captainName: driver.user.name,
        vehicleDetail:
          [extra.vehicleModel, extra.plateNumber].filter(Boolean).join(" · ") ||
          (driver.captainType ?? "VIP_CAPTAIN"),
        dedicatedSiteCode: dedicatedSite,
        physicalSiteCode: pos?.siteCode ?? dedicatedSite,
        ring: physicalRing,
        depth,
        speedKmh: available || held || physicalRing === "DOCKED_BAY" ? 0 : driver.speedKmh ?? 0,
        etaSeconds: 0,
        isVip: driver.captainType !== "SHUTTLE",
        held,
        available,
        vipId: null,
        statusKey
      });
    }

    return base;
  }, [drivers, scripted, convoys, siteOverrides, ringOverrides, ringRules, isArabic]);

  // ── Unified Tasks (real event tasks + rehearsal/created tasks) ──
  const allTasks: WarRoomTask[] = useMemo(() => {
    const mappedProps: WarRoomTask[] = tasks.map((t) => {
      const ov = taskOverrides[t.id];
      const siteCode = ov?.siteCode ?? inferSiteCodeForTask(t);
      const ring = ov?.ring ?? inferRingForTask(t);
      const status = ov?.status ?? t.status;
      const delayed = ov?.delayed ?? status === "DELAYED";
      const title =
        t.pickupLocation && t.dropoffLocation
          ? `${t.pickupLocation} → ${t.dropoffLocation}`
          : t.pickupLocation || t.type;
      return {
        id: t.id,
        title,
        siteCode,
        ring,
        driverId: ov?.driverId !== undefined ? ov.driverId : t.driverId ?? null,
        status,
        priority: t.type === "VIP_ESCORT" || delayed ? "urgent" : "high",
        scheduledAt: formatHhMmRiyadh(t.scheduledAt),
        delayed,
        source: isDemoMode ? "rehearsal" : "live",
        pickupLocation: t.pickupLocation,
        dropoffLocation: t.dropoffLocation
      };
    });
    const combined = [...localTasks, ...mappedProps];
    return combined;
  }, [tasks, localTasks, taskOverrides, isDemoMode]);

  // ── Per-site Ring Occupancy Counts (single source of truth!) ──
  const siteOccupancy = useMemo(() => {
    return WARROOM_SITES.map((site) => {
      const counts: Record<GeofenceRingName, number> = {
        OUTER_APPROACH: 0,
        STAGING_HOLD: 0,
        CURBSIDE_GATE: 0,
        DOCKED_BAY: 0
      };
      let assignedTotal = 0;
      for (const c of cars) {
        if (c.dedicatedSiteCode === site.code || c.physicalSiteCode === site.code) {
          assignedTotal++;
        }
        if (c.physicalSiteCode === site.code && c.ring !== "OUTSIDE") {
          counts[c.ring]++;
        }
      }
      const congested =
        isRingCongested(site, "CURBSIDE_GATE", counts.CURBSIDE_GATE) ||
        isRingCongested(site, "DOCKED_BAY", counts.DOCKED_BAY);
      const pendingTasks = allTasks.filter(
        (t) => t.siteCode === site.code && !isTaskClosed(t.status) && !t.directive && (t.status === "PENDING" || t.delayed)
      ).length;
      return {
        site,
        counts,
        assignedTotal,
        congested,
        understaffed: pendingTasks > 0 && counts.CURBSIDE_GATE === 0 && counts.DOCKED_BAY === 0
      };
    });
  }, [cars, allTasks]);

  // ── Helpers for untouched composer prefill (P13) ──
  const prefillComposer = useCallback(
    (patch: Partial<Pick<ComposerDraft, "siteCode" | "ring" | "driverId">>) => {
      setComposer((prev) => ({
        ...prev,
        siteCode: patch.siteCode && !composerTouched.site ? patch.siteCode : prev.siteCode,
        ring: patch.ring && !composerTouched.ring ? patch.ring : prev.ring,
        driverId: patch.driverId !== undefined && !composerTouched.driver ? patch.driverId : prev.driverId
      }));
    },
    [composerTouched]
  );

  // ── Scope & Selection Actions (P1–P14) ──
  const selectSite = useCallback(
    (siteCode: string | null, origin: "global" | "radar" = "global") => {
      if (origin === "radar" && !radarLinkEnabled) {
        if (siteCode) setRadarSiteCode(siteCode);
        setRadarRing(null);
        setRadarDriverId(null);
        return;
      }
      setActiveSiteCode(siteCode);
      setActiveRing(null);
      setSelectedDriverId(null);
      setSelectedTaskId(null);
      if (radarLinkEnabled) {
        if (siteCode) setRadarSiteCode(siteCode);
        setRadarRing(null);
        setRadarDriverId(null);
      }
      if (siteCode) prefillComposer({ siteCode, driverId: "auto" });
    },
    [radarLinkEnabled, prefillComposer]
  );

  const selectRing = useCallback(
    (siteCode: string, ring: GeofenceRingName | null, origin: "global" | "radar" = "global") => {
      if (origin === "radar" && !radarLinkEnabled) {
        setRadarSiteCode(siteCode);
        setRadarRing((prev) => (prev === ring ? null : ring));
        setRadarDriverId(null);
        return;
      }
      const nextRing = activeSiteCode === siteCode && activeRing === ring ? null : ring;
      setActiveSiteCode(siteCode);
      setActiveRing(nextRing);
      setSelectedDriverId(null);
      setSelectedTaskId(null);
      if (radarLinkEnabled) {
        setRadarSiteCode(siteCode);
        setRadarRing(nextRing);
        setRadarDriverId(null);
      }
      prefillComposer({ siteCode, ring: nextRing ?? "CURBSIDE_GATE", driverId: "auto" });
    },
    [radarLinkEnabled, activeSiteCode, activeRing, prefillComposer]
  );

  const selectDriver = useCallback(
    (driverId: string | null, origin: "global" | "radar" = "global") => {
      const car = driverId ? cars.find((c) => c.driverId === driverId) : null;
      if (origin === "radar" && !radarLinkEnabled) {
        setRadarDriverId(driverId);
        if (car) {
          setRadarSiteCode(car.physicalSiteCode);
          setRadarRing(car.ring === "OUTSIDE" ? null : car.ring);
        }
        return;
      }
      setSelectedDriverId(driverId);
      setSelectedTaskId(null);
      if (car) {
        setActiveSiteCode(car.dedicatedSiteCode);
        setActiveRing(null);
        if (radarLinkEnabled) {
          setRadarSiteCode(car.physicalSiteCode);
          setRadarRing(car.ring === "OUTSIDE" ? null : car.ring);
          setRadarDriverId(car.driverId);
        }
        prefillComposer({
          siteCode: car.dedicatedSiteCode,
          ring: car.ring === "OUTSIDE" ? "CURBSIDE_GATE" : car.ring,
          driverId: car.driverId
        });
      }
    },
    [cars, radarLinkEnabled, prefillComposer]
  );

  const selectTask = useCallback(
    (taskId: string) => {
      const t = allTasks.find((item) => item.id === taskId);
      if (!t) return;
      setSelectedTaskId(taskId);
      setActiveSiteCode(t.siteCode);
      setActiveRing(t.ring);
      setSelectedDriverId(t.driverId);
      if (t.status === "COMPLETED") setMissionTab("completed");
      else setMissionTab("active");
      if (radarLinkEnabled) {
        setRadarSiteCode(t.siteCode);
        setRadarRing(t.ring);
        setRadarDriverId(t.driverId);
      }
      prefillComposer({ siteCode: t.siteCode, ring: t.ring, driverId: t.driverId ?? "auto" });
    },
    [allTasks, radarLinkEnabled, prefillComposer]
  );

  const toggleRadarLink = useCallback(() => {
    setRadarLinkEnabled((prev) => {
      const next = !prev;
      if (next) {
        // P11: on re-link, radar adopts current page scope (never jumps the page).
        setRadarSiteCode(activeSiteCode ?? WARROOM_SITES[0].code);
        setRadarRing(activeRing);
        setRadarDriverId(selectedDriverId);
      }
      return next;
    });
  }, [activeSiteCode, activeRing, selectedDriverId]);

  const resetScope = useCallback(() => {
    setActiveSiteCode(null);
    setActiveRing(null);
    setSelectedDriverId(null);
    setSelectedTaskId(null);
    setCarFilter("ALL");
    if (radarLinkEnabled) {
      setRadarRing(null);
      setRadarDriverId(null);
    }
  }, [radarLinkEnabled]);

  // ── Smart Radar Directives & Actions (Rehearsal-safe in demo mode!) ──
  const toggleSiteDirective = useCallback(
    (siteCode: string, kind: "hold" | "vip") => {
      const meta = siteMetaByCode(siteCode);
      const cur = ringRules[siteCode] ?? { holdApproach: false, vipBayLock: false };
      const nextVal = kind === "hold" ? !cur.holdApproach : !cur.vipBayLock;
      const nextRule: SiteRule =
        kind === "hold"
          ? { ...cur, holdApproach: nextVal }
          : { ...cur, vipBayLock: nextVal };

      setRingRules((prev) => ({ ...prev, [siteCode]: nextRule }));

      // Log directive on liveEvents bus (tagged director in rehearsal)
      liveEvents.emit(
        "demo:ticker",
        {
          en:
            kind === "hold"
              ? nextVal
                ? `[RADAR] Staging hold activated at ${meta?.shortEn ?? siteCode}`
                : `[RADAR] Staging hold released at ${meta?.shortEn ?? siteCode}`
              : nextVal
                ? `[RADAR] VIP bay lock enabled at ${meta?.shortEn ?? siteCode}`
                : `[RADAR] VIP bay lock released at ${meta?.shortEn ?? siteCode}`,
          ar:
            kind === "hold"
              ? nextVal
                ? `[رادار] تفعيل تعليق الاقتراب في ${meta?.shortAr ?? siteCode}`
                : `[رادار] رفع تعليق الاقتراب في ${meta?.shortAr ?? siteCode}`
              : nextVal
                ? `[رادار] حجز مرسى كبار الشخصيات في ${meta?.shortAr ?? siteCode}`
                : `[رادار] إلغاء حجز المرسى في ${meta?.shortAr ?? siteCode}`
        },
        "director"
      );

      // Reflect active directive as a manageable task card in Mission Log
      const dirId = `dir-${kind}-${siteCode}`;
      setLocalTasks((prevTasks) => {
        const without = prevTasks.filter((t) => t.id !== dirId);
        if (!nextVal) return without;
        return [
          {
            id: dirId,
            title:
              kind === "hold"
                ? `Staging hold directive · ${meta?.shortEn ?? siteCode}`
                : `VIP bay reservation · ${meta?.shortEn ?? siteCode}`,
            titleAr:
              kind === "hold"
                ? `توجيه تعليق الانتظار · ${meta?.shortAr ?? siteCode}`
                : `حجز مرسى كبار الشخصيات · ${meta?.shortAr ?? siteCode}`,
            siteCode,
            ring: kind === "hold" ? "STAGING_HOLD" : "DOCKED_BAY",
            driverId: null,
            status: "ASSIGNED",
            priority: "high",
            scheduledAt: formatHhMmRiyadh(Date.now()),
            delayed: false,
            directive: kind,
            source: "rehearsal"
          },
          ...without
        ];
      });

      // If VIP bay lock turned on, redirect non-VIP shuttles at Docked to Staging
      if (kind === "vip" && nextVal) {
        setRingOverrides((prevRings) => {
          const nextRings = { ...prevRings };
          for (const c of cars) {
            if (c.physicalSiteCode === siteCode && c.ring === "DOCKED_BAY" && !c.isVip) {
              nextRings[c.driverId] = "STAGING_HOLD";
            }
          }
          return nextRings;
        });
      }
    },
    [cars, ringRules]
  );

  const findNearestEligibleCar = useCallback(
    (siteCode: string, vipOnly = false): CarRowModel | null => {
      const target = siteMetaByCode(siteCode);
      if (!target) return null;
      const eligible = cars.filter(
        (c) => !c.held && (!vipOnly || c.isVip) && c.ring !== "DOCKED_BAY"
      );
      if (!eligible.length) return null;
      return (
        [...eligible].sort((a, b) => {
          const aAtSite = a.physicalSiteCode === siteCode ? 0 : 1;
          const bAtSite = b.physicalSiteCode === siteCode ? 0 : 1;
          if (aAtSite !== bAtSite) return aAtSite - bAtSite;
          const aDriver = drivers.find((d) => d.id === a.driverId);
          const bDriver = drivers.find((d) => d.id === b.driverId);
          const da =
            aDriver?.currentLat != null && aDriver.currentLng != null
              ? haversineMeters(target.centerLat, target.centerLng, aDriver.currentLat, aDriver.currentLng)
              : 10_000;
          const db =
            bDriver?.currentLat != null && bDriver.currentLng != null
              ? haversineMeters(target.centerLat, target.centerLng, bDriver.currentLat, bDriver.currentLng)
              : 10_000;
          return da - db || a.driverId.localeCompare(b.driverId);
        })[0] ?? null
      );
    },
    [cars, drivers]
  );

  const smartSuggestion: SmartRadarSuggestion = useMemo(() => {
    const occ = siteOccupancy.find((s) => s.site.code === radarSiteCode);
    if (!occ) return { kind: "healthy" };
    const rule = ringRules[radarSiteCode] ?? { holdApproach: false, vipBayLock: false };
    if (isRingCongested(occ.site, "CURBSIDE_GATE", occ.counts.CURBSIDE_GATE)) {
      return { kind: "relieve", siteCode: radarSiteCode, ring: "CURBSIDE_GATE" };
    }
    if (isRingCongested(occ.site, "DOCKED_BAY", occ.counts.DOCKED_BAY)) {
      return { kind: "protect", siteCode: radarSiteCode, ring: "DOCKED_BAY" };
    }
    const needy = allTasks.find(
      (t) =>
        t.siteCode === radarSiteCode &&
        !isTaskClosed(t.status) &&
        !t.directive &&
        (t.delayed || t.status === "PENDING")
    );
    if (needy) {
      return {
        kind: "dispatch",
        siteCode: radarSiteCode,
        task: needy,
        car: findNearestEligibleCar(radarSiteCode, needy.priority === "urgent")
      };
    }
    if (rule.holdApproach) {
      return { kind: "release", siteCode: radarSiteCode };
    }
    return { kind: "healthy" };
  }, [siteOccupancy, radarSiteCode, ringRules, allTasks, findNearestEligibleCar]);

  // ── Task Mutations (strictly rehearsal-safe local state in demo mode) ──
  const addMissionTask = useCallback(
    (draft: ComposerDraft) => {
      const cleanTitle = draft.title.trim();
      if (!cleanTitle) return null;
      const chosenCar =
        draft.driverId === "auto"
          ? findNearestEligibleCar(draft.siteCode, draft.priority === "urgent")?.driverId ?? null
          : draft.driverId || null;
      const created: WarRoomTask = {
        id: `reh-${Date.now().toString(36).slice(-4)}`,
        title: cleanTitle,
        siteCode: draft.siteCode,
        ring: draft.ring,
        driverId: chosenCar,
        status: chosenCar ? "ASSIGNED" : "PENDING",
        priority: draft.priority,
        scheduledAt: draft.scheduledAt || formatHhMmRiyadh(Date.now() + 10 * 60_000),
        delayed: false,
        source: "rehearsal"
      };
      setLocalTasks((prev) => [created, ...prev]);
      setComposer((prev) => ({ ...prev, title: "", scheduledAt: "", driverId: "auto" }));
      setComposerTouched({ site: false, ring: false, driver: false });
      setComposerOpen(false);
      setMissionTab("active");
      setSelectedTaskId(created.id);
      liveEvents.emit(
        "demo:ticker",
        {
          en: `[TASK] Created: ${cleanTitle} (${shortSiteLabel(created.siteCode, false)})`,
          ar: `[مهمة] تم إنشاء: ${cleanTitle} (${shortSiteLabel(created.siteCode, true)})`
        },
        "director"
      );
      return created;
    },
    [findNearestEligibleCar]
  );

  const advanceTaskStatus = useCallback(
    (taskId: string) => {
      const target = allTasks.find((t) => t.id === taskId);
      if (!target || isTaskClosed(target.status) || target.directive) return;
      const nextStatus = NEXT_TASK_STATUS[target.status];
      if (!nextStatus) return;
      const nextDriverId =
        target.status === "PENDING" && !target.driverId
          ? findNearestEligibleCar(target.siteCode, target.priority === "urgent")?.driverId ?? null
          : target.driverId;

      if (localTasks.some((t) => t.id === taskId)) {
        setLocalTasks((prev) =>
          prev.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  status: nextStatus,
                  driverId: nextDriverId,
                  delayed: nextStatus === "COMPLETED" ? false : t.delayed
                }
              : t
          )
        );
      } else {
        setTaskOverrides((prev) => ({
          ...prev,
          [taskId]: {
            ...prev[taskId],
            status: nextStatus,
            driverId: nextDriverId,
            delayed: nextStatus === "COMPLETED" ? false : prev[taskId]?.delayed
          }
        }));
      }
      liveEvents.emit(
        "task:status_change",
        { taskId, status: nextStatus },
        "director"
      );
    },
    [allTasks, localTasks, findNearestEligibleCar]
  );

  const toggleTaskDelay = useCallback(
    (taskId: string) => {
      const target = allTasks.find((t) => t.id === taskId);
      if (!target || isTaskClosed(target.status) || target.directive) return;
      const nextDelayed = !target.delayed;
      const nextStatus: TaskStatus =
        !nextDelayed && target.status === "DELAYED"
          ? target.driverId
            ? "EN_ROUTE"
            : "PENDING"
          : target.status;
      if (localTasks.some((t) => t.id === taskId)) {
        setLocalTasks((prev) =>
          prev.map((t) =>
            t.id === taskId ? { ...t, delayed: nextDelayed, status: nextStatus } : t
          )
        );
      } else {
        setTaskOverrides((prev) => ({
          ...prev,
          [taskId]: { ...prev[taskId], delayed: nextDelayed, status: nextStatus }
        }));
      }
      if (nextDelayed) {
        liveEvents.emit("alert:delay", { taskId }, "director");
      }
    },
    [allTasks, localTasks]
  );

  const assignTaskCar = useCallback(
    (taskId: string, driverId: string | null) => {
      const target = allTasks.find((t) => t.id === taskId);
      if (!target || isTaskClosed(target.status) || target.directive) return;
      const nextStatus: TaskStatus = driverId
        ? target.status === "PENDING"
          ? "ASSIGNED"
          : target.status
        : "PENDING";
      if (localTasks.some((t) => t.id === taskId)) {
        setLocalTasks((prev) =>
          prev.map((t) => (t.id === taskId ? { ...t, driverId, status: nextStatus } : t))
        );
      } else {
        setTaskOverrides((prev) => ({
          ...prev,
          [taskId]: { ...prev[taskId], driverId, status: nextStatus }
        }));
      }
    },
    [allTasks, localTasks]
  );

  const cancelTask = useCallback(
    (taskId: string) => {
      const target = allTasks.find((t) => t.id === taskId);
      if (!target || isTaskClosed(target.status) || target.directive) return;
      if (localTasks.some((t) => t.id === taskId)) {
        setLocalTasks((prev) =>
          prev.map((t) =>
            t.id === taskId ? { ...t, status: "CANCELLED", delayed: false } : t
          )
        );
      } else {
        setTaskOverrides((prev) => ({
          ...prev,
          [taskId]: { ...prev[taskId], status: "CANCELLED", delayed: false }
        }));
      }
    },
    [allTasks, localTasks]
  );

  const reassignCarSite = useCallback((driverId: string, nextSiteCode: string) => {
    setSiteOverrides((prev) => ({ ...prev, [driverId]: nextSiteCode }));
    setRingOverrides((prev) => ({ ...prev, [driverId]: "OUTER_APPROACH" }));
    liveEvents.emit(
      "demo:ticker",
      {
        en: `[FLEET] Vehicle reassigned to ${shortSiteLabel(nextSiteCode, false)}`,
        ar: `[الأسطول] إعادة تخصيص المركبة إلى ${shortSiteLabel(nextSiteCode, true)}`
      },
      "director"
    );
  }, []);

  const clearCarOverrides = useCallback(() => {
    setSiteOverrides({});
    setRingOverrides({});
  }, []);

  const advanceCarRing = useCallback(
    (driverId: string) => {
      const car = cars.find((c) => c.driverId === driverId);
      if (!car) return;
      const idx = car.ring === "OUTSIDE" ? -1 : GEOFENCE_RING_ORDER.indexOf(car.ring);
      if (idx >= GEOFENCE_RING_ORDER.length - 1) return;
      const rule = ringRules[car.physicalSiteCode];
      if (rule?.holdApproach && car.ring === "STAGING_HOLD") return;
      const nextRing = GEOFENCE_RING_ORDER[idx + 1];
      if (nextRing === "DOCKED_BAY" && rule?.vipBayLock && !car.isVip) return;
      setRingOverrides((prev) => ({ ...prev, [driverId]: nextRing }));
    },
    [cars, ringRules]
  );

  const executeSmartAction = useCallback(() => {
    const s = smartSuggestion;
    if (s.kind === "relieve" || s.kind === "protect") {
      if (s.kind === "relieve") {
        // Move non-VIP curbside overflow back to Staging; never displace a docked VIP!
        setRingOverrides((prev) => {
          const next = { ...prev };
          const surplus = cars.filter(
            (c) => c.physicalSiteCode === s.siteCode && c.ring === "CURBSIDE_GATE" && !c.isVip
          );
          for (const c of surplus) next[c.driverId] = "STAGING_HOLD";
          return next;
        });
      }
      if (!ringRules[s.siteCode]?.holdApproach) {
        toggleSiteDirective(s.siteCode, "hold");
      }
    } else if (s.kind === "dispatch" && s.car) {
      const car = s.car;
      const relocated = car.dedicatedSiteCode !== s.siteCode;
      if (relocated) {
        setSiteOverrides((prev) => ({ ...prev, [car.driverId]: s.siteCode }));
        setRingOverrides((prev) => ({ ...prev, [car.driverId]: "OUTER_APPROACH" }));
      } else if (car.ring === "STAGING_HOLD" || car.ring === "OUTER_APPROACH") {
        const nextRing = car.ring === "STAGING_HOLD" ? "CURBSIDE_GATE" : "STAGING_HOLD";
        setRingOverrides((prev) => ({ ...prev, [car.driverId]: nextRing }));
      }
      assignTaskCar(s.task.id, car.driverId);
      if (s.task.delayed) toggleTaskDelay(s.task.id);
      if (radarLinkEnabled) selectDriver(car.driverId);
      liveEvents.emit(
        "demo:ticker",
        {
          en: `[RADAR] Auto-dispatched ${car.callsign} to ${shortSiteLabel(s.siteCode, false)}`,
          ar: `[رادار] تم إرسال ${car.callsign} تلقائياً إلى ${shortSiteLabel(s.siteCode, true)}`
        },
        "director"
      );
    } else if (s.kind === "release") {
      toggleSiteDirective(s.siteCode, "hold");
    }
  }, [
    smartSuggestion,
    cars,
    ringRules,
    toggleSiteDirective,
    assignTaskCar,
    toggleTaskDelay,
    radarLinkEnabled,
    selectDriver
  ]);

  return {
    // State
    radarLinkEnabled,
    activeSiteCode,
    activeRing,
    selectedDriverId,
    selectedTaskId,
    radarSiteCode,
    radarRing,
    radarDriverId,
    carFilter,
    setCarFilter,
    missionTab,
    setMissionTab,
    scheduleFilter,
    setScheduleFilter,
    scheduleDrawerOpen,
    setScheduleDrawerOpen,
    briefingOpen,
    setBriefingOpen,
    flightCollapsed,
    setFlightCollapsed,
    showRoutes,
    setShowRoutes,
    ringRules,
    composerOpen,
    setComposerOpen,
    composer,
    setComposer,
    composerTouched,
    setComposerTouched,

    // Derived models
    cars,
    allTasks,
    siteOccupancy,
    smartSuggestion,

    // Actions
    selectSite,
    selectRing,
    selectDriver,
    selectTask,
    toggleRadarLink,
    resetScope,
    toggleSiteDirective,
    executeSmartAction,
    addMissionTask,
    advanceTaskStatus,
    toggleTaskDelay,
    assignTaskCar,
    cancelTask,
    reassignCarSite,
    advanceCarRing,
    clearCarOverrides,
    findNearestEligibleCar
  };
}

export type WarRoomCommandController = ReturnType<typeof useWarRoomCommand>;
