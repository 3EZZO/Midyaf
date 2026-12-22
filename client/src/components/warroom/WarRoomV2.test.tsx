import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Driver, Task } from "@shared/domain";

const i18nState = vi.hoisted(() => ({ language: "en" }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: i18nState })
}));

vi.mock("leaflet", () => ({ default: {} }));

vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  useReducedMotion: () => true
}));

import {
  WARROOM_SITES,
  classifyScheduleBucket,
  inferSiteCodeForTask,
  isRingCongested
} from "./useWarRoomCommand";
import { TooltipProvider } from "../ui";
import { SovereignCommandBridge } from "./SovereignCommandBridge";

const drivers: Driver[] = [
  {
    id: "drv_alpha",
    status: "EN_ROUTE",
    currentLat: 24.9576,
    currentLng: 46.6988,
    speedKmh: 48,
    captainType: "VIP_CAPTAIN",
    user: { id: "usr_1", name: "Capt. Sultan Al-Otaibi" }
  } as unknown as Driver,
  {
    id: "drv_bravo",
    status: "AVAILABLE",
    currentLat: 24.7648,
    currentLng: 46.6416,
    speedKmh: 0,
    captainType: "VIP_CAPTAIN",
    user: { id: "usr_2", name: "Capt. Fahad Al-Qahtani" }
  } as unknown as Driver
];

const tasks: Task[] = [
  {
    id: "tsk_1",
    type: "VIP_ESCORT",
    status: "EN_ROUTE",
    pickupLocation: "KKIA Royal Terminal 5",
    dropoffLocation: "The Ritz-Carlton Riyadh",
    scheduledAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    driverId: "drv_alpha",
    ownerName: "Ops Command"
  } as unknown as Task,
  {
    id: "tsk_2",
    type: "AIRPORT_PICKUP",
    status: "PENDING",
    pickupLocation: "KAFD Plenary Hall",
    dropoffLocation: "Diriyah Bujairi Terrace",
    scheduledAt: new Date(Date.now() + 25 * 60_000).toISOString(),
    driverId: null,
    ownerName: "Ops Command"
  } as unknown as Task
];

afterEach(() => {
  i18nState.language = "en";
});

describe("War Room v2 domain helpers", () => {
  it("classifies Past, Now, and Next schedule buckets accurately (future ASSIGNED stays Next)", () => {
    const nowMin = 10 * 60 + 30; // 10:30
    expect(
      classifyScheduleBucket({ status: "COMPLETED", delayed: false, scheduledAt: "09:45" }, nowMin)
    ).toBe("past");
    expect(
      classifyScheduleBucket({ status: "EN_ROUTE", delayed: false, scheduledAt: "10:40" }, nowMin)
    ).toBe("now");
    expect(
      classifyScheduleBucket({ status: "PENDING", delayed: true, scheduledAt: "11:00" }, nowMin)
    ).toBe("now");
    expect(
      classifyScheduleBucket({ status: "ASSIGNED", delayed: false, scheduledAt: "10:15" }, nowMin)
    ).toBe("now");
    // Future assigned task belongs to Next until its scheduled time arrives (E2)
    expect(
      classifyScheduleBucket({ status: "ASSIGNED", delayed: false, scheduledAt: "14:20" }, nowMin)
    ).toBe("next");
  });

  it("alerts Docked Bay congestion strictly over capacity (never at 1/1)", () => {
    const ritz = WARROOM_SITES.find((s) => s.code === "RITZ_CARLTON_RIYADH")!;
    expect(ritz.capacity.DOCKED_BAY).toBe(1);
    expect(isRingCongested(ritz, "DOCKED_BAY", 1)).toBe(false);
    expect(isRingCongested(ritz, "DOCKED_BAY", 2)).toBe(true);
    expect(isRingCongested(ritz, "CURBSIDE_GATE", 2)).toBe(true);
    expect(isRingCongested(ritz, "CURBSIDE_GATE", 1)).toBe(false);
  });

  it("infers dedicated site code from task locations", () => {
    expect(
      inferSiteCodeForTask({ pickupLocation: "KKIA Terminal 5", dropoffLocation: "Ritz-Carlton" })
    ).toBe("KKIA_ROYAL_T5");
    expect(
      inferSiteCodeForTask({ pickupLocation: "KAFD Plenary", dropoffLocation: "Main Stage" })
    ).toBe("KAFD_PLENARY_HALL");
  });
});

