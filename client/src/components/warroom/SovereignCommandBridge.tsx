import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from "react";
import { useTranslation } from "react-i18next";
import type { Driver, Event, MidyafData, Session, Task } from "@shared/domain";
import { cn } from "../../lib/cn";
import { getDirector } from "../../lib/demo/director";
import { useDirectorState } from "../../lib/demo/useDemoDirector";
import { isArabicLanguage } from "../../lib/localize";
import { tacticalAudio } from "../../lib/tacticalAudio";
import { AiBriefingCard } from "../ai/AiBriefingCard";
import { getMapController, RiyadhMap } from "../map";
import { ConvoyRoster } from "./ConvoyRoster";
import { FlightBoard } from "./FlightBoard";
import { MissionLog } from "./MissionLog";
import { NarratorBar } from "./NarratorBar";
import { OperationalBriefingOverlay } from "./OperationalBriefingOverlay";
import { RadarSweep } from "./RadarSweep";
import { Scorecard } from "./Scorecard";
import { VipDossierDialog } from "./VipDossierDialog";
import { WarRoomHeader } from "./WarRoomHeader";
import {
  isTaskClosed,
  useWarRoomCommand,
  type WarRoomCarFilter
} from "./useWarRoomCommand";
import {
  resolvePanelSpotlight,
  useActiveHighlightPanel
} from "./usePanelHighlight";
import "../../styles/signature.css";

export type SovereignCommandBridgeProps = {
  isOpen: boolean;
  onClose: () => void;
  isDemoMode: boolean;
  event?: Event;
  drivers: Driver[];
  tasks: Task[];
  /** For the streamed briefing: the bearer token and the snapshot it is grounded in. */
  session?: Session;
  data?: MidyafData;
};

/**
 * War Room v2 Operations Center:
 * - Slim 2-tier header (48px masthead + 36px Dedicated Event Schedule Top Bar)
 * - Left rail: collapsible Flight Board + Status of Cars (with integrated 4-site Ring Occupancy Matrix)
 * - Center stage: Full-height Tactical Map (40px button-only bezel, no bottom OccupancyStrip)
 * - Right rail: Bidirectional Command Ring Radar + Active Manageable Mission Log
 * - Center-stage Operational Entry Briefing overlay on entry while activity runs live behind it
 */
