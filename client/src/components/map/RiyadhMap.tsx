import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./map.css";
import {
  Car,
  ClipboardList,
  Crosshair,
  Crown,
  LocateFixed,
  MapPin,
  Maximize2,
  Minimize2,
  Moon,
  Radar,
  Route,
  Satellite,
  Users,
  X
} from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useTranslation } from "react-i18next";
import type { Driver, Event, Task } from "@shared/domain";
import { CONCENTRIC_GEOFENCES, RIYADH, type GeofenceRingName } from "@shared/constants";
import { RING_LABEL, pick } from "../warroom/shared";
import { cn } from "../../lib/cn";
import { useLiveEvent } from "../../lib/liveEvents";
import { isArabicLanguage, localizeText } from "../../lib/localize";
import { Badge, Button, IconTabNav, StatusPill, type IconTab } from "../ui";
import { CorridorLayer } from "./CorridorLayer";
import { GeofenceLayer } from "./GeofenceLayer";
import { createMapController, registerMapController, type MapController } from "./MapController";
import { MarkerRegistry, type MarkerSpec } from "./MarkerRegistry";
import { DEFAULT_MAP_MODE, OVERVIEW_MAX_ZOOM, toMapMode, type MapMode, type TileHealthVerdict } from "./constants";
import { coordinates } from "./geometry";
import { pinScrollOrigin, useLeafletMap } from "./useLeafletMap";

/**
 * The tactical map. Leaflet stays imperative: React owns the chrome, the
 * registry/layers own the canvas. Data flows in as props on every tick and
 * is diffed by id, so convoys glide between fixes instead of being redrawn.
 *
 * Layering (map.css): `.map-shell` and `.map-stage` isolate Leaflet's z-index
 * so the `.map-chrome` bar and `.map-hud` overlays stay visible and clickable
 * at every zoom, in normal and fullscreen, LTR and RTL, before tiles load.
 */

type Zone = "ALL" | "NORTH" | "CENTRAL" | "WEST";
type FullscreenTab = "drivers" | "guests" | "tasks";

const ZONES: { id: Zone; en: string; ar: string }[] = [
  { id: "ALL", en: "All Corridors", ar: "كافة المسارات" },
  { id: "NORTH", en: "North / KKIA", ar: "شمال / المطار" },
  { id: "CENTRAL", en: "KAFD Plenary", ar: "كافد المالي" },
  { id: "WEST", en: "Diriyah / DQ", ar: "الدرعية / الدبلوماسي" }
];

// The only two Esri basemaps (constants.ts); labels name the style, never OpenStreetMap.
const MODES: { id: MapMode; icon: typeof Moon; en: string; ar: string }[] = [
  { id: "satellite", icon: Satellite, en: "Satellite", ar: "قمر صناعي" },
  { id: "dark", icon: Moon, en: "Tactical", ar: "تكتيكي" }
];

/** Honest chrome notice when tiles fail; null while they load normally. */
export function tileNoticeText(status: TileHealthVerdict, isArabic: boolean): string | null {
  if (status === "fallback")
    return isArabic
      ? "تعذر تحميل الخريطة التكتيكية؛ تُعرض صور القمر الصناعي بدلاً منها"
      : "Tactical tiles are unavailable; showing satellite imagery instead";
  if (status === "degraded")
    return isArabic
      ? "بعض البلاطات غير متاحة؛ تظل أدوات التحكم والبيانات متاحة"
      : "Some tiles are unavailable; controls and operational data remain available";
  return null;
}

type VehicleStatusFilter = "ALL" | Driver["status"];

const VEHICLE_STATUS_FILTERS: { id: VehicleStatusFilter; en: string; ar: string }[] = [
  { id: "ALL", en: "All vehicles", ar: "كل المركبات" },
  { id: "AVAILABLE", en: "Available", ar: "متاحة" },
  { id: "ASSIGNED", en: "Assigned", ar: "مخصصة" },
  { id: "EN_ROUTE", en: "En route", ar: "في الطريق" },
  { id: "BUSY", en: "Busy", ar: "مشغولة" },
  { id: "OFFLINE", en: "Offline", ar: "غير متصلة" }
];

/** Zone + vehicle-status filter, shared by the markers, counts and fullscreen roster. */
export function filterDrivers(drivers: Driver[], zone: Zone, status: VehicleStatusFilter): Driver[] {
  return drivers.filter((d) => {
    if (status !== "ALL" && d.status !== status) return false;
    if (zone === "ALL") return true;
    const zoneName = (d.zone ?? "").toUpperCase();
    const lat = d.currentLat;
    const lng = d.currentLng;
    if (zone === "NORTH") return zoneName.includes("NORTH") || (typeof lat === "number" && lat > 24.85);
    if (zone === "CENTRAL")
      return zoneName.includes("CENTRAL") || (typeof lat === "number" && lat >= 24.7 && lat <= 24.85);
    if (zone === "WEST")
      return zoneName.includes("WEST") || zoneName.includes("DIRIYAH") || (typeof lng === "number" && lng < 46.62);
    return true;
  });
}

const FULLSCREEN_TABS: IconTab<FullscreenTab>[] = [
  { id: "drivers", icon: Car, labelEn: "Fleet & Captains", labelAr: "الأسطول والقادة" },
  { id: "guests", icon: Users, labelEn: "VIP Delegations", labelAr: "وفود كبار الشخصيات" },
  { id: "tasks", icon: ClipboardList, labelEn: "Missions", labelAr: "المهام" }
];

