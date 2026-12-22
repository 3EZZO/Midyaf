import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Car, Crosshair, MapPin, Shield } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import {
  GEOFENCE_RING_META,
  GEOFENCE_RING_ORDER,
  type GeofenceRingName
} from "@shared/constants";
import { cn } from "../../lib/cn";
import { useLiveEvent } from "../../lib/liveEvents";
import { livePulse } from "../../lib/motion";
import { getMapController } from "../map";
import { EmptyState } from "../ui";
import { PanelFrame } from "./PanelFrame";
import { formatMmSs } from "./format";
import { RING_LABEL, pick } from "./shared";
import {
  WARROOM_SITES,
  isRingCongested,
  shortSiteLabel,
  type CarRowModel,
  type SiteRule,
  type WarRoomCarFilter,
  type WarRoomSiteMeta
} from "./useWarRoomCommand";

type SiteOccupancyItem = {
  site: WarRoomSiteMeta;
  counts: Record<GeofenceRingName, number>;
  assignedTotal: number;
  congested: boolean;
  understaffed: boolean;
};

const CAR_FILTERS: Array<{ id: WarRoomCarFilter; en: string; ar: string }> = [
  { id: "ALL", en: "All", ar: "الكل" },
  { id: "EN_ROUTE", en: "En Route", ar: "بالطريق" },
  { id: "STAGING", en: "Staged", ar: "اصطفاف" },
  { id: "CURBSIDE", en: "Curbside", ar: "رصيف" },
  { id: "DOCKED", en: "Docked", ar: "راسٍ" },
  { id: "AVAILABLE", en: "Available", ar: "متاح" }
];

const RING_SHORT: Record<GeofenceRingName, { en: string; ar: string }> = {
  OUTER_APPROACH: { en: "App", ar: "اقتراب" },
  STAGING_HOLD: { en: "Stg", ar: "اصطفاف" },
  CURBSIDE_GATE: { en: "Curb", ar: "رصيف" },
  DOCKED_BAY: { en: "Dock", ar: "مرسى" }
};

/**
 * War Room v2 "Status of Cars" panel (keeps panelId="convoyRoster" for
 * director spotlight compatibility). Integrates the 4-site Dedicated Places &
 * Ring Occupancy Matrix (replacing bottom OccupancyStrip to enlarge the map)
 * directly above the filterable, actionable fleet roster.
 */
