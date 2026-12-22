import { ChevronDown, ChevronUp, Plane } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Badge, EmptyState } from "../ui";
import type { BadgeTone } from "../ui";
import {
  DEMO_FLIGHTS,
  DEMO_VIP_GUESTS,
  FLIGHT_PHASE_LABEL,
  type FlightPhase
} from "../../lib/demo/data";
import { fade } from "../../lib/motion";
import { PanelFrame } from "./PanelFrame";

const phaseTone: Record<FlightPhase, BadgeTone> = {
  INBOUND: "info",
  FINAL_APPROACH: "warn",
  LANDED: "ok",
  CHAUFFEUR_READY: "gold",
  DEPARTED_AIRPORT: "neutral"
};

/**
 * Inbound VIP flights. Supports a collapsible header strip so Status of Cars
 * and its integrated Dedicated Places matrix get maximum vertical space on
 * 1280x720 and 1440x900 screens.
 */
export function FlightBoard({
  isArabic,
  scripted,
  phases,
  collapsed = false,
  onToggleCollapse
}: {
  isArabic: boolean;
  scripted: boolean;
  phases: Record<string, FlightPhase>;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}) {
  const landedCount = scripted
    ? DEMO_FLIGHTS.filter((f) => {
        const p = phases[f.flightNo] ?? f.phase;
        return p === "LANDED" || p === "CHAUFFEUR_READY" || p === "DEPARTED_AIRPORT";
      }).length
    : 0;

  return (
    <PanelFrame
      panelId="flightBoard"
      title={isArabic ? "لوحة الرحلات" : "Flight board"}
      icon={<Plane />}
      className={collapsed ? "shrink-0" : "max-h-[210px] shrink-0"}
      trailing={
        <div className="flex items-center gap-1.5">
          {scripted ? (
            <span className="font-tnum text-[11px] text-ink-muted">
              <bdi dir="ltr">
                {landedCount}/{DEMO_FLIGHTS.length}
              </bdi>
            </span>
          ) : null}
          {onToggleCollapse ? (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-expanded={!collapsed}
              aria-label={
                collapsed
                  ? isArabic
                    ? "توسيع لوحة الرحلات"
                    : "Expand flight board"
                  : isArabic
                    ? "طي لوحة الرحلات"
                    : "Collapse flight board"
              }
              className="grid size-6 place-items-center rounded border border-hairline bg-surface-1 text-ink-muted hover:border-gold-500/50 hover:text-ink"
            >
              {collapsed ? (
                <ChevronDown className="size-3.5" aria-hidden />
              ) : (
                <ChevronUp className="size-3.5" aria-hidden />
              )}
            </button>
          ) : null}
        </div>
      }
    >
      {collapsed ? null : !scripted ? (
        <EmptyState
          compact
          title={isArabic ? "لا يوجد تدفق رحلات" : "No flight feed"}
          description={
            isArabic
              ? "يظهر جدول الرحلات أثناء العرض الموجّه."
              : "Flights appear during a directed demo."
          }
          className="h-full"
        />
      ) : (
        <ul className="divide-y divide-hairline">
          {DEMO_FLIGHTS.map((flight) => {
            const phase = phases[flight.flightNo] ?? flight.phase;
            const vip = DEMO_VIP_GUESTS.find((g) => g.id === flight.vipId);
            const label = FLIGHT_PHASE_LABEL[phase];
            return (
              <li
                key={flight.flightNo}
                className="flex items-center gap-3 px-3 py-1.5"
              >
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="flex items-baseline gap-2">
                    <span
                      className="font-tnum text-xs font-bold text-ink"
                      dir="ltr"
                    >
                      {flight.flightNo}
                    </span>
                    <span className="truncate text-xs text-ink-muted">
                      {isArabic ? flight.airline.ar : flight.airline.en}
                    </span>
                  </div>
                  <p className="truncate text-[11px] text-ink-muted">
                    {isArabic ? flight.origin.ar : flight.origin.en} ·{" "}
                    {isArabic ? flight.gate.ar : flight.gate.en}
                    {vip ? ` · ${isArabic ? vip.nameAr : vip.nameEn}` : ""}
                  </p>
                </div>
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.div
                    key={phase}
                    variants={fade}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                  >
                    <Badge
                      tone={phaseTone[phase]}
                      dot={phase === "LANDED" || phase === "CHAUFFEUR_READY"}
                    >
                      {isArabic ? label.ar : label.en}
                    </Badge>
                  </motion.div>
                </AnimatePresence>
              </li>
            );
          })}
        </ul>
      )}
    </PanelFrame>
  );
}