/** Demo roster shown in the fullscreen "VIP Delegations" tab. */
const VIP_GUESTS_ROSTER = [
  {
    name: "H.E. Yasir Al-Rumayyan",
    title: "Governor of PIF",
    location: "Ritz-Carlton Plenary Corridor",
    driver: "Capt. Sultan Al-Otaibi",
    vehicle: "Mercedes-Maybach S680",
    status: "Opening Keynote Ready"
  },
  {
    name: "Jamie Dimon",
    title: "Chairman & CEO, JPMorgan Chase",
    location: "King Fahd Rd / Olaya",
    driver: "Capt. Fahad Al-Qahtani",
    vehicle: "BMW 7-Series VIP",
    status: "En Route to Kingdom Centre"
  },
  {
    name: "Larry Fink",
    title: "Chairman & CEO, BlackRock",
    location: "KKIA T2 VIP Apron",
    driver: "Capt. Rakan Al-Dossary",
    vehicle: "Mercedes-Maybach S680",
    status: "Landed · Fast-Track Escort"
  },
  {
    name: "Ray Dalio",
    title: "Founder, Bridgewater Associates",
    location: "KAFD Diplomatic Hall",
    driver: "Capt. Tariq Al-Ghamdi",
    vehicle: "Lexus LS 500 Executive",
    status: "Plenary Session Active"
  },
  {
    name: "Noura Al Harbi",
    title: "VIP Summit Delegate",
    location: "Bujairi Terrace Diriyah",
    driver: "Capt. Nasser Al-Mutairi",
    vehicle: "Lexus LS 500 Executive",
    status: "Royal Gala Confirmed"
  }
];

type Layers = {
  markers: MarkerRegistry;
  geofences: GeofenceLayer;
  corridors: CorridorLayer;
  routes: L.LayerGroup;
  controller: MapController;
};

export type RiyadhMapProps = {
  event?: Event;
  drivers: Driver[];
  tasks: Task[];
  className?: string;
  height?: string;
  defaultMode?: MapMode;
  selectedDriverId?: string | null;
  onSelectDriver?: (driver: Driver) => void;
  /** Receives the imperative camera handle once the map is live (null on unmount). */
  onController?: (controller: MapController | null) => void;
  /** Compact button-only 40px bezel for the Operations Center War Room. */
  variant?: "default" | "warroom";
  activeSiteCode?: string | null;
  activeRing?: GeofenceRingName | null;
  onSelectSite?: (siteCode: string | null) => void;
  dimmedDriverIds?: string[];
  showRoutes?: boolean;
  onToggleRoutes?: () => void;
  carFilter?: string;
  onCarFilterChange?: (filter: string) => void;
  onClearSelection?: () => void;
};

const WARROOM_SITE_BUTTONS: { code: string | null; en: string; ar: string }[] = [
  { code: null, en: "All", ar: "الكل" },
  { code: "KKIA_ROYAL_T5", en: "KKIA", ar: "المطار" },
  { code: "KAFD_PLENARY_HALL", en: "KAFD", ar: "كافد" },
  { code: "RITZ_CARLTON_RIYADH", en: "Ritz", ar: "الريتز" },
  { code: "DIRIYAH_BUJAIRI", en: "Diriyah", ar: "الدرعية" }
];

const WARROOM_STATUS_BUTTONS: { id: string; en: string; ar: string }[] = [
  { id: "ALL", en: "All", ar: "الكل" },
  { id: "EN_ROUTE", en: "En Route", ar: "بالطريق" },
  { id: "STAGING", en: "Staged", ar: "اصطفاف" },
  { id: "DOCKED", en: "Docked", ar: "راسٍ" }
];

