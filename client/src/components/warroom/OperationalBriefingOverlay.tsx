import { useEffect, useMemo, useRef } from "react";
import { CalendarClock, CheckCircle2, Crown, X } from "lucide-react";
import { cn } from "../../lib/cn";
import { formatClock } from "./format";
import { RING_LABEL, pick, taskStatusLabel } from "./shared";
import {
  classifyScheduleBucket,
  currentRiyadhMinutes,
  isTaskClosed,
  parseHhMmMinutes,
  shortSiteLabel,
  type WarRoomTask
} from "./useWarRoomCommand";

export type OperationalBriefingOverlayProps = {
  isOpen: boolean;
  isArabic: boolean;
  nowMs: number;
  tasks: WarRoomTask[];
  activeCarsCount: number;
  totalCarsCount: number;
  onClose: () => void;
  onOpenSchedule: () => void;
  onSelectTask: (taskId: string) => void;
  carLabelById: (driverId: string | null) => string;
  returnFocusToRef?: React.RefObject<HTMLElement | null>;
};

/**
 * Grand center-stage Operational Entry Briefing overlay (replaces bare ActTitleCard).
 * Appears automatically on entering the Operations Center while synthetic/live
 * activity runs behind it, taking most of the center screen until the operator
 * explicitly discards it or jumps into a task. Includes modal keyboard focus trap.
 */
