import { useEffect, useState, type RefObject } from "react";
import { BookOpen, Crown, Volume2, VolumeX, X } from "lucide-react";
import type { Driver } from "@shared/domain";
import { Badge, ConnectionDot, IconButton, Kbd, Tooltip } from "../ui";
import { SaduRibbon } from "../ui/SaduRibbon";
import { ArcGauge } from "../charts";
import { fleetUtilisation } from "../../lib/metrics";
import type { DirectorState } from "../../lib/demo/director";
import { formatClock, formatTMinus } from "./format";
import { EventScheduleBar, type EventScheduleBarProps } from "./EventScheduleBar";

/**
 * War Room v2 2-tier slim masthead (48px) + Dedicated Event Schedule Top Bar (36px).
 * Replaces the standalone Heartbeat panel with an inline SLA pulse pill and adds a
 * direct Briefing reopen button while preserving Riyadh clock, T-minus and fleet gauge.
 */
export function WarRoomHeader({
  isArabic,
  isDemoMode,
  state,
  drivers,
  muted,
  onToggleMute,
  onClose,
  slaPercent,
  delayedCount,
  onOpenBriefing,
  briefingButtonRef,
  scheduleBar
}: {
  isArabic: boolean;
  isDemoMode: boolean;
  state: DirectorState;
  drivers: Driver[];
  muted: boolean;
  onToggleMute: () => void;
  onClose: () => void;
  slaPercent?: number;
  delayedCount?: number;
  onOpenBriefing?: () => void;
  briefingButtonRef?: RefObject<HTMLButtonElement | null>;
  scheduleBar?: Omit<EventScheduleBarProps, "isArabic" | "nowMs">;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const fleet = fleetUtilisation(drivers);
  const tminus = formatTMinus(state.landingAt, now);
  const scripted = isDemoMode && state.scriptId !== null;
  const activeTotal = Math.max(0, fleet.total - fleet.offline);

  return (
    <header className="relative flex shrink-0 flex-col border-b border-hairline bg-surface-1/95">
      <div className="pointer-events-none absolute inset-x-0 top-0 opacity-75">
        <SaduRibbon variant="hairline" />
      </div>

      <div className="flex h-12 items-center gap-3 px-3 sm:gap-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-gold-500/40 bg-gold-500/10 text-gold-300">
            <Crown className="size-4" strokeWidth={1.6} />
          </span>
          <div className="min-w-0 leading-tight">
            <p className="truncate text-xs font-bold uppercase tracking-label text-gold-300 rtl:normal-case rtl:tracking-normal">
              {isArabic ? "مركز العمليات" : "Operations Center"}
            </p>
            <p className="hidden truncate text-[11px] text-ink-muted sm:block">
              {isArabic
                ? "الرياض · المملكة العربية السعودية"
                : "Riyadh · Kingdom of Saudi Arabia"}
            </p>
          </div>
        </div>

        <div className="flex items-baseline gap-1.5" dir="ltr">
          <time className="font-tnum text-lg font-bold text-ink" aria-live="off">
            {formatClock(now)}
          </time>
          <span className="text-[11px] font-semibold uppercase tracking-label text-ink-muted">
            AST
          </span>
        </div>

        <div className="hidden items-baseline gap-2 leading-tight md:flex">
          <span className="text-[11px] font-semibold uppercase tracking-label text-ink-muted">
            {isArabic ? "الهبوط" : "VIP landing"}
          </span>
          <span
            className={`font-tnum text-sm font-bold ${
              tminus.phase === "after"
                ? "text-ok"
                : tminus.phase === "before"
                  ? "text-gold-300"
                  : "text-ink-muted"
            }`}
            dir="ltr"
          >
            {tminus.text}
          </span>
        </div>

        <div className="ms-auto flex items-center gap-2 sm:gap-3">
          {scripted ? (
            <Badge tone="gold" dot>
              {isArabic ? "عرض موجّه" : "Directed demo"}
            </Badge>
          ) : (
            <Badge tone="ok" dot>
              {isArabic ? "بث حي" : "Live"}
            </Badge>
          )}

          {typeof slaPercent === "number" ? (
            <span
              className={`hidden items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-bold xl:inline-flex ${
                (delayedCount ?? 0) > 0
                  ? "border-warn/45 bg-warn/10 text-warn"
                  : "border-ok/35 bg-ok/10 text-ok"
              }`}
            >
              <span>{isArabic ? "الالتزام" : "SLA"}</span>
              <bdi dir="ltr" className="font-tnum">
                {slaPercent}%
              </bdi>
            </span>
          ) : null}

          <div className="hidden lg:block">
            <ConnectionDot showLabel />
          </div>

          <div className="flex items-center gap-1.5">
            <ArcGauge value={fleet.percent} size={34} tone="gold" />
            <div className="leading-tight">
              <p className="text-[11px] font-semibold uppercase tracking-label text-ink-muted">
                {isArabic ? "الأسطول" : "Fleet"}
              </p>
              <p className="font-tnum text-xs font-bold text-ink">
                <bdi dir="ltr">
                  {fleet.active}/{activeTotal}
                </bdi>
              </p>
            </div>
          </div>

          {onOpenBriefing ? (
            <button
              ref={briefingButtonRef}
              type="button"
              data-open-briefing
              onClick={onOpenBriefing}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-gold-500/45 bg-gold-500/12 px-2.5 text-xs font-semibold text-gold-300 transition-colors hover:bg-gold-500/20 focus-visible:outline-none focus-visible:shadow-focus"
            >
              <BookOpen className="size-3.5" aria-hidden />
              <span>{isArabic ? "الإحاطة" : "Briefing"}</span>
            </button>
          ) : null}

          <Tooltip
            content={
              <span className="flex items-center gap-2">
                {isArabic ? "كتم الصوت" : "Mute audio"} <Kbd>M</Kbd>
              </span>
            }
          >
            <IconButton
              label={
                muted
                  ? isArabic
                    ? "تشغيل الصوت"
                    : "Unmute"
                  : isArabic
                    ? "كتم الصوت"
                    : "Mute"
              }
              variant="ghost"
              size="sm"
              aria-pressed={muted}
              onClick={onToggleMute}
            >
              {muted ? (
                <VolumeX className="size-4" />
              ) : (
                <Volume2 className="size-4" />
              )}
            </IconButton>
          </Tooltip>

          <Tooltip
            content={
              <span className="flex items-center gap-2">
                {isArabic ? "إغلاق" : "Close"} <Kbd>Esc</Kbd>
              </span>
            }
          >
            <IconButton
              label={isArabic ? "إغلاق غرفة العمليات" : "Close War Room"}
              variant="ghost"
              size="sm"
              onClick={onClose}
            >
              <X className="size-4" />
            </IconButton>
          </Tooltip>
        </div>
      </div>

      {scheduleBar ? (
        <EventScheduleBar isArabic={isArabic} nowMs={now} {...scheduleBar} />
      ) : null}
    </header>
  );
}