describe("War Room v2 SovereignCommandBridge layout & integration", () => {
  it("renders Status of Cars with integrated Ring Occupancy, 40px button bezel, Schedule Bar, Radar, Mission Log, and Entry Briefing", () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <SovereignCommandBridge
          isOpen
          onClose={() => {}}
          isDemoMode
          drivers={drivers}
          tasks={tasks}
        />
      </TooltipProvider>
    );

    // 1. Status of Cars + integrated Dedicated Places & Ring Occupancy (no standalone OccupancyStrip)
    expect(html).toContain("Status of Cars");
    expect(html).toContain("data-dedicated-places-matrix");
    expect(html).not.toContain('data-panel="occupancy"');
    expect(html).not.toContain('data-panel="heartbeat"');

    // 2. Compact button-only map bezel (zero <select> inside bezel)
    const bezelMatch = html.match(/data-warroom-map-bezel[^>]*>([\s\S]*?)<div class="flex min-h-0 flex-1">/);
    expect(bezelMatch).toBeTruthy();
    expect(bezelMatch![1]).not.toContain("<select");
    expect(bezelMatch![1]).toContain("KKIA");
    expect(bezelMatch![1]).toContain("Diriyah");

    // 3. Dedicated Event Schedule Top Bar
    expect(html).toContain("data-warroom-schedule-bar");
    expect(html).toContain("Event Schedule");
    expect(html).toContain("Full schedule");

    // 4. Command Ring Radar controls
    expect(html).toContain("Command Ring Radar");
    expect(html).toContain("data-radar-link-toggle");
    expect(html).toContain('data-radar-directive="hold"');
    expect(html).toContain('data-radar-directive="vip"');
    expect(html).toContain("data-radar-smart-action");

    // 5. Active Mission Log with collapsed 1-line composer
    expect(html).toContain("data-mission-composer");
    expect(html).not.toContain("data-mission-composer-details");

    // 6. Grand center-stage Operational Entry Briefing overlay
    expect(html).toContain("data-warroom-entry-briefing");
    expect(html).toContain("What Happened Priorly");
    expect(html).toContain("Incoming &amp; Next Tasks");
    expect(html).toContain("Enter Operations Deck");
  });

  it("renders full Arabic RTL labels and isolated LTR ratio bdi elements without raw status enums", () => {
    i18nState.language = "ar";
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <SovereignCommandBridge
          isOpen
          onClose={() => {}}
          isDemoMode
          drivers={drivers}
          tasks={tasks}
        />
      </TooltipProvider>
    );
    expect(html).toContain("حالة المركبات");
    expect(html).toContain("الأماكن المخصصة وإشغال الحلقات");
    expect(html).toContain("جدول الفعالية");
    expect(html).toContain("إحاطة دخول غرفة العمليات");
    expect(html).toContain('<bdi dir="ltr">');
    expect(html).toContain('tabindex="-1"');
    expect(html).not.toContain(">EN_ROUTE<");
    expect(html).not.toContain(">PENDING<");
  });

  it("uses snap.siteCode (physical site) rather than destination when counting scripted ring occupancy", () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), "client/src/components/warroom/useWarRoomCommand.ts"),
      "utf8"
    );
    expect(src).toContain("snap.siteCode");
    expect(src).not.toContain("physicalSiteCode: dedicatedSite");
  });

  it("remaps sovereignArrival spotlight beats away from removed occupancy/heartbeat panels", () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), "client/src/lib/demo/scripts/sovereignArrival.ts"),
      "utf8"
    );
    expect(src).not.toContain('panelId: "occupancy"');
    expect(src).not.toContain('panelId: "heartbeat"');
  });
});