export function OperationalBriefingOverlay({
  isOpen,
  isArabic,
  nowMs,
  tasks,
  activeCarsCount,
  totalCarsCount,
  onClose,
  onOpenSchedule,
  onSelectTask,
  carLabelById,
  returnFocusToRef
}: OperationalBriefingOverlayProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const enterBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);
  const arrow = isArabic ? "←" : "→";
  const nowMinutes = currentRiyadhMinutes(nowMs);

  // Modal focus management (F1): move focus into dialog on open, trap Tab, restore on close.
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      wasOpenRef.current = true;
      enterBtnRef.current?.focus({ preventScroll: true });
    } else if (!isOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
      returnFocusToRef?.current?.focus({ preventScroll: true });
    }
  }, [isOpen, returnFocusToRef]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const root = cardRef.current;
      if (!root) return;
      const focusables = [
        ...root.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ];
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen]);

  const { past, now, next, nextUpId, incomingShown, hiddenIncomingCount, slaPct, delayedCount } =
    useMemo(() => {
      const scheduled = tasks
        .filter((t) => !t.directive && t.status !== "CANCELLED")
        .sort((a, b) => parseHhMmMinutes(a.scheduledAt) - parseHhMmMinutes(b.scheduledAt));
      const p = scheduled.filter((t) => classifyScheduleBucket(t, nowMinutes) === "past");
      const n = scheduled.filter((t) => classifyScheduleBucket(t, nowMinutes) === "now");
      const nx = scheduled.filter((t) => classifyScheduleBucket(t, nowMinutes) === "next");
      const upNext = nx[0]?.id ?? null;

      // Prioritize delayed, UP NEXT, and unassigned (needs-car) items so nothing critical hides (F2).
      const incomingAll = [...n, ...nx];
      const prioritized = [
        ...incomingAll.filter((t) => t.delayed || t.id === upNext || !t.driverId),
        ...incomingAll.filter((t) => !t.delayed && t.id !== upNext && Boolean(t.driverId))
      ];
      const shown = prioritized.slice(0, 7);
      const open = tasks.filter((t) => !isTaskClosed(t.status) && !t.directive);
      const del = open.filter((t) => t.delayed).length;
      const pct = open.length ? Math.round(((open.length - del) / open.length) * 100) : 100;
      return {
        past: p,
        now: n,
        next: nx,
        nextUpId: upNext,
        incomingShown: shown,
        hiddenIncomingCount: Math.max(0, incomingAll.length - shown.length),
        slaPct: pct,
        delayedCount: del
      };
    }, [tasks, nowMinutes]);

  if (!isOpen) return null;

  const titleOf = (t: WarRoomTask) => (isArabic && t.titleAr ? t.titleAr : t.title);
  const countdownText = (hhmm: string) => {
    const diff = parseHhMmMinutes(hhmm) - nowMinutes;
    if (diff <= 0) return isArabic ? "مستحقة" : "due";
    return isArabic ? `خلال ${diff}د` : `in ${diff}m`;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isArabic ? "إحاطة دخول غرفة العمليات" : "Operations entry briefing"}
      data-warroom-entry-briefing
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[1200] grid place-items-center bg-surface-0/85 p-4 backdrop-blur-md"
    >
      <div
        ref={cardRef}
        className="flex max-h-[88vh] min-h-[min(74vh,640px)] w-[min(1440px,92vw)] flex-col overflow-hidden rounded-2xl border border-gold-500/55 bg-gradient-to-br from-surface-2/98 to-surface-0/98 shadow-[0_32px_96px_rgba(0,0,0,0.86),0_0_48px_rgba(201,164,76,0.14)]"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-gold-500/25 bg-gradient-to-r from-gold-500/12 via-surface-2/40 to-transparent px-6 py-4">
          <div className="flex items-center gap-3.5">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-gold-500/50 bg-gold-500/15 text-gold-300">
              <Crown className="size-5" aria-hidden />
            </span>
            <div>
              <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-label text-gold-300 rtl:normal-case rtl:tracking-normal">
                <span className="size-2 rounded-full bg-ok" aria-hidden />
                {isArabic
                  ? "إحاطة دخول غرفة العمليات · النشاط التشغيلي يعمل"
                  : "Operations Entry Briefing · Activity Running Live"}
              </p>
              <h2 className="mt-1 text-xl font-bold text-ink sm:text-2xl">
                {isArabic
                  ? "الوصول السيادي — ملخص الموقف التشغيلي"
                  : "Sovereign Arrival — Live Situation Handover"}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <time
              dir="ltr"
              className="font-tnum rounded-lg border border-gold-500/35 bg-gold-500/10 px-3 py-1.5 text-base font-bold text-gold-300"
            >
              {formatClock(nowMs)}
            </time>
            <button
              type="button"
              onClick={onClose}
              aria-label={isArabic ? "إغلاق الإحاطة" : "Close briefing"}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-hairline bg-surface-1 px-3 text-xs font-semibold text-ink-muted hover:border-gold-500 hover:text-ink"
            >
              <X className="size-4" aria-hidden />
              {isArabic ? "إغلاق" : "Close"}
            </button>
          </div>
        </div>

        {/* KPI Strip */}
        <div className="grid grid-cols-2 gap-3 border-b border-hairline bg-surface-1/80 px-6 py-3.5 sm:grid-cols-4">
          <div className="rounded-xl border border-hairline bg-surface-2/80 px-3.5 py-2.5">
            <p className="text-xs text-ink-muted">{isArabic ? "أُنجز سابقاً" : "Completed priorly"}</p>
            <p className="font-tnum mt-1 text-2xl font-bold text-ok">
              <bdi dir="ltr">{past.length}</bdi>
            </p>
          </div>
          <div className="rounded-xl border border-hairline bg-surface-2/80 px-3.5 py-2.5">
            <p className="text-xs text-ink-muted">{isArabic ? "قيد التنفيذ الآن" : "In progress now"}</p>
            <p className="font-tnum mt-1 text-2xl font-bold text-info">
              <bdi dir="ltr">{now.length}</bdi>
            </p>
          </div>
          <div className="rounded-xl border border-hairline bg-surface-2/80 px-3.5 py-2.5">
            <p className="text-xs text-ink-muted">{isArabic ? "المهام القادمة" : "Incoming next"}</p>
            <p className="font-tnum mt-1 text-2xl font-bold text-gold-300">
              <bdi dir="ltr">{next.length}</bdi>
            </p>
          </div>
          <div className="rounded-xl border border-hairline bg-surface-2/80 px-3.5 py-2.5">
            <p className="text-xs text-ink-muted">
              {isArabic ? "الأسطول النشط · الالتزام" : "Fleet active · SLA"}
            </p>
            <p className="font-tnum mt-1 text-2xl font-bold text-ink">
              <bdi dir="ltr">
                {activeCarsCount}/{totalCarsCount}
              </bdi>{" "}
              ·{" "}
              <span className={delayedCount ? "text-warn" : "text-ok"}>
                <bdi dir="ltr">{slaPct}%</bdi>
              </span>
            </p>
          </div>
        </div>

        {/* Two-column visual summary */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto px-6 py-4 lg:grid-cols-[1fr_1.2fr]">
          {/* Prior / Completed */}
          <section className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-ok/30 bg-surface-1/75 p-4">
            <div className="flex items-center justify-between border-b border-hairline pb-2">
              <h3 className="flex items-center gap-2 text-sm font-bold text-ok">
                <CheckCircle2 className="size-4" aria-hidden />
                {isArabic ? "ما تم إنجازه سابقاً" : "What Happened Priorly"}
              </h3>
              <span className="font-tnum rounded-full border border-ok/35 bg-ok/10 px-2.5 py-0.5 text-xs font-bold text-ok">
                <bdi dir="ltr">{past.length}</bdi>
              </span>
            </div>
            <p className="text-xs text-ink-muted">
              {isArabic ? "المهام المكتملة والجاهزية السابقة" : "Completed milestones & prior readiness"}
            </p>
            <div className="flex flex-col gap-2">
              {past.length === 0 ? (
                <p className="py-6 text-center text-xs text-ink-faint">
                  {isArabic ? "لا توجد مهام مكتملة بعد" : "No completed milestones yet"}
                </p>
              ) : (
                past.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      onSelectTask(t.id);
                      onClose();
                    }}
                    className="flex w-full items-start gap-3 rounded-lg border border-hairline border-s-4 border-s-ok bg-surface-2/85 p-3 text-start transition-colors hover:border-gold-500 focus-visible:outline-none focus-visible:shadow-focus"
                  >
                    <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-ok/15 text-xs font-bold text-ok">
                      ✓
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink">{titleOf(t)}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                        <bdi dir="ltr" className="font-tnum">
                          {t.scheduledAt}
                        </bdi>
                        <span>·</span>
                        <span>
                          {shortSiteLabel(t.siteCode, isArabic)} / {pick(RING_LABEL[t.ring], isArabic)}
                        </span>
                        <span>·</span>
                        <span>{carLabelById(t.driverId)}</span>
                      </p>
                    </div>
                  </button>
                ))
              )}
            </div>
          </section>

          {/* Incoming / Next */}
          <section className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-gold-500/40 bg-surface-1/75 p-4">
            <div className="flex items-center justify-between border-b border-hairline pb-2">
              <h3 className="flex items-center gap-2 text-sm font-bold text-gold-300">
                <CalendarClock className="size-4" aria-hidden />
                {isArabic ? "المهام القادمة والتالية" : "Incoming & Next Tasks"}
              </h3>
              <span className="font-tnum rounded-full border border-gold-500/40 bg-gold-500/15 px-2.5 py-0.5 text-xs font-bold text-gold-300">
                <bdi dir="ltr">{now.length + next.length}</bdi>
              </span>
            </div>
            <p className="text-xs text-ink-muted">
              {isArabic ? "الطابور الفوري والجدول القادم" : "Immediate queue & upcoming schedule"}
            </p>
            <div className="flex flex-col gap-2">
              {incomingShown.length === 0 ? (
                <p className="py-6 text-center text-xs text-ink-faint">
                  {isArabic ? "لا توجد مهام قادمة" : "No incoming tasks"}
                </p>
              ) : (
                incomingShown.map((t) => {
                  const bucket = classifyScheduleBucket(t, nowMinutes);
                  const isHero = t.id === nextUpId;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        onSelectTask(t.id);
                        onClose();
                      }}
                      className={cn(
                        "flex w-full items-start gap-3 rounded-lg border p-3 text-start transition-colors hover:border-gold-500 focus-visible:outline-none focus-visible:shadow-focus",
                        t.delayed
                          ? "border-danger/60 border-s-4 border-s-danger bg-danger/10"
                          : isHero
                            ? "border-gold-500/65 border-s-4 border-s-gold-500 bg-gold-500/10"
                            : bucket === "now"
                              ? "border-hairline border-s-4 border-s-info bg-surface-2/85"
                              : "border-hairline bg-surface-2/85"
                      )}
                    >
                      <span
                        className={cn(
                          "mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold",
                          t.delayed
                            ? "bg-danger/20 text-danger"
                            : isHero
                              ? "bg-gold-500/20 text-gold-300"
                              : bucket === "now"
                                ? "bg-info/20 text-info"
                                : "bg-white/10 text-gold-300"
                        )}
                      >
                        {t.delayed ? "!" : bucket === "now" ? "●" : arrow}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-ink">{titleOf(t)}</p>
                          {t.delayed ? (
                            <span className="rounded bg-danger/20 px-2 py-0.5 text-[11px] font-bold text-danger">
                              {isArabic ? "متأخرة" : "DELAYED"}
                            </span>
                          ) : isHero ? (
                            <span className="rounded bg-gold-500/20 px-2 py-0.5 text-[11px] font-bold text-gold-300">
                              {isArabic ? "التالي" : "NEXT"} ·{" "}
                              <bdi dir="ltr">{countdownText(t.scheduledAt)}</bdi>
                            </span>
                          ) : bucket === "now" ? (
                            <span className="rounded bg-info/20 px-2 py-0.5 text-[11px] font-bold text-info">
                              {isArabic ? "الآن" : "NOW"} · {taskStatusLabel(t.status, isArabic)}
                            </span>
                          ) : (
                            <span className="rounded bg-white/10 px-2 py-0.5 text-[11px] text-ink-muted">
                              <bdi dir="ltr">{countdownText(t.scheduledAt)}</bdi>
                            </span>
                          )}
                        </div>
                        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                          <bdi dir="ltr" className="font-tnum">
                            {t.scheduledAt}
                          </bdi>
                          <span>·</span>
                          <span>
                            {shortSiteLabel(t.siteCode, isArabic)} / {pick(RING_LABEL[t.ring], isArabic)}
                          </span>
                          <span>·</span>
                          {t.driverId ? (
                            <span>{carLabelById(t.driverId)}</span>
                          ) : (
                            <span className="font-semibold text-warn">
                              {isArabic ? "بحاجة لمركبة" : "Needs car"}
                            </span>
                          )}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
              {hiddenIncomingCount > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSchedule();
                  }}
                  className="rounded-lg border border-dashed border-gold-500/40 bg-gold-500/5 py-2 text-center text-xs font-semibold text-gold-300 hover:bg-gold-500/15"
                >
                  {isArabic
                    ? `+${hiddenIncomingCount} مهام قادمة أخرى — عرض الجدول الكامل`
                    : `+${hiddenIncomingCount} more incoming tasks — Open full schedule`}
                </button>
              ) : null}
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gold-500/25 bg-surface-0/95 px-6 py-3.5">
          <span className="text-xs text-ink-muted">
            {isArabic
              ? "النشاط التشغيلي يعمل مباشرةً في الخلفية · انقر على أي مهمة للانتقال إليها مباشرة"
              : "Operational activity running live behind briefing · Click any task to jump straight to it"}
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSchedule();
              }}
              className="min-h-9 rounded-lg border border-hairline bg-surface-2 px-4 text-xs font-semibold text-ink hover:border-gold-500"
            >
              {isArabic ? "فتح الجدول الكامل" : "Open full schedule"}
            </button>
            <button
              ref={enterBtnRef}
              type="button"
              data-briefing-enter
              onClick={onClose}
              className="min-h-9 rounded-lg bg-gold-500 px-5 text-xs font-bold text-surface-0 shadow-md transition-colors hover:bg-gold-300 focus-visible:outline-none focus-visible:shadow-focus"
            >
              {isArabic ? "دخول غرفة العمليات" : "Enter Operations Deck"} {arrow}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
