import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Link2,
  Link2Off,
  Lock,
  PauseCircle,
  Plus,
  RotateCcw,
  Sparkles
} from "lucide-react";
import { useReducedMotion } from "motion/react";
import {
  GEOFENCE_RING_META,
  GEOFENCE_RING_ORDER,
  type GeofenceRingName
} from "@shared/constants";
import type { Driver } from "@shared/domain";
import { cn } from "../../lib/cn";
import { useLiveEvent } from "../../lib/liveEvents";
import { radarPlots } from "../../lib/metrics";
import { PanelFrame } from "./PanelFrame";
import { RING_LABEL, pick, ringColor } from "./shared";
import {
  WARROOM_SITES,
  shortSiteLabel,
  type CarRowModel,
  type SiteRule,
  type SmartRadarSuggestion
} from "./useWarRoomCommand";

const SIZE = 210;
const R = SIZE / 2 - 12;
const BLIP_PULSE_MS = 1600;

/**
 * War Room v2 Interactive Command Ring Radar.
 * Bidirectionally linked to Status of Cars, Tactical Map, and Active Mission Log.
 * Supports site tabs, clickable concentric ring hit bands, clickable blips,
 * Smart Link ON/OFF, site-scoped Hold Approach & VIP Bay Lock directives, and
 * contextual Smart Actions (Relieve Congestion / Auto-Dispatch Nearest Car).
 */
