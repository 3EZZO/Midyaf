import { useMemo, useRef } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Plus,
  SlidersHorizontal,
  X
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
  GEOFENCE_RING_ORDER,
  SUMMIT_CORRIDORS,
  type GeofenceRingName
} from "@shared/constants";
import { cn } from "../../lib/cn";
import { useLiveHistory, type LiveEvent } from "../../lib/liveEvents";
import { localizeText } from "../../lib/localize";
import { staggerChild } from "../../lib/motion";
import { EmptyState } from "../ui";
import { PanelFrame } from "./PanelFrame";
import { RING_LABEL, pick, taskStatusLabel } from "./shared";
import {
  NEXT_TASK_STATUS,
  WARROOM_SITES,
  isTaskClosed,
  shortSiteLabel,
  type CarRowModel,
  type ComposerDraft,
  type WarRoomMissionTab,
  type WarRoomPriority,
  type WarRoomTask
} from "./useWarRoomCommand";

type Line = {
  id: string;
  at: number;
  source: LiveEvent["source"];
  tag: string;
  tone: string;
  text: string;
};

const SHOWN = 40;

/**
 * War Room v2 Active Manageable Mission Log.
 * Combines a compact 1-line expanding Quick-Task Composer (controlled by React
 * state so task cards stay visible at 1280x720 and 1440x900) directly above
 * manageable task cards (Active Tasks | Completed | Live Feed).
 */