export function ConvoyRoster({
  isArabic,
  cars,
  siteOccupancy,
  ringRules,
  activeSiteCode,
  activeRing,
  selectedDriverId,
  carFilter,
  onCarFilterChange,
  onSelectSite,
  onSelectRing,
  onSelectDriver,
  onSelectVip,
  onAdvanceCarRing,
  onReassignCarSite
}: {
  isArabic: boolean;
  cars: CarRowModel[];
  siteOccupancy: SiteOccupancyItem[];
  ringRules: Record<string, SiteRule>;
  activeSiteCode: string | null;
  activeRing: GeofenceRingName | null;
  selectedDriverId: string | null;
  carFilter: WarRoomCarFilter;
  onCarFilterChange: (next: WarRoomCarFilter) => void;
  onSelectSite: (siteCode: string | null) => void;
  onSelectRing: (siteCode: string, ring: GeofenceRingName | null) => void;
  onSelectDriver: (driverId: string) => void;
  onSelectVip: (vipId: string) => void;
  onAdvanceCarRing: (driverId: string) => void;
  onReassignCarSite: (driverId: string, nextSiteCode: string) => void;
}) {
  const filteredCars = useMemo(() => {
    return cars.filter((c) => {
      if (
        activeSiteCode &&
        c.dedicatedSiteCode !== activeSiteCode &&
        c.physicalSiteCode !== activeSiteCode
      ) {
        return false;
      }
      if (activeRing && c.ring !== activeRing) return false;
      if (carFilter === "ALL") return true;
      if (carFilter === "EN_ROUTE") return c.statusKey === "EN_ROUTE";
      if (carFilter === "STAGING")
        return c.statusKey === "STAGING" || c.statusKey === "HOLDING";
      if (carFilter === "CURBSIDE") return c.statusKey === "CURBSIDE";
      if (carFilter === "DOCKED") return c.statusKey === "DOCKED";
      if (carFilter === "AVAILABLE") return c.statusKey === "AVAILABLE";
      return true;
    });
  }, [cars, activeSiteCode, activeRing, carFilter]);

  const activeCarsCount = cars.filter((c) => !c.available).length;

  return (
    <PanelFrame
      panelId="convoyRoster"
      title={isArabic ? "حالة المركبات" : "Status of Cars"}
      icon={<Car />}
      className="min-h-0 flex-1"
      bodyClassName="flex flex-col overflow-hidden"
      trailing={
        <span className="font-tnum inline-flex items-center gap-1 rounded border border-gold-500/35 bg-gold-500/10 px-1.5 py-0.5 text-[11px] font-bold text-gold-300">
          <bdi dir="ltr">
            {activeCarsCount}/{cars.length}
          </bdi>
        </span>
      }
    >
      {/* Integrated Dedicated Places & Ring Occupancy Matrix (replaces bottom OccupancyStrip) */}
      <div
        data-dedicated-places-matrix
        className="shrink-0 border-b border-hairline bg-surface-1/75 px-2.5 py-2"
      >
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-label text-gold-300 rtl:normal-case rtl:tracking-normal">
            <MapPin className="size-3" aria-hidden />
            {isArabic ? "الأماكن المخصصة وإشغال الحلقات" : "Dedicated Places & Ring Occupancy"}
          </span>
          {activeSiteCode || activeRing ? (
            <button
              type="button"
              onClick={() => {
                onSelectSite(null);
                getMapController()?.overview();
              }}
              className="rounded border border-hairline bg-surface-2 px-1.5 py-0.5 text-[11px] font-semibold text-ink-muted hover:border-gold-500 hover:text-ink"
            >
              {isArabic ? "كل المواقع" : "All places"}
            </button>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {siteOccupancy.map(({ site, counts, assignedTotal, congested, understaffed }) => {
            const siteSelected = activeSiteCode === site.code;
            const rule = ringRules[site.code];
            return (
              <div
                key={site.code}
                data-site-card={site.code}
                className={cn(
                  "rounded-lg border p-1.5 transition-colors",
                  siteSelected
                    ? "border-gold-500/75 bg-gold-500/10"
                    : congested
                      ? "border-danger/55 bg-danger/5"
                      : understaffed
                        ? "border-warn/55 bg-warn/5"
                        : "border-hairline bg-surface-2/80"
                )}
              >
                <div className="mb-1 flex items-center justify-between gap-1">
                  <button
                    type="button"
                    aria-pressed={siteSelected && !activeRing}
                    onClick={() => {
                      const next = siteSelected && !activeRing ? null : site.code;
                      onSelectSite(next);
                      if (next) getMapController()?.focusSite(next);
                      else getMapController()?.overview();
                    }}
                    className="flex min-w-0 items-center gap-1 text-start text-xs font-bold text-ink hover:text-gold-300 focus-visible:outline-none focus-visible:shadow-focus"
                  >
                    <span className="truncate">
                      {isArabic ? site.shortAr : site.shortEn}
                    </span>
                    {rule?.holdApproach ? (
                      <span
                        title={isArabic ? "تعليق مفعل" : "Hold active"}
                        className="rounded bg-warn/20 px-1 text-[10px] font-bold text-warn"
                      >
                        H
                      </span>
                    ) : null}
                    {rule?.vipBayLock ? (
                      <span
                        title={isArabic ? "حجز VIP" : "VIP bay locked"}
                        className="rounded bg-gold-500/20 px-1 text-[10px] font-bold text-gold-300"
                      >
                        VIP
                      </span>
                    ) : null}
                  </button>
                  <span
                    className={cn(
                      "font-tnum shrink-0 rounded px-1 text-[11px] font-bold",
                      congested
                        ? "bg-danger/20 text-danger"
                        : understaffed
                          ? "bg-warn/20 text-warn"
                          : "bg-white/5 text-ink-muted"
                    )}
                  >
                    <bdi dir="ltr">{assignedTotal}</bdi>
                  </span>
                </div>

                <div className="grid grid-cols-4 gap-0.5">
                  {GEOFENCE_RING_ORDER.map((ring) => {
                    const count = counts[ring];
                    const cap = site.capacity[ring];
                    const ringActive = siteSelected && activeRing === ring;
                    const alert = isRingCongested(site, ring, count);
                    const meta = GEOFENCE_RING_META[ring];
                    return (
                      <button
                        key={ring}
                        type="button"
                        aria-pressed={ringActive}
                        title={`${isArabic ? site.shortAr : site.shortEn} · ${pick(RING_LABEL[ring], isArabic)} (${count}/${cap})`}
                        onClick={() => {
                          onSelectRing(site.code, ring);
                          getMapController()?.focusSite(site.code);
                        }}
                        className={cn(
                          "flex flex-col items-center rounded border px-0.5 py-0.5 text-[10px] leading-tight transition-colors focus-visible:outline-none focus-visible:shadow-focus",
                          ringActive
                            ? "border-gold-300 bg-gold-500/20 text-ink"
                            : alert
                              ? "border-danger/60 bg-danger/15 text-danger"
                              : count > 0
                                ? "border-hairline bg-surface-1/90 text-ink hover:border-gold-500/50"
                                : "border-transparent bg-surface-1/40 text-ink-faint hover:border-hairline"
                        )}
                      >
                        <span
                          className="size-1.5 rounded-full"
                          style={{ backgroundColor: meta.color }}
                          aria-hidden
                        />
                        <span className="truncate text-[10px] text-ink-muted">
                          {isArabic ? RING_SHORT[ring].ar : RING_SHORT[ring].en}
                        </span>
                        <bdi dir="ltr" className="font-tnum font-bold">
                          {count}/{cap}
                        </bdi>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Status filter pills */}
      <div
        role="group"
        aria-label={isArabic ? "تصفية المركبات" : "Filter cars"}
        className="flex shrink-0 flex-wrap items-center gap-1 border-b border-hairline bg-surface-2/60 px-2.5 py-1.5"
      >
        {CAR_FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={carFilter === f.id}
            onClick={() => onCarFilterChange(f.id)}
            className={cn(
              "min-h-6 rounded px-2 py-0.5 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:shadow-focus",
              carFilter === f.id
                ? "border border-gold-500/60 bg-gold-500/15 text-gold-300"
                : "border border-hairline bg-surface-1 text-ink-muted hover:text-ink"
            )}
          >
            {isArabic ? f.ar : f.en}
          </button>
        ))}
      </div>

      {/* Cars list */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {filteredCars.length === 0 ? (
          <EmptyState
            compact
            title={isArabic ? "لا توجد مركبات مطابقة" : "No matching cars"}
            description={
              isArabic
                ? "غيّر الموقع أو الفلتر لعرض كافة المركبات."
                : "Adjust the place or status filter to view fleet vehicles."
            }
          />
        ) : (
          <ul className="divide-y divide-hairline">
            {filteredCars.map((car) => (
              <CarRow
                key={car.id}
                car={car}
                isArabic={isArabic}
                selected={car.driverId === selectedDriverId}
                onSelect={() => {
                  onSelectDriver(car.driverId);
                  getMapController()?.focusConvoy(`driver:${car.driverId}`);
                  if (car.vipId) onSelectVip(car.vipId);
                }}
                onLocate={() => {
                  onSelectDriver(car.driverId);
                  getMapController()?.focusConvoy(`driver:${car.driverId}`);
                }}
                onAdvance={() => onAdvanceCarRing(car.driverId)}
                onReassign={(nextSite) => onReassignCarSite(car.driverId, nextSite)}
              />
            ))}
          </ul>
        )}
      </div>
    </PanelFrame>
  );
}

function CarRow({
  car,
  isArabic,
  selected,
  onSelect,
  onLocate,
  onAdvance,
  onReassign
}: {
  car: CarRowModel;
  isArabic: boolean;
  selected: boolean;
  onSelect: () => void;
  onLocate: () => void;
  onAdvance: () => void;
  onReassign: (siteCode: string) => void;
}) {
  const reduced = useReducedMotion();
  const [pulseKey, setPulseKey] = useState(0);
  useLiveEvent("geofence:transition", (payload) => {
    if (payload.driverId === car.driverId && payload.direction === "APPROACHING") {
      setPulseKey((k) => k + 1);
    }
  });
  useEffect(() => {
    if (!pulseKey) return;
    const id = window.setTimeout(() => setPulseKey(0), 800);
    return () => window.clearTimeout(id);
  }, [pulseKey]);

  const ringLabel = pick(RING_LABEL[car.ring], isArabic);

  return (
    <li
      data-car-row={car.driverId}
      className={cn(
        "relative px-2.5 py-2 transition-colors",
        selected ? "bg-gold-500/12" : "hover:bg-white/[0.03]"
      )}
    >
      {pulseKey && !reduced ? (
        <motion.span
          key={pulseKey}
          variants={livePulse}
          initial="initial"
          animate="animate"
          className="pointer-events-none absolute inset-1 rounded-lg border border-gold-500/60"
          aria-hidden
        />
      ) : null}

      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={onSelect}
          aria-pressed={selected}
          className="min-w-0 flex-1 text-start focus-visible:outline-none focus-visible:shadow-focus"
        >
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                "truncate text-xs font-bold",
                selected ? "text-gold-300" : "text-ink"
              )}
            >
              {car.callsign}
            </span>
            {car.isVip ? (
              <Shield className="size-3 shrink-0 text-gold-300" aria-hidden />
            ) : null}
            <span className="shrink-0 rounded border border-gold-500/30 bg-gold-500/10 px-1.5 py-0.2 text-[10px] font-semibold text-gold-300">
              {shortSiteLabel(car.dedicatedSiteCode, isArabic)}
            </span>
          </div>
          <p className="mt-0.5 truncate text-[11px] text-ink-muted">
            {car.vehicleDetail}
          </p>
        </button>

        <div className="flex shrink-0 flex-col items-end gap-1">
          <RingDots depth={car.depth} label={ringLabel} held={car.held} isArabic={isArabic} />
          <div className="font-tnum flex items-baseline gap-1.5 text-[11px]" dir="ltr">
            <span
              className={cn(
                "font-bold",
                car.speedKmh > 0 ? "text-ok" : "text-ink-faint"
              )}
            >
              {car.speedKmh > 0 ? `${car.speedKmh}` : "—"}{" "}
              <span className="font-normal text-ink-muted">
                {isArabic ? "كم/س" : "km/h"}
              </span>
            </span>
            {car.etaSeconds > 0 ? (
              <span className="text-ink-muted">
                {formatMmSs(car.etaSeconds * 1000)}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {/* Inline quick actions */}
      <div className="mt-1.5 flex items-center justify-between gap-1.5">
        <select
          aria-label={
            isArabic
              ? `تغيير الموقع المخصص لـ ${car.callsign}`
              : `Dedicated place for ${car.callsign}`
          }
          value={car.dedicatedSiteCode}
          onChange={(e) => onReassign(e.target.value)}
          className="h-6 rounded border border-hairline bg-surface-1 px-1.5 text-[11px] text-ink-muted hover:border-gold-500/50 focus-visible:outline-none focus-visible:shadow-focus"
        >
          {WARROOM_SITES.map((s) => (
            <option key={s.code} value={s.code}>
              {isArabic ? s.shortAr : s.shortEn}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onLocate}
            aria-label={isArabic ? `تحديد ${car.callsign}` : `Locate ${car.callsign}`}
            className="inline-flex h-6 items-center gap-1 rounded border border-hairline bg-surface-1 px-1.5 text-[11px] font-semibold text-ink-muted hover:border-gold-500/50 hover:text-ink focus-visible:outline-none focus-visible:shadow-focus"
          >
            <Crosshair className="size-3" aria-hidden />
            <span>{isArabic ? "موقع" : "Locate"}</span>
          </button>
          {car.ring !== "DOCKED_BAY" ? (
            <button
              type="button"
              onClick={onAdvance}
              aria-label={isArabic ? `تقديم حلقة ${car.callsign}` : `Advance ring for ${car.callsign}`}
              className="inline-flex h-6 items-center gap-0.5 rounded border border-gold-500/35 bg-gold-500/10 px-1.5 text-[11px] font-semibold text-gold-300 hover:bg-gold-500/20 focus-visible:outline-none focus-visible:shadow-focus"
            >
              <ArrowRight className="size-3 rtl:rotate-180" aria-hidden />
              <span>{isArabic ? "تقدم" : "Step"}</span>
            </button>
          ) : null}
        </div>
      </div>
    </li>
  );
}

function RingDots({
  depth,
  label,
  held,
  isArabic
}: {
  depth: number;
  label: string;
  held: boolean;
  isArabic: boolean;
}) {
  return (
    <span className="flex items-center gap-1.5" title={label} aria-label={label}>
      {held ? (
        <span className="rounded bg-warn/20 px-1 text-[10px] font-bold text-warn">
          {isArabic ? "تعليق" : "HOLD"}
        </span>
      ) : null}
      <span className="text-[11px] text-ink-muted">{label}</span>
      <span className="flex items-center gap-0.5" dir="ltr" aria-hidden>
        {GEOFENCE_RING_ORDER.map((ring, i) => {
          const filled = i < depth;
          return (
            <span
              key={ring}
              className={cn(
                "size-1.5 rounded-full transition-colors duration-slow",
                !filled && "bg-white/10"
              )}
              style={
                filled
                  ? { backgroundColor: GEOFENCE_RING_META[ring].color }
                  : undefined
              }
            />
          );
        })}
      </span>
    </span>
  );
}