export function SovereignCommandBridge({
  isOpen,
  onClose,
  isDemoMode,
  event,
  drivers,
  tasks,
  session,
  data
}: SovereignCommandBridgeProps) {
  const { i18n } = useTranslation();
  const isArabic = isArabicLanguage(i18n.language);
  const director = getDirector();
  const state = useDirectorState();
  const muted = useSyncExternalStore(
    tacticalAudio.subscribe,
    () => tacticalAudio.isMuted(),
    () => false
  );
  const scripted = isDemoMode && state.scriptId !== null;
  const deckRef = useRef<HTMLDivElement | null>(null);
  const briefingButtonRef = useRef<HTMLButtonElement | null>(null);
  const lastRestartTokenRef = useRef(state.actEntryToken);
  const [dossierVipId, setDossierVipId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!isOpen) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isOpen]);

  const cmd = useWarRoomCommand({
    drivers,
    tasks,
    isDemoMode,
    scripted,
    convoys: state.convoys,
    isArabic
  });

  // Clear local rehearsal car/ring overrides whenever the scripted demo restarts to Act 1.
  useEffect(() => {
    if (
      scripted &&
      state.actIndex === 0 &&
      state.actEntryToken !== lastRestartTokenRef.current
    ) {
      cmd.clearCarOverrides();
    }
    lastRestartTokenRef.current = state.actEntryToken;
  }, [scripted, state.actIndex, state.actEntryToken, cmd.clearCarOverrides]);

  // Dim out-of-scope markers on the map instead of removing them (M8).
  const dimmedDriverIds = useMemo(() => {
    const hasFilter =
      Boolean(cmd.activeSiteCode) ||
      Boolean(cmd.activeRing) ||
      cmd.carFilter !== "ALL";
    if (!hasFilter) return [];
    const matching = new Set(
      cmd.cars
        .filter((c) => {
          if (
            cmd.activeSiteCode &&
            c.dedicatedSiteCode !== cmd.activeSiteCode &&
            c.physicalSiteCode !== cmd.activeSiteCode
          ) {
            return false;
          }
          if (cmd.activeRing && c.ring !== cmd.activeRing) return false;
          if (cmd.carFilter === "ALL") return true;
          if (cmd.carFilter === "EN_ROUTE") return c.statusKey === "EN_ROUTE";
          if (cmd.carFilter === "STAGING")
            return c.statusKey === "STAGING" || c.statusKey === "HOLDING";
          if (cmd.carFilter === "CURBSIDE") return c.statusKey === "CURBSIDE";
          if (cmd.carFilter === "DOCKED") return c.statusKey === "DOCKED";
          if (cmd.carFilter === "AVAILABLE") return c.statusKey === "AVAILABLE";
          return true;
        })
        .map((c) => c.driverId)
    );
    return drivers
      .filter((d) => !matching.has(d.id) && d.id !== cmd.selectedDriverId)
      .map((d) => `driver:${d.id}`);
  }, [
    cmd.cars,
    cmd.activeSiteCode,
    cmd.activeRing,
    cmd.carFilter,
    cmd.selectedDriverId,
    drivers
  ]);

  const carLabelById = useCallback(
    (driverId: string | null) => {
      if (!driverId) return isArabic ? "بحاجة لمركبة" : "Needs car";
      const found = cmd.cars.find((c) => c.driverId === driverId);
      return found ? found.callsign : driverId.slice(-6);
    },
    [cmd.cars, isArabic]
  );

  const openNonDirective = useMemo(
    () => cmd.allTasks.filter((t) => !isTaskClosed(t.status) && !t.directive),
    [cmd.allTasks]
  );
  const delayedCount = openNonDirective.filter((t) => t.delayed).length;
  const slaPercent = openNonDirective.length
    ? Math.round(
        ((openNonDirective.length - delayedCount) / openNonDirective.length) *
          100
      )
    : 100;

  const activeHighlightPanel = useActiveHighlightPanel();
  const mapSpotlight = resolvePanelSpotlight("map", activeHighlightPanel);

  // Sync map camera when selecting a task from Schedule Bar, Briefing, or Mission Log.
  const handleSelectTask = useCallback(
    (taskId: string) => {
      cmd.selectTask(taskId);
      const t = cmd.allTasks.find((item) => item.id === taskId);
      if (!t) return;
      if (t.driverId) {
        getMapController()?.focusConvoy(`driver:${t.driverId}`);
      } else {
        getMapController()?.focusSite(t.siteCode);
      }
    },
    [cmd]
  );

  // Narrator hotkeys with strict interactive-target guard (B3) and Escape ladder.
  const onKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const deckEl = deckRef.current;

      if (e.key === "Escape") {
        // Never hijack Escape belonging to an external overlay/input (e.g. Quick Navigator Ctrl+K).
        if (e.defaultPrevented) return;
        const targetOutsideDeck =
          Boolean(deckEl && target && target !== document.body && target !== document.documentElement && !deckEl.contains(target));
        const hasExternalDialog =
          typeof document !== "undefined" &&
          Boolean(
            deckEl &&
              [...document.querySelectorAll('[role="dialog"]')].some(
                (el) => !deckEl.contains(el)
              )
          );
        if (targetOutsideDeck || hasExternalDialog) return;

        e.preventDefault();
        if (cmd.briefingOpen) cmd.setBriefingOpen(false);
        else if (cmd.scheduleDrawerOpen) cmd.setScheduleDrawerOpen(false);
        else if (cmd.composerOpen) cmd.setComposerOpen(false);
        else if (dossierVipId) setDossierVipId(null);
        else if (state.scorecardVisible)
          director.execute({ type: "scorecard", visible: false });
        else if (
          cmd.activeSiteCode ||
          cmd.activeRing ||
          cmd.selectedDriverId ||
          cmd.selectedTaskId
        ) {
          cmd.resetScope();
          getMapController()?.overview();
        } else {
          onClose();
        }
        return;
      }

      if (cmd.briefingOpen) return;

      // Never trigger presenter hotkeys inside text/form controls or open menus/dialogs.
      if (
        target &&
        (target.isContentEditable ||
          target.closest(
            'input, textarea, select, [role="menu"], [role="listbox"], [role="dialog"]'
          ))
      ) {
        return;
      }

      const onPlainButtonOrLink = Boolean(target?.closest("button, a"));
      const onTabOrRadio = Boolean(target?.closest('[role="tab"], [role="radio"]'));

      // Keep Space free for activating focused buttons/tabs/links; let arrows/digits/R/M work on plain buttons.
      if (e.key === " " && (onPlainButtonOrLink || onTabOrRadio)) return;
      if (
        (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
        onTabOrRadio
      ) {
        return;
      }

      const forward = isArabic ? "ArrowLeft" : "ArrowRight";
      const back = isArabic ? "ArrowRight" : "ArrowLeft";
      if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        tacticalAudio.toggleMute();
        return;
      }
      if (!scripted) return;
      if (e.key === " ") {
        e.preventDefault();
        director.toggle();
      } else if (e.key === forward) {
        e.preventDefault();
        director.next();
      } else if (e.key === back) {
        e.preventDefault();
        director.prev();
      } else if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        director.restart();
      } else if (/^[1-9]$/.test(e.key)) {
        e.preventDefault();
        director.seekAct(Number(e.key) - 1);
      }
    },
    [
      cmd,
      director,
      dossierVipId,
      isArabic,
      onClose,
      scripted,
      state.scorecardVisible
    ]
  );

  useEffect(() => {
    if (!isOpen) return;
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onKeyDown]);

  if (!isOpen) return null;

  const activeCarsCount = cmd.cars.filter((c) => !c.available).length;
  const currentRadarRule = cmd.ringRules[cmd.radarSiteCode] ?? {
    holdApproach: false,
    vipBayLock: false
  };

  return (
    <div
      ref={deckRef}
      tabIndex={-1}
      data-warroom-spotlight={activeHighlightPanel ?? "none"}
      className={cn(
        "fixed inset-0 z-warroom flex flex-col command-deck-bg text-ink outline-none",
        isArabic ? "font-arabic" : "font-english"
      )}
      role="region"
      aria-label={isArabic ? "مركز العمليات" : "Operations Center"}
    >
      <WarRoomHeader
        isArabic={isArabic}
        isDemoMode={isDemoMode}
        state={state}
        drivers={drivers}
        muted={muted}
        onToggleMute={() => tacticalAudio.toggleMute()}
        onClose={onClose}
        slaPercent={slaPercent}
        delayedCount={delayedCount}
        onOpenBriefing={() => cmd.setBriefingOpen(true)}
        briefingButtonRef={briefingButtonRef}
        scheduleBar={{
          tasks: cmd.allTasks,
          selectedTaskId: cmd.selectedTaskId,
          filter: cmd.scheduleFilter,
          onFilterChange: cmd.setScheduleFilter,
          drawerOpen: cmd.scheduleDrawerOpen,
          onToggleDrawer: () => cmd.setScheduleDrawerOpen((prev) => !prev),
          onSelectTask: handleSelectTask,
          onAdvanceTask: cmd.advanceTaskStatus,
          onScheduleQuickAdd: () => {
            cmd.setScheduleDrawerOpen(false);
            cmd.setComposerOpen(true);
            cmd.setMissionTab("active");
          },
          carLabelById
        }}
      />

      <div className="relative grid min-h-0 flex-1 grid-cols-1 gap-2.5 overflow-y-auto p-2.5 lg:grid-cols-12 lg:overflow-hidden">
        {/* Left rail: Collapsible Flight Board + Status of Cars (with integrated Dedicated Places & Ring Occupancy) */}
        <aside className="flex min-h-0 flex-col gap-2.5 lg:col-span-3">
          <FlightBoard
            isArabic={isArabic}
            scripted={scripted}
            phases={state.flights}
            collapsed={cmd.flightCollapsed}
            onToggleCollapse={() => cmd.setFlightCollapsed((prev) => !prev)}
          />
          <ConvoyRoster
            isArabic={isArabic}
            cars={cmd.cars}
            siteOccupancy={cmd.siteOccupancy}
            ringRules={cmd.ringRules}
            activeSiteCode={cmd.activeSiteCode}
            activeRing={cmd.activeRing}
            selectedDriverId={cmd.selectedDriverId}
            carFilter={cmd.carFilter}
            onCarFilterChange={cmd.setCarFilter}
            onSelectSite={(site) => cmd.selectSite(site, "global")}
            onSelectRing={(site, ring) => cmd.selectRing(site, ring, "global")}
            onSelectDriver={(driverId) => cmd.selectDriver(driverId, "global")}
            onSelectVip={setDossierVipId}
            onAdvanceCarRing={cmd.advanceCarRing}
            onReassignCarSite={cmd.reassignCarSite}
          />
        </aside>

        {/* Center stage: Expanded full-height Tactical Map with compact 40px button bezel (no bottom OccupancyStrip) */}
        <section className="flex min-h-[460px] flex-col lg:col-span-6 lg:min-h-0">
          {/* No backdrop-filter on this wrapper: it would trap the map's fixed-position fullscreen fallback. */}
          <div
            data-panel="map"
            data-panel-spotlight={mapSpotlight}
            className="qasr-warroom-panel relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gold-500/25 bg-surface-2"
          >
            <RiyadhMap
              variant="warroom"
              event={event}
              drivers={drivers}
              tasks={tasks}
              height="h-full min-h-[420px]"
              selectedDriverId={cmd.selectedDriverId}
              onSelectDriver={(driver) => cmd.selectDriver(driver.id, "global")}
              activeSiteCode={cmd.activeSiteCode}
              activeRing={cmd.activeRing}
              onSelectSite={(site) => cmd.selectSite(site, "global")}
              dimmedDriverIds={dimmedDriverIds}
              showRoutes={cmd.showRoutes}
              onToggleRoutes={() => cmd.setShowRoutes((prev) => !prev)}
              carFilter={cmd.carFilter}
              onCarFilterChange={(next) =>
                cmd.setCarFilter(next as WarRoomCarFilter)
              }
              onClearSelection={cmd.resetScope}
              className="flex-1"
            />
            {/* AI Briefing card floats cleanly at bottom-start above Leaflet panes */}
            <div className="pointer-events-none absolute inset-3 z-[1100] flex items-end">
              <AiBriefingCard
                isArabic={isArabic}
                session={session}
                data={data}
                isDemoMode={isDemoMode}
              />
            </div>
          </div>
        </section>

        {/* Right rail: Interactive Command Ring Radar + Active Manageable Mission Log */}
        <aside className="flex min-h-0 flex-col gap-2.5 lg:col-span-3">
          <RadarSweep
            isArabic={isArabic}
            drivers={drivers}
            cars={cmd.cars}
            siteCode={cmd.radarSiteCode}
            activeRing={cmd.radarLinkEnabled ? cmd.activeRing : cmd.radarRing}
            selectedDriverId={
              cmd.radarLinkEnabled ? cmd.selectedDriverId : cmd.radarDriverId
            }
            radarLinkEnabled={cmd.radarLinkEnabled}
            ringRule={currentRadarRule}
            smartSuggestion={cmd.smartSuggestion}
            onSelectSite={(site) => {
              cmd.selectSite(site, "radar");
              if (cmd.radarLinkEnabled) getMapController()?.focusSite(site);
            }}
            onSelectRing={(site, ring) => {
              cmd.selectRing(site, ring, "radar");
              if (cmd.radarLinkEnabled) getMapController()?.focusSite(site);
            }}
            onSelectDriver={(driverId) => {
              cmd.selectDriver(driverId, "radar");
              if (cmd.radarLinkEnabled) {
                getMapController()?.focusConvoy(`driver:${driverId}`);
              }
            }}
            onToggleLink={cmd.toggleRadarLink}
            onResetScope={() => {
              cmd.resetScope();
              getMapController()?.overview();
            }}
            onToggleDirective={cmd.toggleSiteDirective}
            onExecuteSmartAction={cmd.executeSmartAction}
            onAdvanceSelectedCar={cmd.advanceCarRing}
            onCreateTaskForCar={(car) => {
              cmd.setComposer((prev) => ({
                ...prev,
                siteCode: car.dedicatedSiteCode,
                ring: car.ring === "OUTSIDE" ? "CURBSIDE_GATE" : car.ring,
                driverId: car.driverId
              }));
              cmd.setComposerOpen(true);
              cmd.setMissionTab("active");
            }}
          />

          <MissionLog
            isArabic={isArabic}
            isDemoMode={isDemoMode}
            tasks={cmd.allTasks}
            cars={cmd.cars}
            activeSiteCode={cmd.activeSiteCode}
            activeRing={cmd.activeRing}
            selectedDriverId={cmd.selectedDriverId}
            selectedTaskId={cmd.selectedTaskId}
            missionTab={cmd.missionTab}
            onMissionTabChange={cmd.setMissionTab}
            composerOpen={cmd.composerOpen}
            onComposerOpenChange={cmd.setComposerOpen}
            composer={cmd.composer}
            onComposerChange={(patch) =>
              cmd.setComposer((prev) => ({ ...prev, ...patch }))
            }
            onMarkComposerTouched={(field) =>
              cmd.setComposerTouched((prev) => ({ ...prev, [field]: true }))
            }
            onAddTask={cmd.addMissionTask}
            onSelectTask={handleSelectTask}
            onAdvanceTask={cmd.advanceTaskStatus}
            onToggleDelay={cmd.toggleTaskDelay}
            onAssignCar={cmd.assignTaskCar}
            onCancelTask={cmd.cancelTask}
            onReleaseDirective={cmd.toggleSiteDirective}
            onResetScope={() => {
              cmd.resetScope();
              getMapController()?.overview();
            }}
          />
        </aside>

        <Scorecard
          isArabic={isArabic}
          state={state}
          event={event}
          drivers={drivers}
          tasks={tasks}
          onDismiss={() =>
            director.execute({ type: "scorecard", visible: false })
          }
        />
      </div>

      <NarratorBar
        isArabic={isArabic}
        isDemoMode={isDemoMode}
        director={director}
        state={state}
      />

      <VipDossierDialog
        isArabic={isArabic}
        vipId={dossierVipId}
        drivers={drivers}
        convoys={state.convoys}
        onClose={() => setDossierVipId(null)}
      />

      {/* Grand Center-Stage Operational Entry Briefing Overlay */}
      <OperationalBriefingOverlay
        isOpen={cmd.briefingOpen}
        isArabic={isArabic}
        nowMs={nowMs}
        tasks={cmd.allTasks}
        activeCarsCount={activeCarsCount}
        totalCarsCount={cmd.cars.length}
        onClose={() => cmd.setBriefingOpen(false)}
        onOpenSchedule={() => cmd.setScheduleDrawerOpen(true)}
        onSelectTask={handleSelectTask}
        carLabelById={carLabelById}
        returnFocusToRef={deckRef}
      />
    </div>
  );
}