export function RadarSweep({
  isArabic,
  drivers,
  cars,
  siteCode,
  activeRing,
  selectedDriverId,
  radarLinkEnabled,
  ringRule,
  smartSuggestion,
  onSelectSite,
  onSelectRing,
  onSelectDriver,
  onToggleLink,
  onResetScope,
  onToggleDirective,
  onExecuteSmartAction,
  onAdvanceSelectedCar,
  onCreateTaskForCar
}: {
  isArabic: boolean;
  drivers: Driver[];
  cars: CarRowModel[];
  siteCode: string;
  activeRing: GeofenceRingName | null;
  selectedDriverId: string | null;
  radarLinkEnabled: boolean;
  ringRule: SiteRule;
  smartSuggestion: SmartRadarSuggestion;
  onSelectSite: (siteCode: string) => void;
  onSelectRing: (siteCode: string, ring: GeofenceRingName | null) => void;
  onSelectDriver: (driverId: string) => void;
  onToggleLink: () => void;
  onResetScope: () => void;
  onToggleDirective: (siteCode: string, kind: "hold" | "vip") => void;
  onExecuteSmartAction: () => void;
  onAdvanceSelectedCar: (driverId: string) => void;
  onCreateTaskForCar: (car: CarRowModel) => void;
}) {
  const reduced = useReducedMotion();
  const data = useMemo(
    () => radarPlots(drivers, siteCode),
    [drivers, siteCode]
  );
  const [pulsing, setPulsing] = useState<Record<string, number>>({});

  useLiveEvent(
    "geofence:transition",
    useCallback((payload) => {
      setPulsing((p) => ({ ...p, [payload.driverId]: Date.now() }));
    }, [])
  );
  useEffect(() => {
    const ids = Object.keys(pulsing);
    if (!ids.length) return;
    const id = window.setTimeout(() => {
      const cutoff = Date.now() - BLIP_PULSE_MS;
      setPulsing((p) =>
        Object.fromEntries(Object.entries(p).filter(([, at]) => at > cutoff))
      );
    }, BLIP_PULSE_MS);
    return () => window.clearTimeout(id);
  }, [pulsing]);

  const cx = SIZE / 2;
  const cy = SIZE / 2;
  const siteShort = shortSiteLabel(siteCode, isArabic);
  const selectedCar = selectedDriverId
    ? cars.find((c) => c.driverId === selectedDriverId) ?? null
    : null;

  const ringCounts = useMemo(() => {
    const counts: Record<GeofenceRingName, number> = {
      OUTER_APPROACH: 0,
      STAGING_HOLD: 0,
      CURBSIDE_GATE: 0,
      DOCKED_BAY: 0
    };
    for (const c of cars) {
      if (c.physicalSiteCode === siteCode && c.ring !== "OUTSIDE") {
        counts[c.ring]++;
      }
    }
    return counts;
  }, [cars, siteCode]);

  const siteMeta = WARROOM_SITES.find((s) => s.code === siteCode) ?? WARROOM_SITES[0];

  return (
    <PanelFrame
      panelId="radar"
      title={isArabic ? "رادار النطاق الذكي" : "Command Ring Radar"}
      className="shrink-0"
      bodyClassName="flex flex-col gap-2 px-2.5 pb-2.5 pt-2"
      trailing={
        <div className="flex items-center gap-1">
          <button
            type="button"
            data-radar-link-toggle
            aria-pressed={radarLinkEnabled}
            onClick={onToggleLink}
            title={
              radarLinkEnabled
                ? isArabic
                  ? "الربط الذكي مفعل — يزامن جميع اللوحات"
                  : "Smart Link ON — syncs Map, Cars & Mission Log"
                : isArabic
                  ? "الربط الذكي متوقف — استكشاف مستقل للرادار"
                  : "Smart Link OFF — inspect radar independently"
            }
            className={cn(
              "inline-flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] font-bold transition-colors focus-visible:outline-none focus-visible:shadow-focus",
              radarLinkEnabled
                ? "border-ok/45 bg-ok/15 text-ok"
                : "border-hairline bg-surface-1 text-ink-muted hover:text-ink"
            )}
          >
            {radarLinkEnabled ? (
              <Link2 className="size-3" aria-hidden />
            ) : (
              <Link2Off className="size-3" aria-hidden />
            )}
            <span>
              {radarLinkEnabled
                ? isArabic
                  ? "ربط"
                  : "Link ON"
                : isArabic
                  ? "مستقل"
                  : "Link OFF"}
            </span>
          </button>
          <button
            type="button"
            onClick={onResetScope}
            aria-label={isArabic ? "إعادة ضبط النطاق" : "Reset scope"}
            title={isArabic ? "إعادة ضبط النطاق" : "Reset scope"}
            className="grid size-6 place-items-center rounded border border-hairline bg-surface-1 text-ink-muted hover:border-gold-500/50 hover:text-ink focus-visible:outline-none focus-visible:shadow-focus"
          >
            <RotateCcw className="size-3" aria-hidden />
          </button>
        </div>
      }
    >
      {/* Site switcher tabs */}
      <div
        role="group"
        aria-label={isArabic ? "اختيار موقع الرادار" : "Radar site"}
        className="grid grid-cols-4 gap-1"
      >
        {WARROOM_SITES.map((s) => {
          const active = s.code === siteCode;
          return (
            <button
              key={s.code}
              type="button"
              aria-pressed={active}
              onClick={() => onSelectSite(s.code)}
              className={cn(
                "min-h-6 truncate rounded border px-1.5 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:shadow-focus",
                active
                  ? "border-gold-500 bg-gold-500/20 text-gold-300"
                  : "border-hairline bg-surface-1 text-ink-muted hover:text-ink"
              )}
            >
              {isArabic ? s.shortAr : s.shortEn}
            </button>
          );
        })}
      </div>

      {/* Polar SVG + accessible ring count controls side by side */}
      <div className="grid grid-cols-[minmax(126px,1fr)_auto] items-center gap-2">
        <div
          role="group"
          aria-label={`${siteShort} ${isArabic ? "رادار النطاق" : "ring radar"}`}
          className="flex justify-center"
        >
          <svg
            viewBox={`0 0 ${SIZE} ${SIZE}`}
            className="aspect-square h-[clamp(124px,18vh,182px)] w-auto"
            style={{ direction: "ltr" }}
          >
            <defs>
              <radialGradient id="radar-bg-v2" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="rgba(201,164,76,0.12)" />
                <stop offset="100%" stopColor="rgba(201,164,76,0)" />
              </radialGradient>
              <linearGradient id="radar-sweep-v2" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="rgba(201,164,76,0)" />
                <stop offset="100%" stopColor="rgba(201,164,76,0.34)" />
              </linearGradient>
            </defs>
            <circle
              cx={cx}
              cy={cy}
              r={R}
              fill="url(#radar-bg-v2)"
              className="stroke-hairline"
              strokeWidth={1}
            />
            <line
              x1={cx}
              y1={cy - R}
              x2={cx}
              y2={cy + R}
              stroke="rgba(255,255,255,0.06)"
            />
            <line
              x1={cx - R}
              y1={cy}
              x2={cx + R}
              y2={cy}
              stroke="rgba(255,255,255,0.06)"
            />

            {/* Concentric rings with wide clickable hit bands */}
            {data
              ? [...data.rings].reverse().map((ring) => {
                  const meta = GEOFENCE_RING_META[ring.ring];
                  const selected = activeRing === ring.ring;
                  const rPx = ring.radial * R;
                  return (
                    <g key={ring.ring}>
                      <circle
                        cx={cx}
                        cy={cy}
                        r={rPx}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={16}
                        className="cursor-pointer"
                        onClick={() => onSelectRing(siteCode, ring.ring)}
                      >
                        <title>
                          {`${siteShort} · ${pick(RING_LABEL[ring.ring], isArabic)}`}
                        </title>
                      </circle>
                      <circle
                        cx={cx}
                        cy={cy}
                        r={rPx}
                        fill={selected ? meta.color : "none"}
                        fillOpacity={selected ? 0.14 : 0}
                        stroke={selected ? "#E6CC85" : meta.color}
                        strokeOpacity={selected ? 1 : 0.6}
                        strokeWidth={selected ? meta.weight + 1.5 : meta.weight}
                        strokeDasharray={meta.dashArray ?? undefined}
                        className="pointer-events-none transition-all"
                      />
                    </g>
                  );
                })
              : null}

            {/* Sweep */}
            {!reduced ? (
              <g
                className="pointer-events-none animate-radar-sweep"
                style={{ transformOrigin: `${cx}px ${cy}px` }}
              >
                <path
                  d={`M ${cx} ${cy} L ${cx + R} ${cy} A ${R} ${R} 0 0 0 ${cx + R * Math.cos(-Math.PI / 3)} ${cy + R * Math.sin(-Math.PI / 3)} Z`}
                  fill="url(#radar-sweep-v2)"
                />
                <line
                  x1={cx}
                  y1={cy}
                  x2={cx + R}
                  y2={cy}
                  stroke="#C9A44C"
                  strokeOpacity={0.8}
                  strokeWidth={1.2}
                />
              </g>
            ) : null}

            {/* Clickable vehicle blips */}
            {data?.plots.map((p) => {
              const a = ((p.bearingDeg - 90) * Math.PI) / 180;
              const x = cx + p.radial * R * Math.cos(a);
              const y = cy + p.radial * R * Math.sin(a);
              const color = ringColor(p.ring);
              const selected = p.driverId === selectedDriverId;
              const pulse = Boolean(pulsing[p.driverId]);
              return (
                <g
                  key={p.driverId}
                  transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`}
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectDriver(p.driverId);
                  }}
                >
                  {pulse ? (
                    <circle
                      r={5}
                      fill="none"
                      stroke={color}
                      strokeWidth={1.5}
                      className="radar-blip-pulse"
                    />
                  ) : null}
                  <circle r={11} fill="transparent" />
                  <circle
                    r={selected ? 5.5 : 4}
                    fill={color}
                    stroke={selected ? "#E6CC85" : "#03050C"}
                    strokeWidth={selected ? 2 : 1.2}
                  />
                  <title>{`${p.name} · ${pick(RING_LABEL[p.ring], isArabic)} · ${p.distanceMeters} m`}</title>
                </g>
              );
            })}
            <circle cx={cx} cy={cy} r={2.5} fill="#C9A44C" />
          </svg>
        </div>

        {/* Accessible ring selector & count column */}
        <div className="flex flex-col gap-1">
          {GEOFENCE_RING_ORDER.map((ring) => {
            const count = ringCounts[ring];
            const cap = siteMeta.capacity[ring];
            const selected = activeRing === ring;
            return (
              <button
                key={ring}
                type="button"
                aria-pressed={selected}
                onClick={() => onSelectRing(siteCode, ring)}
                className={cn(
                  "flex min-h-6 items-center justify-between gap-2 rounded border px-2 py-0.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:shadow-focus",
                  selected
                    ? "border-gold-500 bg-gold-500/20 text-gold-300"
                    : "border-hairline bg-surface-1 text-ink-muted hover:border-gold-500/40 hover:text-ink"
                )}
              >
                <span className="flex items-center gap-1.5">
                  <span
                    className="size-1.5 rounded-full"
                    style={{ background: ringColor(ring) }}
                    aria-hidden
                  />
                  <span>{pick(RING_LABEL[ring], isArabic)}</span>
                </span>
                <bdi dir="ltr" className="font-tnum font-bold text-ink">
                  {count}/{cap}
                </bdi>
              </button>
            );
          })}
        </div>
      </div>

      {/* Site-scoped Radar Directives */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          data-radar-directive="hold"
          aria-pressed={ringRule.holdApproach}
          onClick={() => onToggleDirective(siteCode, "hold")}
          className={cn(
            "inline-flex min-h-7 items-center justify-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:shadow-focus",
            ringRule.holdApproach
              ? "border-warn bg-warn/20 text-warn"
              : "border-hairline bg-surface-1 text-ink-muted hover:border-gold-500/50 hover:text-ink"
          )}
        >
          <PauseCircle className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">
            {isArabic ? `تعليق: ${siteShort}` : `Hold: ${siteShort}`}
          </span>
        </button>

        <button
          type="button"
          data-radar-directive="vip"
          aria-pressed={ringRule.vipBayLock}
          onClick={() => onToggleDirective(siteCode, "vip")}
          className={cn(
            "inline-flex min-h-7 items-center justify-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:shadow-focus",
            ringRule.vipBayLock
              ? "border-gold-500 bg-gold-500/20 text-gold-300"
              : "border-hairline bg-surface-1 text-ink-muted hover:border-gold-500/50 hover:text-ink"
          )}
        >
          <Lock className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">
            {isArabic ? `مرسى VIP: ${siteShort}` : `VIP lock: ${siteShort}`}
          </span>
        </button>
      </div>

      {/* Dynamic Smart Action Banner */}
      <div
        data-radar-smart-action={smartSuggestion.kind}
        className={cn(
          "flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px]",
          smartSuggestion.kind === "relieve" || smartSuggestion.kind === "protect"
            ? "border-danger/55 bg-danger/10 text-ink"
            : smartSuggestion.kind === "dispatch"
              ? "border-gold-500/55 bg-gold-500/10 text-ink"
              : smartSuggestion.kind === "release"
                ? "border-warn/55 bg-warn/10 text-ink"
                : "border-hairline bg-surface-1/75 text-ink-muted"
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <Sparkles className="size-3.5 shrink-0 text-gold-300" aria-hidden />
          <span className="truncate">
            {smartSuggestion.kind === "relieve"
              ? isArabic
                ? `ازدحام الرصيف في ${siteShort}`
                : `Curbside congestion at ${siteShort}`
              : smartSuggestion.kind === "protect"
                ? isArabic
                  ? `تجاوز سعة المرسى في ${siteShort}`
                  : `Docked bay over capacity at ${siteShort}`
                : smartSuggestion.kind === "dispatch"
                  ? smartSuggestion.car
                    ? isArabic
                      ? `توجيه ${smartSuggestion.car.callsign} للمهمة`
                      : `Dispatch ${smartSuggestion.car.callsign} to task`
                    : isArabic
                      ? "مهمة معلقة دون مركبة متاحة"
                      : "Pending task needs eligible car"
                  : smartSuggestion.kind === "release"
                    ? isArabic
                      ? `تعليق الاقتراب مفعل في ${siteShort}`
                      : `Staging hold active at ${siteShort}`
                    : isArabic
                      ? `تدفق ${siteShort} طبيعي`
                      : `${siteShort} flow nominal`}
          </span>
        </span>

        {smartSuggestion.kind !== "healthy" &&
        !(smartSuggestion.kind === "dispatch" && !smartSuggestion.car) ? (
          <button
            type="button"
            onClick={onExecuteSmartAction}
            className="shrink-0 rounded bg-gold-500 px-2 py-0.5 text-[11px] font-bold text-surface-0 hover:bg-gold-300 focus-visible:outline-none focus-visible:shadow-focus"
          >
            {smartSuggestion.kind === "relieve"
              ? isArabic
                ? "تخفيف"
                : "Relieve"
              : smartSuggestion.kind === "protect"
                ? isArabic
                  ? "تأمين"
                  : "Protect"
                : smartSuggestion.kind === "dispatch"
                  ? isArabic
                    ? "إرسال"
                    : "Dispatch"
                  : isArabic
                    ? "رفع التعليق"
                    : "Release"}
          </button>
        ) : null}
      </div>

      {/* Selected Vehicle Quick Strip */}
      {selectedCar ? (
        <div className="flex items-center justify-between gap-2 rounded-md border border-gold-500/35 bg-surface-1 px-2 py-1 text-[11px]">
          <span className="truncate font-semibold text-gold-300">
            {selectedCar.callsign} · {pick(RING_LABEL[selectedCar.ring], isArabic)}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            {selectedCar.ring !== "DOCKED_BAY" ? (
              <button
                type="button"
                onClick={() => onAdvanceSelectedCar(selectedCar.driverId)}
                className="rounded border border-hairline bg-surface-2 px-1.5 py-0.5 text-[11px] font-semibold text-ink hover:border-gold-500"
              >
                {isArabic ? "تقدم" : "Advance"}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => onCreateTaskForCar(selectedCar)}
              className="inline-flex items-center gap-0.5 rounded border border-gold-500/45 bg-gold-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-gold-300 hover:bg-gold-500/25"
            >
              <Plus className="size-3" aria-hidden />
              <span>{isArabic ? "مهمة" : "Task"}</span>
            </button>
          </div>
        </div>
      ) : null}
    </PanelFrame>
  );
}