export function MissionLog({
  isArabic,
  isDemoMode,
  tasks,
  cars,
  activeSiteCode,
  activeRing,
  selectedDriverId,
  selectedTaskId,
  missionTab,
  onMissionTabChange,
  composerOpen,
  onComposerOpenChange,
  composer,
  onComposerChange,
  onMarkComposerTouched,
  onAddTask,
  onSelectTask,
  onAdvanceTask,
  onToggleDelay,
  onAssignCar,
  onCancelTask,
  onReleaseDirective,
  onResetScope
}: {
  isArabic: boolean;
  isDemoMode: boolean;
  tasks: WarRoomTask[];
  cars: CarRowModel[];
  activeSiteCode: string | null;
  activeRing: GeofenceRingName | null;
  selectedDriverId: string | null;
  selectedTaskId: string | null;
  missionTab: WarRoomMissionTab;
  onMissionTabChange: (tab: WarRoomMissionTab) => void;
  composerOpen: boolean;
  onComposerOpenChange: (open: boolean) => void;
  composer: ComposerDraft;
  onComposerChange: (patch: Partial<ComposerDraft>) => void;
  onMarkComposerTouched: (field: "site" | "ring" | "driver") => void;
  onAddTask: (draft: ComposerDraft) => void;
  onSelectTask: (taskId: string) => void;
  onAdvanceTask: (taskId: string) => void;
  onToggleDelay: (taskId: string) => void;
  onAssignCar: (taskId: string, driverId: string | null) => void;
  onCancelTask: (taskId: string) => void;
  onReleaseDirective: (siteCode: string, kind: "hold" | "vip") => void;
  onResetScope: () => void;
}) {
  const history = useLiveHistory(120);
  const advanceGuardRef = useRef<Record<string, number>>({});
  const arrow = isArabic ? "←" : "→";

  const lines = useMemo(
    () =>
      history
        .map((e) => toLine(e, isArabic))
        .filter((l): l is Line => l !== null)
        .slice(0, SHOWN),
    [history, isArabic]
  );

  const matchesScope = (t: WarRoomTask) => {
    if (activeSiteCode && t.siteCode !== activeSiteCode) return false;
    if (activeRing && t.ring !== activeRing) return false;
    if (selectedDriverId && t.driverId && t.driverId !== selectedDriverId) return false;
    return true;
  };

  const activeAll = useMemo(
    () => tasks.filter((t) => !isTaskClosed(t.status)),
    [tasks]
  );
  const completedAll = useMemo(
    () => tasks.filter((t) => t.status === "COMPLETED"),
    [tasks]
  );
  const visibleActive = useMemo(
    () => activeAll.filter(matchesScope),
    [activeAll, activeSiteCode, activeRing, selectedDriverId]
  );
  const visibleCompleted = useMemo(
    () => completedAll.filter(matchesScope),
    [completedAll, activeSiteCode, activeRing, selectedDriverId]
  );
  const hiddenDelayedCount = useMemo(
    () => activeAll.filter((t) => t.delayed && !matchesScope(t)).length,
    [activeAll, activeSiteCode, activeRing, selectedDriverId]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!composer.title.trim()) return;
    onAddTask(composer);
  };

  const safeAdvance = (taskId: string) => {
    const now = Date.now();
    if (now - (advanceGuardRef.current[taskId] ?? 0) < 350) return;
    advanceGuardRef.current[taskId] = now;
    onAdvanceTask(taskId);
  };

  const titleOf = (t: WarRoomTask) => (isArabic && t.titleAr ? t.titleAr : t.title);

  return (
    <PanelFrame
      panelId="missionLog"
      title={isArabic ? "سجل المهام النشط" : "Mission Log"}
      icon={<ClipboardList />}
      className="min-h-[200px] flex-1"
      bodyClassName="relative flex flex-col overflow-hidden"
      trailing={
        <span className="font-tnum text-[11px] font-semibold text-gold-300">
          {isDemoMode ? (isArabic ? "بروفة" : "REH") : isArabic ? "مباشر" : "LIVE"} ·{" "}
          <bdi dir="ltr">{activeAll.length}</bdi>
        </span>
      }
    >
      {/* Compact 1-line Quick-Task Composer (expands cleanly over the list via React state) */}
      <form
        onSubmit={handleSubmit}
        data-mission-composer
        className="relative z-20 shrink-0 border-b border-hairline bg-surface-1/90 px-2.5 py-2"
      >
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={composer.title}
            onChange={(e) => onComposerChange({ title: e.target.value })}
            placeholder={
              isArabic
                ? "أدخل مهمة جديدة للعملية..."
                : "Enter a new operational task..."
            }
            aria-label={isArabic ? "عنوان المهمة الجديدة" : "New task title"}
            className="h-7 min-w-0 flex-1 rounded-md border border-hairline bg-surface-0 px-2 text-xs text-ink placeholder:text-ink-faint focus:border-gold-500 focus:outline-none"
          />
          <button
            type="button"
            aria-expanded={composerOpen}
            aria-label={isArabic ? "خيارات المهمة" : "Task details"}
            title={isArabic ? "خيارات المهمة" : "Task details"}
            onClick={() => onComposerOpenChange(!composerOpen)}
            className={cn(
              "inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:shadow-focus",
              composerOpen
                ? "border-gold-500 bg-gold-500/15 text-gold-300"
                : "border-hairline bg-surface-2 text-ink-muted hover:text-ink"
            )}
          >
            <SlidersHorizontal className="size-3" aria-hidden />
            <span className="hidden xl:inline">{isArabic ? "تفاصيل" : "Details"}</span>
          </button>
          <button
            type="submit"
            disabled={!composer.title.trim()}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-gold-500 px-2.5 text-[11px] font-bold text-surface-0 transition-colors hover:bg-gold-300 disabled:opacity-40 focus-visible:outline-none focus-visible:shadow-focus"
          >
            <Plus className="size-3.5" aria-hidden />
            <span>{isArabic ? "إضافة" : "Add"}</span>
          </button>
        </div>

        {composerOpen ? (
          <div
            data-mission-composer-details
            className="mt-2 grid grid-cols-2 gap-1.5 rounded-lg border border-gold-500/40 bg-surface-2/98 p-2 shadow-xl"
          >
            <label className="flex flex-col gap-0.5 text-[10px] font-semibold text-ink-muted">
              <span>{isArabic ? "المكان" : "Place"}</span>
              <select
                value={composer.siteCode}
                onChange={(e) => {
                  onMarkComposerTouched("site");
                  onComposerChange({ siteCode: e.target.value });
                }}
                className="h-7 rounded border border-hairline bg-surface-0 px-1.5 text-xs text-ink"
              >
                {WARROOM_SITES.map((s) => (
                  <option key={s.code} value={s.code}>
                    {isArabic ? s.shortAr : s.shortEn}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-0.5 text-[10px] font-semibold text-ink-muted">
              <span>{isArabic ? "الحلقة المستهدفة" : "Target ring"}</span>
              <select
                value={composer.ring}
                onChange={(e) => {
                  onMarkComposerTouched("ring");
                  onComposerChange({ ring: e.target.value as GeofenceRingName });
                }}
                className="h-7 rounded border border-hairline bg-surface-0 px-1.5 text-xs text-ink"
              >
                {GEOFENCE_RING_ORDER.map((r) => (
                  <option key={r} value={r}>
                    {pick(RING_LABEL[r], isArabic)}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-0.5 text-[10px] font-semibold text-ink-muted">
              <span>{isArabic ? "المركبة" : "Vehicle"}</span>
              <select
                value={composer.driverId}
                onChange={(e) => {
                  onMarkComposerTouched("driver");
                  onComposerChange({ driverId: e.target.value });
                }}
                className="h-7 rounded border border-hairline bg-surface-0 px-1.5 text-xs text-ink"
              >
                <option value="auto">
                  {isArabic ? "تلقائي (الأقرب)" : "Auto-assign nearest"}
                </option>
                <option value="">
                  {isArabic ? "غير مخصصة" : "Unassigned"}
                </option>
                {cars.map((c) => (
                  <option key={c.driverId} value={c.driverId}>
                    {c.callsign} ({shortSiteLabel(c.dedicatedSiteCode, isArabic)})
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-2 gap-1">
              <label className="flex flex-col gap-0.5 text-[10px] font-semibold text-ink-muted">
                <span>{isArabic ? "الوقت" : "Time"}</span>
                <input
                  type="time"
                  value={composer.scheduledAt}
                  onChange={(e) => onComposerChange({ scheduledAt: e.target.value })}
                  className="h-7 rounded border border-hairline bg-surface-0 px-1 text-xs text-ink"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[10px] font-semibold text-ink-muted">
                <span>{isArabic ? "الأولوية" : "Priority"}</span>
                <select
                  value={composer.priority}
                  onChange={(e) =>
                    onComposerChange({ priority: e.target.value as WarRoomPriority })
                  }
                  className="h-7 rounded border border-hairline bg-surface-0 px-1 text-xs text-ink"
                >
                  <option value="normal">{isArabic ? "عادي" : "Normal"}</option>
                  <option value="high">{isArabic ? "عالي" : "High"}</option>
                  <option value="urgent">{isArabic ? "عاجل" : "Urgent"}</option>
                </select>
              </label>
            </div>
          </div>
        ) : null}
      </form>

      {/* Outside-scope delayed warning */}
      {hiddenDelayedCount > 0 ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-danger/35 bg-danger/12 px-2.5 py-1 text-[11px] text-danger">
          <span className="flex items-center gap-1 font-semibold">
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
            {isArabic
              ? `${hiddenDelayedCount} مهام متأخرة خارج النطاق الحالي`
              : `${hiddenDelayedCount} delayed task(s) outside current scope`}
          </span>
          <button
            type="button"
            onClick={onResetScope}
            className="rounded border border-danger/45 px-1.5 py-0.5 text-[10px] font-bold hover:bg-danger/20"
          >
            {isArabic ? "عرض الكل" : "Show all"}
          </button>
        </div>
      ) : null}

      {/* Tabs */}
      <div
        role="tablist"
        aria-label={isArabic ? "أقسام سجل المهام" : "Mission log views"}
        className="grid shrink-0 grid-cols-3 border-b border-hairline bg-surface-2/70 text-[11px]"
      >
        {[
          {
            id: "active" as const,
            label: isArabic ? "النشطة" : "Active",
            count: visibleActive.length
          },
          {
            id: "completed" as const,
            label: isArabic ? "المكتملة" : "Completed",
            count: visibleCompleted.length
          },
          {
            id: "feed" as const,
            label: isArabic ? "البث" : "Feed",
            count: lines.length
          }
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={missionTab === tab.id}
            onClick={() => onMissionTabChange(tab.id)}
            className={cn(
              "min-h-7 border-b-2 px-2 font-semibold transition-colors focus-visible:outline-none focus-visible:shadow-focus",
              missionTab === tab.id
                ? "border-gold-500 text-gold-300"
                : "border-transparent text-ink-muted hover:text-ink"
            )}
          >
            {tab.label}{" "}
            <bdi dir="ltr" className="font-tnum">
              ({tab.count})
            </bdi>
          </button>
        ))}
      </div>

      {/* Tab Body */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {missionTab === "active" ? (
          visibleActive.length === 0 ? (
            <EmptyState
              compact
              title={isArabic ? "لا توجد مهام نشطة" : "No active tasks"}
              description={
                isArabic
                  ? "أضف مهمة من الحقل أعلاه لتظهر وتُدار هنا."
                  : "Enter a task above to manage it live here."
              }
            />
          ) : (
            <ul className="divide-y divide-hairline">
              {visibleActive.map((t) => {
                const nextStatus = NEXT_TASK_STATUS[t.status];
                const selected = t.id === selectedTaskId;
                return (
                  <li
                    key={t.id}
                    data-mission-task={t.id}
                    className={cn(
                      "px-2.5 py-2 transition-colors",
                      t.delayed
                        ? "border-s-2 border-s-danger bg-danger/5"
                        : selected
                          ? "bg-gold-500/12"
                          : "hover:bg-white/[0.03]"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectTask(t.id)}
                      className="w-full text-start focus-visible:outline-none focus-visible:shadow-focus"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-semibold text-ink">
                          {titleOf(t)}
                        </p>
                        <span
                          className={cn(
                            "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase",
                            t.delayed
                              ? "bg-danger/20 text-danger"
                              : t.directive
                                ? "bg-warn/20 text-warn"
                                : "bg-info/15 text-info"
                          )}
                        >
                          {t.delayed
                            ? isArabic
                              ? "متأخرة"
                              : "DELAYED"
                            : t.directive
                              ? isArabic
                                ? "توجيه"
                                : "DIRECTIVE"
                              : taskStatusLabel(t.status, isArabic)}
                        </span>
                      </div>
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                        <bdi dir="ltr" className="font-tnum text-gold-300">
                          {t.scheduledAt}
                        </bdi>
                        <span>·</span>
                        <span>
                          {shortSiteLabel(t.siteCode, isArabic)} /{" "}
                          {pick(RING_LABEL[t.ring], isArabic)}
                        </span>
                      </p>
                    </button>

                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5">
                      {t.directive ? (
                        <button
                          type="button"
                          onClick={() => onReleaseDirective(t.siteCode, t.directive!)}
                          className="rounded border border-warn/50 bg-warn/15 px-2 py-0.5 text-[11px] font-semibold text-warn hover:bg-warn/25"
                        >
                          {t.directive === "vip"
                            ? isArabic
                              ? "إلغاء حجز VIP"
                              : "Release VIP bay lock"
                            : isArabic
                              ? "رفع تعليق الاقتراب"
                              : "Release staging hold"}
                        </button>
                      ) : (
                        <>
                          <select
                            aria-label={
                              isArabic
                                ? `إسناد مركبة للمهمة ${titleOf(t)}`
                                : `Assign car to ${titleOf(t)}`
                            }
                            value={t.driverId ?? ""}
                            onChange={(e) =>
                              onAssignCar(t.id, e.target.value || null)
                            }
                            className="h-6 max-w-[130px] rounded border border-hairline bg-surface-1 px-1.5 text-[11px] text-ink"
                          >
                            <option value="">
                              {isArabic ? "بحاجة لمركبة" : "Needs car"}
                            </option>
                            {cars.map((c) => (
                              <option key={c.driverId} value={c.driverId}>
                                {c.callsign}
                              </option>
                            ))}
                          </select>

                          <div className="flex items-center gap-1">
                            {nextStatus ? (
                              <button
                                type="button"
                                onClick={() => safeAdvance(t.id)}
                                className="h-6 rounded border border-gold-500/45 bg-gold-500/15 px-2 text-[11px] font-bold text-gold-300 hover:bg-gold-500/25"
                              >
                                {arrow} {taskStatusLabel(nextStatus, isArabic)}
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => onToggleDelay(t.id)}
                              aria-pressed={t.delayed}
                              className={cn(
                                "h-6 rounded border px-1.5 text-[11px] font-semibold",
                                t.delayed
                                  ? "border-danger bg-danger/20 text-danger"
                                  : "border-hairline bg-surface-1 text-ink-muted hover:text-ink"
                              )}
                            >
                              {isArabic ? "تأخير" : "Delay"}
                            </button>
                            <button
                              type="button"
                              onClick={() => onCancelTask(t.id)}
                              aria-label={isArabic ? "إلغاء المهمة" : "Cancel task"}
                              className="grid size-6 place-items-center rounded border border-hairline bg-surface-1 text-ink-muted hover:border-danger/60 hover:text-danger"
                            >
                              <X className="size-3" aria-hidden />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )
        ) : missionTab === "completed" ? (
          visibleCompleted.length === 0 ? (
            <EmptyState
              compact
              title={isArabic ? "لا مهام مكتملة بعد" : "No completed tasks yet"}
              description={
                isArabic
                  ? "المهام المنجزة تظهر هنا مع توقيتها."
                  : "Finished tasks appear here with timestamps."
              }
            />
          ) : (
            <ul className="divide-y divide-hairline">
              {visibleCompleted.map((t) => (
                <li key={t.id} className="px-2.5 py-2 hover:bg-white/[0.03]">
                  <button
                    type="button"
                    onClick={() => onSelectTask(t.id)}
                    className="flex w-full items-start gap-2 text-start"
                  >
                    <CheckCircle2
                      className="mt-0.5 size-3.5 shrink-0 text-ok"
                      aria-hidden
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-ink">
                        {titleOf(t)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-ink-muted">
                        <bdi dir="ltr" className="font-tnum">
                          {t.scheduledAt}
                        </bdi>{" "}
                        · {shortSiteLabel(t.siteCode, isArabic)} /{" "}
                        {pick(RING_LABEL[t.ring], isArabic)}
                      </p>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : lines.length === 0 ? (
          <EmptyState
            compact
            title={isArabic ? "لا توجد أحداث بعد" : "No events yet"}
            description={
              isArabic
                ? "تظهر أحداث البث المباشر والبروفة هنا."
                : "Live and rehearsal events land here."
            }
          />
        ) : (
          <ol className="divide-y divide-hairline">
            <AnimatePresence initial={false}>
              {lines.map((line) => (
                <motion.li
                  key={line.id}
                  variants={staggerChild}
                  initial="initial"
                  animate="animate"
                  className="grid grid-cols-[auto_auto_1fr] items-start gap-x-2 px-2.5 py-1.5"
                >
                  <time
                    className="font-tnum pt-0.5 text-[11px] text-ink-faint"
                    dir="ltr"
                    dateTime={new Date(line.at).toISOString()}
                  >
                    {new Date(line.at).toLocaleTimeString("en-GB", {
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                      hour12: false
                    })}
                  </time>
                  <span
                    className={cn(
                      "mt-0.5 rounded px-1 text-[11px] font-bold uppercase leading-4",
                      line.tone
                    )}
                  >
                    {line.tag}
                  </span>
                  <span className="text-xs text-ink">{line.text}</span>
                </motion.li>
              ))}
            </AnimatePresence>
          </ol>
        )}
      </div>
    </PanelFrame>
  );
}

const ids = new WeakMap<LiveEvent, string>();
let counter = 0;
function idFor(e: LiveEvent) {
  let id = ids.get(e);
  if (!id) {
    id = `${e.name}-${e.at}-${++counter}`;
    ids.set(e, id);
  }
  return id;
}

function toLine(e: LiveEvent, isArabic: boolean): Line | null {
  const base = { id: idFor(e), at: e.at, source: e.source };
  const src =
    e.source === "director"
      ? isArabic
        ? "بروفة"
        : "REH"
      : isArabic
        ? "مباشر"
        : "LIVE";
  const srcTone =
    e.source === "director"
      ? "bg-gold-500/15 text-gold-300"
      : "bg-ok/15 text-ok";
  switch (e.name) {
    case "demo:ticker": {
      const text = isArabic ? e.payload.ar : e.payload.en;
      return {
        ...base,
        tag: src,
        tone: srcTone,
        text: text.replace(/^\[[^\]]+\]\s*/, "")
      };
    }
    case "geofence:transition": {
      const site = isArabic
        ? e.payload.geofenceNameAr
        : e.payload.geofenceNameEn;
      const ring = isArabic
        ? RING_LABEL[e.payload.currentRing].ar
        : RING_LABEL[e.payload.currentRing].en;
      const who = localizeText(
        e.payload.driverName ?? e.payload.driverId,
        isArabic
      );
      const verb =
        e.payload.direction === "DEPARTING"
          ? isArabic
            ? "غادر"
            : "left"
          : isArabic
            ? "دخل"
            : "entered";
      return {
        ...base,
        tag: src,
        tone: srcTone,
        text: `${who} ${verb} ${ring} · ${site}`
      };
    }
    case "task:status_change":
      return {
        ...base,
        tag: src,
        tone: srcTone,
        text: `${isArabic ? "المهمة" : "Task"} ${e.payload.taskId.slice(-6)} → ${localizeText(e.payload.status, isArabic)}`
      };
    case "alert:delay":
      return {
        ...base,
        tag: isArabic ? "تأخير" : "DELAY",
        tone: "bg-danger/15 text-danger",
        text: `${isArabic ? "تنبيه تأخير للمهمة" : "Delay alert on task"} ${e.payload.taskId.slice(-6)}`
      };
    case "guest:arrived":
      return {
        ...base,
        tag: src,
        tone: srcTone,
        text: `${isArabic ? "وصل الضيف" : "Guest arrived"} · ${localizeText(e.payload.guestName ?? e.payload.guestId, isArabic)}`
      };
    case "fleet:diverted":
      return {
        ...base,
        tag: isArabic ? "تحويل" : "DIVERT",
        tone: "bg-warn/15 text-warn",
        text: e.payload.message
      };
    case "corridor:state": {
      const corridor = SUMMIT_CORRIDORS.find((c) => c.code === e.payload.code);
      const name = corridor
        ? isArabic
          ? corridor.nameAr
          : corridor.nameEn
        : e.payload.code;
      const state = {
        normal: isArabic ? "طبيعي" : "normal",
        closed: isArabic ? "مغلق" : "closed",
        reroute: isArabic ? "تحويل" : "reroute"
      }[e.payload.state];
      const reason = e.payload.reason
        ? ` · ${isArabic ? e.payload.reason.ar : e.payload.reason.en}`
        : "";
      const tone =
        e.payload.state === "closed"
          ? "bg-danger/15 text-danger"
          : e.payload.state === "reroute"
            ? "bg-warn/15 text-warn"
            : srcTone;
      return {
        ...base,
        tag: isArabic ? "ممر" : "CORRIDOR",
        tone,
        text: `${name} → ${state}${reason}`
      };
    }
    case "demo:act":
      return {
        ...base,
        tag: isArabic ? "فصل" : "ACT",
        tone: "bg-info/15 text-info",
        text: isArabic ? e.payload.title.ar : e.payload.title.en
      };
    case "demo:brief":
      return {
        ...base,
        tag: "AI",
        tone: "bg-info/15 text-info",
        text: isArabic
          ? "طلب إحاطة ذكية: " + e.payload.promptId
          : "Briefing requested: " + e.payload.promptId
      };
    case "task:assigned":
      return {
        ...base,
        tag: src,
        tone: srcTone,
        text: `${isArabic ? "إسناد مهمة" : "Task assigned"} · ${localizeText(e.payload.pickupLocation ?? e.payload.id, isArabic)}`
      };
    case "rider:update":
      return {
        ...base,
        tag: src,
        tone: srcTone,
        text: isArabic ? "تحديث رايدر الضيافة" : "Hospitality rider updated"
      };
    default:
      return null;
  }
}
