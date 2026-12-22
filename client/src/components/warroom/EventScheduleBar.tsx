import { useEffect, useMemo, useRef } from "react";
import { CalendarClock, ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import { cn } from "../../lib/cn";
import {
  NEXT_TASK_STATUS,
  classifyScheduleBucket,
  currentRiyadhMinutes,
  parseHhMmMinutes,
  shortSiteLabel,
  type WarRoomScheduleFilter,
  type WarRoomTask
} from "./useWarRoomCommand";
import { RING_LABEL, pick, taskStatusLabel } from "./shared";

export type EventScheduleBarProps = {
  isArabic: boolean;
  nowMs: number;
  tasks: WarRoomTask[];
  selectedTaskId: string | null;
  filter: WarRoomScheduleFilter;
  onFilterChange: (next: WarRoomScheduleFilter) => void;
  drawerOpen: boolean;
  onToggleDrawer: () => void;
  onSelectTask: (taskId: string) => void;
  onAdvanceTask: (taskId: string) => void;
  onScheduleQuickAdd: () => void;
  carLabelById: (driverId: string | null) => string;
};

/**
 * Slim 36px Dedicated Event Schedule strip integrated directly into the
 * War Room top bar, plus a floating 3-column Full Schedule Drawer overlay.
 * Shows Past (completed), Now (active/delayed), and Next (upcoming with live
 * countdown) tasks chronologically without consuming map height.
 */
export function EventScheduleBar({
  isArabic,
  nowMs,
  tasks,
  selectedTaskId,
  filter,
  onFilterChange,
  drawerOpen,
  onToggleDrawer,
  onSelectTask,
  onAdvanceTask,
  onScheduleQuickAdd,
  carLabelById
}: EventScheduleBarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const nowMinutes = currentRiyadhMinutes(nowMs);
  const arrow = isArabic ? "←" : "→";

  const { scheduled, past, now, next, nextUpId, visible } = useMemo(() => {
    const items = tasks
      .filter((t) => !t.directive && t.status !== "CANCELLED")
      .sort((a, b) => parseHhMmMinutes(a.scheduledAt) - parseHhMmMinutes(b.scheduledAt));
    const p = items.filter((t) => classifyScheduleBucket(t, nowMinutes) === "past");
    const n = items.filter((t) => classifyScheduleBucket(t, nowMinutes) === "now");
    const nx = items.filter((t) => classifyScheduleBucket(t, nowMinutes) === "next");
    const upNext = nx[0]?.id ?? null;
    const vis =
      filter === "all"
        ? items
        : items.filter((t) => classifyScheduleBucket(t, nowMinutes) === filter);
    return { scheduled: items, past: p, now: n, next: nx, nextUpId: upNext, visible: vis };
  }, [tasks, nowMinutes, filter]);

  // Smooth horizontal wheel scroll preserving position across ticks.
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      e.preventDefault();
      el.scrollLeft += (isArabic ? -1 : 1) * (e.deltaY || e.deltaX);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [isArabic]);

  // Keep the UP NEXT node in view when filter or nextUpId changes.
  useEffect(() => {
    const el = trackRef.current?.querySelector<HTMLElement>("[data-up-next='true']");
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [filter, nextUpId, isArabic]);

  const titleOf = (t: WarRoomTask) => (isArabic && t.titleAr ? t.titleAr : t.title);
  const countdownText = (hhmm: string) => {
    const diff = parseHhMmMinutes(hhmm) - nowMinutes;
    if (diff <= 0) return isArabic ? "مستحقة" : "due";
    return isArabic ? `خلال ${diff}د` : `in ${diff}m`;
  };

  const filters: Array<{ id: WarRoomScheduleFilter; label: string; count: number }> = [
    { id: "all", label: isArabic ? "الكل" : "All", count: scheduled.length },
    { id: "past", label: isArabic ? "المنجزة" : "Past", count: past.length },
    { id: "now", label: isArabic ? "الجارية" : "Now", count: now.length },
    { id: "next", label: isArabic ? "القادمة" : "Next", count: next.length }
  ];

  return (
    <>
      <div
        role="region"
        aria-label={isArabic ? "جدول الفعالية" : "Event schedule"}
        data-warroom-schedule-bar
        className="flex h-9 shrink-0 items-center gap-2 border-t border-hairline bg-surface-0/95 px-3 text-xs"
      >
        <span className="hidden shrink-0 items-center gap-1.5 font-bold text-gold-300 xl:inline-flex">
          <CalendarClock className="size-3.5 text-gold-500" aria-hidden />
          {isArabic ? "جدول الفعالية" : "Event Schedule"}
        </span>

        <div className="flex shrink-0 items-center gap-1 border-e border-hairline pe-2">
          {filters.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => onFilterChange(f.id)}
              className={cn(
                "min-h-6 rounded px-2 py-0.5 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:shadow-focus",
                filter === f.id
                  ? "border border-gold-500/60 bg-gold-500/15 text-gold-300"
                  : "border border-hairline bg-surface-1 text-ink-muted hover:text-ink"
              )}
            >
              {f.label}{" "}
              <bdi dir="ltr" className="font-tnum">
                ({f.count})
              </bdi>
            </button>
          ))}
        </div>

        <div
          ref={trackRef}
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {visible.length === 0 ? (
            <span className="text-[11px] text-ink-faint">
              {isArabic ? "لا مهام مجدولة في هذا القسم" : "No scheduled tasks in this bucket"}
            </span>
          ) : (
            visible.map((t, idx) => {
              const bucket = classifyScheduleBucket(t, nowMinutes);
              const isUpNext = t.id === nextUpId;
              const selected = t.id === selectedTaskId;
              return (
                <div key={t.id} className="flex shrink-0 items-center gap-1">
                  {idx > 0 ? <span className="h-px w-1.5 bg-white/15" aria-hidden /> : null}
                  <button
                    type="button"
                    data-up-next={isUpNext ? "true" : undefined}
                    data-schedule-node={t.id}
                    aria-pressed={selected}
                    title={`${t.scheduledAt} · ${titleOf(t)} · ${shortSiteLabel(t.siteCode, isArabic)}`}
                    onClick={() => onSelectTask(t.id)}
                    className={cn(
                      "inline-flex min-h-6 shrink-0 items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:shadow-focus",
                      t.delayed
                        ? "border-danger/60 bg-danger/15 text-ink"
                        : bucket === "past"
                          ? "border-ok/30 bg-ok/10 text-ink-muted"
                          : isUpNext
                            ? "border-gold-500 bg-gold-500/15 text-gold-300"
                            : bucket === "now"
                              ? "border-info/45 bg-info/10 text-ink"
                              : "border-hairline bg-surface-1 text-ink-muted hover:border-gold-500/50",
                      selected && "ring-1 ring-gold-300"
                    )}
                  >
                    <span
                      className={cn(
                        "font-bold",
                        t.delayed
                          ? "text-danger"
                          : bucket === "past"
                            ? "text-ok"
                            : bucket === "now"
                              ? "text-info"
                              : "text-gold-300"
                      )}
                    >
                      {t.delayed
                        ? isArabic
                          ? "متأخرة"
                          : "DELAY"
                        : bucket === "past"
                          ? isArabic
                            ? "✓ تم"
                            : "✓ DONE"
                          : bucket === "now"
                            ? isArabic
                              ? "● الآن"
                              : "● NOW"
                            : isUpNext
                              ? `${arrow} ${isArabic ? "التالي" : "NEXT"}`
                              : arrow}
                    </span>
                    <bdi dir="ltr" className="font-tnum font-semibold text-ink-muted">
                      {t.scheduledAt}
                    </bdi>
                    {bucket !== "past" ? (
                      <span
                        className={cn(
                          "truncate",
                          isUpNext
                            ? "max-w-[115px] font-semibold text-gold-100"
                            : "max-w-[80px] 2xl:max-w-[150px]"
                        )}
                      >
                        {titleOf(t)}
                      </span>
                    ) : null}
                    {isUpNext ? (
                      <span className="font-tnum font-bold text-gold-300">
                        <bdi dir="ltr">{countdownText(t.scheduledAt)}</bdi>
                      </span>
                    ) : null}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <button
          type="button"
          data-schedule-drawer-toggle
          aria-expanded={drawerOpen}
          onClick={onToggleDrawer}
          className={cn(
            "inline-flex min-h-6 shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:shadow-focus",
            drawerOpen
              ? "border-gold-500 bg-gold-500/15 text-gold-300"
              : "border-hairline bg-surface-1 text-ink-muted hover:border-gold-500/50 hover:text-ink"
          )}
        >
          {drawerOpen ? <ChevronUp className="size-3" aria-hidden /> : <ChevronDown className="size-3" aria-hidden />}
          <span>{isArabic ? "الجدول الكامل" : "Full schedule"}</span>
          <bdi dir="ltr" className="font-tnum">
            ({scheduled.length})
          </bdi>
        </button>
      </div>

      {drawerOpen ? (
        <section
          role="dialog"
          aria-label={isArabic ? "الجدول الكامل للفعالية" : "Full event schedule"}
          data-warroom-schedule-drawer
          className="fixed inset-x-3 top-[86px] z-[1150] flex max-h-[min(64vh,480px)] flex-col overflow-hidden rounded-xl border border-gold-500/50 bg-surface-1/98 shadow-2xl backdrop-blur-md"
        >
          <div className="flex items-center justify-between gap-3 border-b border-hairline bg-surface-2/90 px-4 py-2.5">
            <div className="flex items-center gap-3">
              <strong className="text-sm text-gold-300">
                {isArabic ? "جدول الفعالية الكامل" : "Full Event Schedule"}
              </strong>
              <span className="text-xs text-ink-muted">
                {isArabic ? "المنجزة" : "Past"} <bdi dir="ltr">{past.length}</bdi> ·{" "}
                {isArabic ? "الجارية" : "Now"} <bdi dir="ltr">{now.length}</bdi> ·{" "}
                {isArabic ? "القادمة" : "Next"} <bdi dir="ltr">{next.length}</bdi>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onScheduleQuickAdd}
                className="inline-flex min-h-7 items-center gap-1 rounded-md bg-gold-500 px-3 py-1 text-xs font-bold text-surface-0 hover:bg-gold-300"
              >
                <Plus className="size-3.5" aria-hidden />
                {isArabic ? "جدولة مهمة" : "Schedule task"}
              </button>
              <button
                type="button"
                onClick={onToggleDrawer}
                aria-label={isArabic ? "إغلاق الجدول" : "Close schedule"}
                className="inline-flex min-h-7 items-center gap-1 rounded-md border border-hairline bg-surface-1 px-2.5 py-1 text-xs text-ink-muted hover:text-ink"
              >
                <X className="size-3.5" aria-hidden />
                {isArabic ? "إغلاق" : "Close"}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 overflow-y-auto p-3 md:grid-cols-3">
            {[
              {
                key: "past",
                title: isArabic ? "المنجزة · السابقة" : "Past · Completed",
                tone: "text-ok",
                items: past
              },
              {
                key: "now",
                title: isArabic ? "الجارية الآن · النشطة" : "Happening Now · Active",
                tone: "text-info",
                items: now
              },
              {
                key: "next",
                title: isArabic ? "القادمة · المجدولة" : "Coming Next · Upcoming",
                tone: "text-gold-300",
                items: next
              }
            ].map((col) => (
              <div
                key={col.key}
                className="flex min-w-0 flex-col gap-2 rounded-lg border border-hairline bg-surface-0/75 p-2.5"
              >
                <h3
                  className={cn(
                    "flex items-center justify-between border-b border-hairline pb-1.5 text-xs font-bold",
                    col.tone
                  )}
                >
                  <span>{col.title}</span>
                  <bdi dir="ltr" className="font-tnum">
                    {col.items.length}
                  </bdi>
                </h3>
                {col.items.length === 0 ? (
                  <p className="py-4 text-center text-xs text-ink-faint">
                    {isArabic ? "لا توجد مهام" : "No tasks"}
                  </p>
                ) : (
                  col.items.map((t) => {
                    const nextStep = NEXT_TASK_STATUS[t.status];
                    return (
                      <article
                        key={t.id}
                        className={cn(
                          "rounded-lg border border-hairline bg-surface-2/85 p-2.5",
                          t.delayed && "border-danger/60",
                          t.id === selectedTaskId && "border-gold-500"
                        )}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-tnum font-semibold text-gold-300">
                            <bdi dir="ltr">{t.scheduledAt}</bdi> · {shortSiteLabel(t.siteCode, isArabic)} /{" "}
                            {pick(RING_LABEL[t.ring], isArabic)}
                          </span>
                          {t.id === nextUpId ? (
                            <span className="rounded bg-gold-500/20 px-1.5 py-0.5 font-bold text-gold-300">
                              {isArabic ? "التالي" : "NEXT"} · {countdownText(t.scheduledAt)}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1 text-xs font-semibold text-ink">{titleOf(t)}</p>
                        <p className="mt-0.5 text-[11px] text-ink-muted">{carLabelById(t.driverId)}</p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectTask(t.id);
                              onToggleDrawer();
                            }}
                            className="min-h-6 rounded border border-hairline bg-surface-1 px-2 py-0.5 text-[11px] font-semibold text-ink hover:border-gold-500"
                          >
                            {isArabic ? "تركيز" : "Focus"}
                          </button>
                          {col.key !== "past" && nextStep ? (
                            <button
                              type="button"
                              onClick={() => onAdvanceTask(t.id)}
                              className="min-h-6 rounded border border-gold-500/40 bg-gold-500/10 px-2 py-0.5 text-[11px] font-semibold text-gold-300 hover:bg-gold-500/20"
                            >
                              {arrow} {taskStatusLabel(nextStep, isArabic)}
                            </button>
                          ) : null}
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </>
  );
}