export function RiyadhMap({
  event,
  drivers,
  tasks,
  className = "",
  height = "h-[400px]",
  defaultMode = DEFAULT_MAP_MODE,
  selectedDriverId = null,
  onSelectDriver,
  onController,
  variant = "default",
  activeSiteCode = null,
  activeRing = null,
  onSelectSite,
  dimmedDriverIds,
  showRoutes = true,
  onToggleRoutes,
  carFilter = "ALL",
  onCarFilterChange,
  onClearSelection
}: RiyadhMapProps) {
  const { i18n } = useTranslation();
  const isArabic = isArabicLanguage(i18n.language);
  const l = useCallback((value: string | number | null | undefined) => localizeText(value, isArabic), [isArabic]);
  const reducedMotion = useReducedMotion() === true;

  const [mapMode, setMapMode] = useState<MapMode>(() => toMapMode(defaultMode));
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenTab, setFullscreenTab] = useState<FullscreenTab>("drivers");
  const [selectedZone, setSelectedZone] = useState<Zone>("ALL");
  const [vehicleStatus, setVehicleStatus] = useState<VehicleStatusFilter>("ALL");
  const [showGeofences, setShowGeofences] = useState(true);
  // The convoy the camera is tracking: parent selection, marker click, Locate or director focus.
  const [trackedDriverId, setTrackedDriverId] = useState<string | null>(selectedDriverId);
  const trackedMarkerRef = useRef<string | null>(null);
  trackedMarkerRef.current = trackedDriverId ? `driver:${trackedDriverId}` : null;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const { map, tileStatus } = useLeafletMap(containerRef, mapMode, isArabic);
  const tileNotice = tileNoticeText(tileStatus, isArabic);
  const layersRef = useRef<Layers | null>(null);
  const [layers, setLayers] = useState<Layers | null>(null);
  const fittedEventRef = useRef<string | null>(null);
  const routeKeyRef = useRef<string>("");
  const onSelectDriverRef = useRef(onSelectDriver);
  onSelectDriverRef.current = onSelectDriver;
  const onControllerRef = useRef(onController);
  onControllerRef.current = onController;

  // Layers live for the map's lifetime; language/visibility are patched in place.
  useEffect(() => {
    if (!map) return;
    const corridors = new CorridorLayer(map, isArabic);
    const geofences = new GeofenceLayer(map, isArabic, showGeofences);
    const routes = L.layerGroup().addTo(map);
    const markers = new MarkerRegistry(map);
    const controller = createMapController({
      map,
      markers,
      geofences,
      corridors,
      reducedMotion,
      onFocusChange: (markerId) => setTrackedDriverId(driverIdFromMarker(markerId))
    });
    const created: Layers = { markers, geofences, corridors, routes, controller };
    layersRef.current = created;
    setLayers(created);
    registerMapController(controller);
    onControllerRef.current?.(controller);
    return () => {
      onControllerRef.current?.(null);
      registerMapController(null);
      markers.destroy();
      geofences.destroy();
      corridors.destroy();
      routes.clearLayers();
      routes.remove();
      layersRef.current = null;
      setLayers(null);
      routeKeyRef.current = "";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);

  useEffect(() => {
    layers?.geofences.setVisible(showGeofences);
  }, [layers, showGeofences]);

  useEffect(() => {
    if (!layers) return;
    layers.geofences.highlightRing(activeSiteCode ?? null, activeRing ?? null);
  }, [layers, activeSiteCode, activeRing]);

  useEffect(() => {
    if (!layers) return;
    layers.markers.setDimmed(new Set(dimmedDriverIds ?? []));
  }, [layers, dimmedDriverIds]);

  useEffect(() => {
    if (!map || !layers) return;
    if (showRoutes) {
      if (!map.hasLayer(layers.routes)) layers.routes.addTo(map);
    } else if (map.hasLayer(layers.routes)) {
      layers.routes.removeFrom(map);
    }
  }, [map, layers, showRoutes]);

  useEffect(() => {
    layers?.geofences.setLanguage(isArabic);
    layers?.corridors.setLanguage(isArabic);
  }, [layers, isArabic]);

  useEffect(() => {
    setTrackedDriverId(selectedDriverId);
  }, [selectedDriverId]);

  // Marker ids are namespaced (`driver:<id>`); a bare driver id never matched.
  useEffect(() => {
    layers?.markers.setSelected(trackedMarkerRef.current);
  }, [layers, trackedDriverId]);

  const displayedDrivers = useMemo(
    () => (variant === "warroom" ? drivers : filterDrivers(drivers, selectedZone, vehicleStatus)),
    [variant, drivers, selectedZone, vehicleStatus]
  );

  // Reconcile markers on every data change. Nothing here clears a layer.
  useEffect(() => {
    if (!map || !layers) return;
    const { markers, routes } = layers;
    const specs: MarkerSpec[] = [];

    const venue = coordinates(event?.venueLat, event?.venueLng);
    if (venue && event) {
      specs.push({
        id: `venue:${event.id}`,
        tone: "venue",
        position: venue,
        label: l(event.venue ?? "Summit Main Venue"),
        subtitle: l("VIP Delegation Base · Plenary Hall")
      });
    }

    for (const task of tasks) {
      const pickup = coordinates(task.pickupLat, task.pickupLng);
      const dropoff = coordinates(task.dropoffLat, task.dropoffLng);
      if (pickup) {
        specs.push({
          id: `task:${task.id}:pickup`,
          tone: task.status === "DELAYED" ? "delay" : "task",
          position: pickup,
          label: l(task.pickupLocation),
          subtitle: `${l("Status")}: ${l(task.status)}`
        });
      }
      if (dropoff) {
        specs.push({
          id: `task:${task.id}:dropoff`,
          tone: "dropoff",
          position: dropoff,
          label: l(task.dropoffLocation),
          subtitle: l("Destination Corridor")
        });
      }
    }

    for (const driver of displayedDrivers) {
      const position = coordinates(driver.currentLat, driver.currentLng);
      if (!position) continue;
      const telemetry = markers.telemetry(`driver:${driver.id}`);
      const vehicle = describeVehicle(driver, l);
      const reported = typeof driver.speedKmh === "number" ? driver.speedKmh : undefined;
      const kmh = reported ?? telemetry?.speedKmh ?? 0;
      const speed = kmh > 0 ? `${kmh} ${isArabic ? "كم/س" : "km/h"}` : null;
      specs.push({
        id: `driver:${driver.id}`,
        tone: "driver",
        position,
        trail: true,
        speedKmh: reported,
        label: l(driver.user.name),
        subtitle: [vehicle, speed].filter(Boolean).join(" · ") || l(driver.status),
        onClick: () => {
          setTrackedDriverId(driver.id);
          onSelectDriverRef.current?.(driver);
        }
      });
    }

    const bounds = markers.sync(specs);
    // Newly created markers pick up the tracking highlight and dim state too.
    markers.setSelected(trackedMarkerRef.current);
    markers.setDimmed(new Set(dimmedDriverIds ?? []));

    // Task routes are static lines; rebuild only when the set actually changes.
    const routeKey = tasks
      .map((t) => `${t.id}:${t.status}:${t.pickupLat},${t.pickupLng}>${t.dropoffLat},${t.dropoffLng}`)
      .join("|");
    if (routeKey !== routeKeyRef.current) {
      routeKeyRef.current = routeKey;
      routes.clearLayers();
      for (const task of tasks) {
        const pickup = coordinates(task.pickupLat, task.pickupLng);
        const dropoff = coordinates(task.dropoffLat, task.dropoffLng);
        if (!pickup || !dropoff) continue;
        const delayed = task.status === "DELAYED";
        L.polyline([pickup, dropoff], {
          color: delayed ? "#F46B7A" : "#C9A44C",
          weight: 6,
          opacity: 0.3,
          interactive: false
        }).addTo(routes);
        L.polyline([pickup, dropoff], {
          color: delayed ? "#F46B7A" : "#34D399",
          weight: 2.5,
          opacity: 0.9,
          interactive: false,
          dashArray: task.status === "COMPLETED" ? undefined : "6 8"
        }).addTo(routes);
      }
    }

    // First frame per event: fit everything, no animation.
    const eventKey = event?.id ?? "none";
    if (fittedEventRef.current !== eventKey) {
      fittedEventRef.current = eventKey;
      bounds.extend(layers.corridors.allBounds());
      if (bounds.isValid()) map.fitBounds(bounds.pad(0.15), { maxZoom: OVERVIEW_MAX_ZOOM, animate: false });
      else map.setView([RIYADH.centerLat, RIYADH.centerLng], RIYADH.defaultZoom, { animate: false });
    }
  }, [map, layers, displayedDrivers, tasks, event, l, isArabic]);

  // Corridor state is a bus event (director today, server tomorrow), never a prop.
  useLiveEvent(
    "corridor:state",
    useCallback((payload) => {
      layersRef.current?.corridors.setState(payload.code, payload.state);
    }, [])
  );

  // Live acknowledgements: the ring a convoy just entered pulses, so does the convoy.
  useLiveEvent(
    "geofence:transition",
    useCallback((payload) => {
      const current = layersRef.current;
      if (!current) return;
      current.geofences.pulseRing(payload.geofenceId ?? payload.geofenceCode, payload.currentRing);
      current.markers.pulse(`driver:${payload.driverId}`);
    }, [])
  );

  // Fullscreen: same DOM node, different box — Leaflet only needs a resize.
  useEffect(() => {
    if (!map) return;
    const timer = window.setTimeout(() => map.invalidateSize({ animate: false }), 260);
    return () => window.clearTimeout(timer);
  }, [map, isFullscreen]);

  // Fullscreen uses the Fullscreen API (top layer — immune to transformed or
  // backdrop-filtered ancestors, and what a projector wants). Where it is
  // unavailable (iOS Safari) the wrapper falls back to `position: fixed`.
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  // Both boxes clip; neither may keep a scroll offset that hides the chrome.
  useEffect(() => {
    const wrapper = wrapperRef.current;
    const stage = stageRef.current;
    if (!wrapper || !stage) return;
    const unpinWrapper = pinScrollOrigin(wrapper);
    const unpinStage = pinScrollOrigin(stage);
    return () => {
      unpinWrapper();
      unpinStage();
    };
  }, []);

  const toggleFullscreen = () => {
    const el = wrapperRef.current;
    if (!isFullscreen) {
      setIsFullscreen(true);
      if (el?.requestFullscreen) el.requestFullscreen({ navigationUI: "hide" }).catch(() => undefined);
      return;
    }
    setIsFullscreen(false);
    if (document.fullscreenElement === el) document.exitFullscreen().catch(() => undefined);
  };

  useEffect(() => {
    if (!isFullscreen) return;
    const el = wrapperRef.current;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      // Native fullscreen handles Escape itself and reports via fullscreenchange.
      if (e.key === "Escape" && document.fullscreenElement !== el) setIsFullscreen(false);
    };
    const onFullscreenChange = () => {
      if (document.fullscreenElement !== el) setIsFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
    };
  }, [isFullscreen]);

  const locateDriver = (driver: Driver) => {
    if (layersRef.current?.controller.focusConvoy(`driver:${driver.id}`)) onSelectDriver?.(driver);
  };

  const recenterTracked = () => {
    if (trackedDriverId) layersRef.current?.controller.focusConvoy(`driver:${trackedDriverId}`);
  };

  const releaseTracked = () => {
    const controller = layersRef.current?.controller;
    if (controller) controller.overview();
    else setTrackedDriverId(null);
  };

  /** Recenter: back onto the tracked convoy, otherwise the whole operation. */
  const recenter = () => {
    if (trackedDriverId && layersRef.current?.controller.focusConvoy(`driver:${trackedDriverId}`)) return;
    layersRef.current?.controller.overview();
  };

  const trackDriver = (driverId: string) => {
    if (!driverId) return releaseTracked();
    const driver = drivers.find((d) => d.id === driverId);
    if (driver) locateDriver(driver);
  };

  const activeCount = displayedDrivers.filter((d) => d.status !== "OFFLINE").length;
  const trackedDriver = trackedDriverId ? drivers.find((d) => d.id === trackedDriverId) : undefined;
  const trackable = displayedDrivers.filter((d) => coordinates(d.currentLat, d.currentLng));
  const activeSiteMeta = activeSiteCode
    ? CONCENTRIC_GEOFENCES.find((g) => g.code === activeSiteCode || g.id === activeSiteCode)
    : undefined;

  return (
    <div
      ref={wrapperRef}
      className={mapShellClassName(isFullscreen, className)}
      data-fullscreen={isFullscreen || undefined}
      data-map-variant={variant}
    >
      {/* Control bar: a positioned layer above the stage, never squeezed or scrolled away. */}
      {variant === "warroom" ? (
        <div
          className="map-chrome warroom-map-bezel flex h-10 shrink-0 items-center gap-1.5 overflow-hidden border-b border-hairline bg-surface-2/95 px-2.5 backdrop-blur-md"
          data-warroom-map-bezel
        >
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-ok/35 bg-ok/10 px-2 py-0.5 text-[11px] font-bold text-ok">
            <span className="size-1.5 rounded-full bg-ok" aria-hidden />
            <bdi dir="ltr" className="font-tnum">
              {activeCount}/{displayedDrivers.length}
            </bdi>
          </span>

          <div
            role="group"
            aria-label={isArabic ? "المواقع المخصصة" : "Dedicated places"}
            className="flex shrink-0 items-center gap-0.5 rounded-md border border-hairline bg-surface-1 p-0.5"
          >
            {WARROOM_SITE_BUTTONS.map((s) => {
              const active = (activeSiteCode ?? null) === s.code;
              return (
                <button
                  key={s.code ?? "ALL"}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    onSelectSite?.(s.code);
                    if (s.code) layersRef.current?.controller.focusSite(s.code);
                    else layersRef.current?.controller.overview();
                  }}
                  className={cn(
                    "min-h-6 rounded px-2 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:shadow-focus",
                    active
                      ? "bg-gold-500/20 text-gold-300 ring-1 ring-gold-500/50"
                      : "text-ink-muted hover:text-ink"
                  )}
                >
                  {isArabic ? s.ar : s.en}
                </button>
              );
            })}
          </div>

          {onCarFilterChange ? (
            <div
              role="group"
              aria-label={isArabic ? "تصفية حالة المركبات" : "Car status filter"}
              className="warroom-bezel-status flex shrink-0 items-center gap-0.5 rounded-md border border-hairline bg-surface-1 p-0.5"
            >
              {WARROOM_STATUS_BUTTONS.map((st) => {
                const active = carFilter === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onCarFilterChange(st.id)}
                    className={cn(
                      "min-h-6 rounded px-2 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:shadow-focus",
                      active
                        ? "bg-surface-3 text-gold-300 ring-1 ring-gold-500/40"
                        : "text-ink-muted hover:text-ink"
                    )}
                  >
                    {isArabic ? st.ar : st.en}
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="ms-auto flex shrink-0 items-center gap-1">
            <div
              role="group"
              aria-label={isArabic ? "نمط الخريطة" : "Map style"}
              className="flex shrink-0 items-center gap-0.5 rounded-md border border-hairline bg-surface-1 p-0.5"
            >
              {MODES.map((m) => {
                const active = mapMode === m.id;
                const label = isArabic ? m.ar : m.en;
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={active}
                    aria-label={label}
                    title={label}
                    onClick={() => setMapMode(m.id)}
                    className={cn(
                      "inline-flex min-h-6 items-center gap-1 rounded px-1.5 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:shadow-focus",
                      active ? "bg-surface-3 text-gold-300 ring-1 ring-gold-500/40" : "text-ink-muted hover:text-ink"
                    )}
                  >
                    <m.icon size={12} aria-hidden />
                    <span className="warroom-bezel-label hidden xl:inline">{label}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              aria-pressed={showGeofences}
              aria-label={isArabic ? "حلقات السياج" : "Geofences"}
              title={isArabic ? "حلقات السياج" : "Toggle geofence rings"}
              onClick={() => setShowGeofences((prev) => !prev)}
              className={cn(
                "inline-flex size-7 items-center justify-center rounded-md border text-xs transition-colors focus-visible:outline-none focus-visible:shadow-focus",
                showGeofences
                  ? "border-gold-500/45 bg-gold-500/15 text-gold-300"
                  : "border-hairline bg-surface-1 text-ink-muted hover:text-ink"
              )}
            >
              <Radar size={13} aria-hidden />
            </button>

            {onToggleRoutes ? (
              <button
                type="button"
                aria-pressed={showRoutes}
                aria-label={isArabic ? "مسارات المهام" : "Mission routes"}
                title={isArabic ? "إظهار/إخفاء مسارات المهام" : "Toggle mission routes"}
                onClick={onToggleRoutes}
                className={cn(
                  "inline-flex size-7 items-center justify-center rounded-md border text-xs transition-colors focus-visible:outline-none focus-visible:shadow-focus",
                  showRoutes
                    ? "border-gold-500/45 bg-gold-500/15 text-gold-300"
                    : "border-hairline bg-surface-1 text-ink-muted hover:text-ink"
                )}
              >
                <Route size={13} aria-hidden />
              </button>
            ) : null}

            <button
              type="button"
              disabled={layers === null}
              aria-label={isArabic ? "إعادة التمركز" : "Recenter"}
              title={isArabic ? "إعادة التمركز" : "Recenter"}
              onClick={recenter}
              className="inline-flex size-7 items-center justify-center rounded-md border border-hairline bg-surface-1 text-ink-muted transition-colors hover:border-gold-500/50 hover:text-ink disabled:opacity-40 focus-visible:outline-none focus-visible:shadow-focus"
            >
              <LocateFixed size={13} aria-hidden />
            </button>

            <button
              type="button"
              aria-label={isFullscreen ? l("Exit Fullscreen") : l("Fullscreen")}
              title={isFullscreen ? l("Exit Fullscreen") : l("Expand Fullscreen Operational Deck")}
              onClick={toggleFullscreen}
              className="inline-flex h-7 items-center gap-1 rounded-md bg-gold-500 px-2 text-[11px] font-bold text-surface-0 transition-colors hover:bg-gold-300 focus-visible:outline-none focus-visible:shadow-focus"
            >
              {isFullscreen ? <Minimize2 size={12} aria-hidden /> : <Maximize2 size={12} aria-hidden />}
              <span className="warroom-bezel-label hidden 2xl:inline">
                {isFullscreen ? l("Exit") : l("Fullscreen")}
              </span>
            </button>
          </div>
        </div>
      ) : (
        <div className="map-chrome flex flex-wrap items-center justify-between gap-3 border-b border-hairline bg-surface-2/90 px-4 py-2.5 backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-3">
            <StatusPill status="LIVE" size="sm" />
            <div className="min-w-0">
              <p className="truncate text-sm font-bold tracking-tight text-gold-500">
                {isFullscreen ? l("Fullscreen Operational Tactical Map") : l("Operations Map")}
              </p>
              <p className="font-tnum truncate text-xs text-ink-muted">
                {RIYADH.centerLat.toFixed(4)}° N, {RIYADH.centerLng.toFixed(4)}° E · {activeCount} {l("Active Fleets")} ·{" "}
                {tasks.length} {l("Missions")}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Never breakpoint-hidden: browser zoom shrinks the viewport below `md`. */}
            <Segmented
              ariaLabel={isArabic ? "تصفية حسب المنطقة" : "Filter by zone"}
              items={ZONES.map((z) => ({ id: z.id, label: isArabic ? z.ar : z.en }))}
              value={selectedZone}
              onChange={setSelectedZone}
            />
            <Segmented
              ariaLabel={isArabic ? "نمط الخريطة" : "Map style"}
              items={MODES.map((m) => ({
                id: m.id,
                label: isArabic ? m.ar : m.en,
                icon: <m.icon size={12} aria-hidden />
              }))}
              value={mapMode}
              onChange={setMapMode}
              compactLabels
            />
            <label className="flex items-center gap-1.5 text-xs font-semibold text-ink-muted">
              <span className="hidden sm:inline">{isArabic ? "حالة المركبات" : "Vehicle status"}</span>
              <select
                aria-label={isArabic ? "حالة المركبات" : "Vehicle status"}
                className="h-8 rounded-lg border border-hairline bg-surface-1 px-2 text-xs text-ink"
                value={vehicleStatus}
                onChange={(e) => setVehicleStatus(e.target.value as VehicleStatusFilter)}
              >
                {VEHICLE_STATUS_FILTERS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {isArabic ? s.ar : s.en}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-xs font-semibold text-ink-muted">
              <Crosshair size={13} className="text-gold-500" aria-hidden />
              <span className="hidden sm:inline">{isArabic ? "تركيز التتبع" : "Tracking focus"}</span>
              <select
                aria-label={isArabic ? "تركيز التتبع" : "Tracking focus"}
                className="h-8 max-w-[12rem] rounded-lg border border-hairline bg-surface-1 px-2 text-xs text-ink"
                value={trackedDriverId ?? ""}
                disabled={layers === null}
                onChange={(e) => trackDriver(e.target.value)}
              >
                <option value="">{isArabic ? "بدون تتبع" : "Not tracking"}</option>
                {trackable.map((d) => (
                  <option key={d.id} value={d.id}>
                    {l(d.user.name)}
                  </option>
                ))}
                {trackedDriver && !trackable.some((d) => d.id === trackedDriver.id) && (
                  <option value={trackedDriver.id}>{l(trackedDriver.user.name)}</option>
                )}
              </select>
            </label>
            <Button
              size="sm"
              variant="outline"
              disabled={layers === null}
              onClick={recenter}
              leadingIcon={<LocateFixed size={13} aria-hidden />}
              aria-label={isArabic ? "إعادة التمركز" : "Recenter"}
              title={isArabic ? "إعادة التمركز" : "Recenter"}
            >
              <span className="hidden sm:inline">{isArabic ? "إعادة التمركز" : "Recenter"}</span>
            </Button>
            <Button
              size="sm"
              variant={showGeofences ? "outline" : "ghost"}
              aria-pressed={showGeofences}
              aria-label={isArabic ? "حلقات السياج" : "Geofences"}
              onClick={() => setShowGeofences((prev) => !prev)}
              leadingIcon={<Radar size={13} aria-hidden />}
              title={isArabic ? "تبديل حلقات السياج الجغرافي" : "Toggle geofence rings"}
            >
              <span className="hidden sm:inline">{isArabic ? "حلقات السياج" : "Geofences"}</span>
            </Button>
            <Button
              size="sm"
              variant="gold"
              onClick={toggleFullscreen}
              leadingIcon={isFullscreen ? <Minimize2 size={13} aria-hidden /> : <Maximize2 size={13} aria-hidden />}
              title={isFullscreen ? l("Exit Fullscreen") : l("Expand Fullscreen Operational Deck")}
            >
              {isFullscreen ? l("Exit Fullscreen") : l("Fullscreen")}
            </Button>
          </div>

          {/* Tracking focus lives in the chrome, not over the canvas: zoom can never hide it. */}
          {trackedDriver && (
            <TrackingHud
              driver={trackedDriver}
              isArabic={isArabic}
              ready={layers !== null}
              l={l}
              onRecenter={recenterTracked}
              onRelease={releaseTracked}
            />
          )}
          {tileNotice && (
            <p role="status" data-map-tile-notice={tileStatus ?? undefined} className="w-full text-xs text-warn">
              {tileNotice}
            </p>
          )}
        </div>
      )}

      {/* Canvas + (fullscreen) sidebar. The map node is never remounted. */}
      <div className={cn("flex min-h-0 flex-1", isFullscreen ? "gap-3 p-3" : "")}>
        <div
          ref={stageRef}
          className={cn(
            "map-stage relative min-w-0 flex-1 overflow-hidden bg-surface-0",
            isFullscreen ? "rounded-lg border border-gold-500/30" : height
          )}
        >
          <div ref={containerRef} className="h-full w-full" />

          {variant === "warroom" && (trackedDriver || activeSiteMeta || tileNotice) ? (
            <div className="map-hud pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-start justify-end gap-2">
              {tileNotice ? (
                <p
                  role="status"
                  data-map-tile-notice={tileStatus ?? undefined}
                  className="pointer-events-auto rounded-lg border border-warn/40 bg-surface-1/90 px-2.5 py-1 text-xs text-warn backdrop-blur-md"
                >
                  {tileNotice}
                </p>
              ) : null}
              {trackedDriver || activeSiteMeta ? (
                <div
                  role="status"
                  data-map-hud="warroom-focus"
                  className="pointer-events-auto flex items-center gap-2 rounded-lg border border-gold-500/45 bg-surface-1/92 py-1 pe-1 ps-2.5 text-xs shadow-xl backdrop-blur-md"
                >
                  <Crosshair size={13} className="shrink-0 text-gold-500" aria-hidden />
                  <span className="max-w-[14rem] truncate font-semibold text-ink">
                    {trackedDriver
                      ? `${isArabic ? "تتبع:" : "Tracking:"} ${l(trackedDriver.user.name)}`
                      : isArabic
                        ? activeSiteMeta?.nameAr
                        : activeSiteMeta?.nameEn}
                  </span>
                  {activeRing ? (
                    <Badge tone="gold">{pick(RING_LABEL[activeRing], isArabic)}</Badge>
                  ) : null}
                  {trackedDriver ? (
                    <button
                      type="button"
                      disabled={layers === null}
                      onClick={recenterTracked}
                      aria-label={isArabic ? "إعادة التمركز على القافلة" : "Re-center on convoy"}
                      className="grid size-6 place-items-center rounded text-ink-muted hover:bg-white/10 hover:text-ink disabled:opacity-40"
                    >
                      <LocateFixed size={12} aria-hidden />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      releaseTracked();
                      onClearSelection?.();
                    }}
                    aria-label={isArabic ? "مسح التحديد" : "Clear focus"}
                    className="grid size-6 place-items-center rounded text-ink-muted hover:bg-white/10 hover:text-ink"
                  >
                    <X size={12} aria-hidden />
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {!isFullscreen && (
            <div className="pointer-events-none absolute inset-x-3 bottom-3 z-[500] flex items-end justify-between gap-2">
              <div className="font-tnum flex items-center gap-3 rounded-lg border border-hairline bg-surface-1/85 px-3 py-1.5 text-xs text-ink-muted shadow-xl backdrop-blur-md">
                <span className="flex items-center gap-1.5 font-semibold text-ok">
                  <span className="size-2 rounded-full bg-ok" aria-hidden />
                  {activeCount} {l("Chauffeurs Active")}
                </span>
                <span className="text-ink-faint" aria-hidden>
                  |
                </span>
                <span>
                  {tasks.length} {l("Active Missions")}
                </span>
              </div>
            </div>
          )}
        </div>

        {isFullscreen && (
          <aside className="flex w-full max-w-sm flex-col gap-3 overflow-hidden lg:max-w-md">
            <IconTabNav
              tabs={FULLSCREEN_TABS}
              value={fullscreenTab}
              onChange={setFullscreenTab}
              layoutId="map-fullscreen-tabs"
              ariaLabel={isArabic ? "لوحات الخريطة" : "Map panels"}
            />
            <div className="flex-1 space-y-2 overflow-y-auto pe-1">
              {fullscreenTab === "drivers" &&
                displayedDrivers.map((driver) => {
                  const telemetry = layers?.markers.telemetry(`driver:${driver.id}`);
                  const vehicle = describeVehicle(driver, l);
                  const selected = selectedDriverId === driver.id;
                  return (
                    <div
                      key={driver.id}
                      className={cn(
                        "rounded-lg border bg-surface-2 p-3 transition-colors duration-base",
                        selected ? "border-gold-500/60" : "border-hairline"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-bold text-ink">{l(driver.user.name)}</span>
                        <span className="font-tnum rounded border border-ok/30 bg-ok/10 px-2 py-0.5 text-xs font-bold text-ok">
                          {(driver.speedKmh ?? telemetry?.speedKmh ?? 0) > 0 ? (driver.speedKmh ?? telemetry?.speedKmh) : "—"}{" "}
                          {isArabic ? "كم/س" : "km/h"}
                        </span>
                      </div>
                      {vehicle && <p className="mt-1 text-xs text-ink-muted">{vehicle}</p>}
                      <div className="mt-2 flex items-center justify-between">
                        <StatusPill status={driver.status} size="sm" />
                        <Button size="sm" variant="ghost" onClick={() => locateDriver(driver)} leadingIcon={<Crosshair size={12} aria-hidden />}>
                          {isArabic ? "تحديد على الخريطة" : "Locate"}
                        </Button>
                      </div>
                    </div>
                  );
                })}

              {fullscreenTab === "guests" &&
                VIP_GUESTS_ROSTER.map((vip) => (
                  <div key={vip.name} className="rounded-lg border border-gold-500/20 bg-surface-2 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-xs font-bold text-ink">
                        <Crown size={13} className="text-gold-500" aria-hidden />
                        <span className="truncate">{vip.name}</span>
                      </span>
                      <Badge tone="gold">VIP</Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-gold-300">{vip.title}</p>
                    <div className="mt-2 space-y-1 border-t border-hairline pt-1.5 text-xs text-ink-muted">
                      <p className="flex items-center gap-1.5">
                        <Car size={11} className="shrink-0 text-gold-500" aria-hidden />
                        <span>
                          {l("Chauffeur")}: <span className="font-semibold text-ink">{vip.driver}</span> ({vip.vehicle})
                        </span>
                      </p>
                      <p className="flex items-center gap-1.5">
                        <MapPin size={11} className="shrink-0 text-info" aria-hidden />
                        <span>
                          {l("Corridor")}: <span className="text-ink">{vip.location}</span>
                        </span>
                      </p>
                      <p className="flex items-center gap-1.5 font-semibold text-ok">
                        <span className="inline-block size-1.5 rounded-full bg-ok" aria-hidden />
                        <span>{vip.status}</span>
                      </p>
                    </div>
                  </div>
                ))}

              {fullscreenTab === "tasks" &&
                tasks.map((task) => (
                  <div key={task.id} className="rounded-lg border border-hairline bg-surface-2 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-ink">{l(task.type)}</span>
                      <StatusPill status={task.status} size="sm" />
                    </div>
                    <p className="mt-1 text-xs text-ink-muted">
                      {l(task.pickupLocation)} → {l(task.dropoffLocation)}
                    </p>
                    <p className="mt-1 text-xs text-ink-faint">
                      {l("Owner")}: {l(task.ownerName)}
                    </p>
                  </div>
                ))}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

/** Outer box classes. Both modes keep `.map-shell` so Leaflet's z-index stays scoped. */
export function mapShellClassName(isFullscreen: boolean, className = ""): string {
  return cn(
    "map-shell flex flex-col overflow-hidden bg-surface-1",
    isFullscreen
      ? "fixed inset-0 z-map-full h-screen w-screen rounded-none animate-fade-in"
      : cn("rounded-lg border border-hairline shadow-2xl", className)
  );
}

function driverIdFromMarker(markerId: string | null): string | null {
  return markerId?.startsWith("driver:") ? markerId.slice("driver:".length) : null;
}

/**
 * Tracking focus: which convoy the camera follows, with re-center and
 * release. Rendered as a full-width row of the chrome bar (outside the
 * Leaflet stage), so zooming, panning or tile loading can never cover it.
 */
export function TrackingHud({
  driver,
  isArabic,
  ready,
  l,
  onRecenter,
  onRelease
}: {
  driver: Driver;
  isArabic: boolean;
  /** False until the map and its layers exist; actions are disabled meanwhile. */
  ready: boolean;
  l: (value: string | number | null | undefined) => string;
  onRecenter: () => void;
  onRelease: () => void;
}) {
  const recenterLabel = isArabic ? "إعادة التمركز على القافلة" : "Re-center on convoy";
  const releaseLabel = isArabic ? "إيقاف التتبع وعرض الكل" : "Stop tracking and show all";
  return (
    <div className="map-hud flex w-full min-w-0 justify-end" data-map-hud="tracking" dir={isArabic ? "rtl" : "ltr"}>
      <div
        role="status"
        aria-label={isArabic ? "تتبع القافلة" : "Convoy tracking"}
        className="flex min-w-0 max-w-full items-center gap-2 rounded-lg border border-gold-500/40 bg-surface-1/90 py-1 pe-1 ps-3 shadow-xl backdrop-blur-md"
      >
        <Crosshair size={13} className="shrink-0 text-gold-500" aria-hidden />
        <div className="min-w-0">
          <p className="text-xs text-ink-faint">{isArabic ? "تتبع" : "Tracking"}</p>
          <p className="truncate text-xs font-bold text-ink">{l(driver.user.name)}</p>
        </div>
        <StatusPill status={driver.status} size="sm" />
        <Button
          size="sm"
          variant="ghost"
          className="px-2"
          disabled={!ready}
          onClick={onRecenter}
          aria-label={recenterLabel}
          title={recenterLabel}
        >
          <LocateFixed size={13} aria-hidden />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="px-2"
          disabled={!ready}
          onClick={onRelease}
          aria-label={releaseLabel}
          title={releaseLabel}
        >
          <X size={13} aria-hidden />
        </Button>
      </div>
    </div>
  );
}

function describeVehicle(driver: Driver, l: (v: string | number | null | undefined) => string): string {
  const extra = driver as Driver & { vehicleModel?: string; plateNumber?: string };
  return [extra.vehicleModel ? l(extra.vehicleModel) : null, extra.plateNumber ?? null].filter(Boolean).join(" · ");
}

/** Small segmented control for the map chrome (zone filter, tile mode). */
function Segmented<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className,
  compactLabels = false
}: {
  items: { id: T; label: string; icon?: ReactNode }[];
  value: T;
  onChange: (id: T) => void;
  ariaLabel: string;
  className?: string;
  /** Hide text on narrow screens, keep icons. */
  compactLabels?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn("flex flex-wrap items-center gap-1 rounded-lg border border-hairline bg-surface-1 p-1", className)}
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={active}
            aria-label={compactLabels ? item.label : undefined}
            title={compactLabels ? item.label : undefined}
            onClick={() => onChange(item.id)}
            className={cn(
              "flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold transition-colors duration-base",
              active ? "bg-surface-3 text-gold-500 ring-1 ring-gold-500/40" : "text-ink-muted hover:text-ink"
            )}
          >
            {item.icon}
            <span className={compactLabels ? "hidden sm:inline" : undefined}>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}
