import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import type { Driver, MidyafData, Session, Task } from "@shared/domain";
import { eventTaskCards, TASK_CARD_LIMIT } from "../lib/eventTaskCards";
import type { PortalProps } from "../pages/types";

// Translation is not initialised in tests; use a fixed English language.
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } })
}));

// The organizer workspace and radar are tested in their own files; here only their placement matters.
vi.mock("./OrganizerWorkspace", async () => ({
  ...(await vi.importActual<typeof import("./OrganizerWorkspace")>("./OrganizerWorkspace")),
  OrganizerWorkspace: ({ session, isArabic, newEventRequest = 0, onNewEventRequestTaken }: { session?: Session | null; isArabic: boolean; newEventRequest?: number; onNewEventRequestTaken?: (id: number) => void }) => (
    <div
      data-organizer-workspace={session?.user.role ?? "none"}
      data-arabic={String(isArabic)}
      data-new-event-request={String(newEventRequest)}
      data-new-event-ack={typeof onNewEventRequestTaken}
    />
  )
}));
vi.mock("./EventRadar", () => ({
  OperationalEventEntry: ({ empty }: { empty?: ReactNode }) => <div data-operational-radar>{empty}</div>
}));
vi.mock("./AiPanel", () => ({ AiPanel: () => null }));
vi.mock("./charts", () => ({ ArcGauge: () => null, Funnel: () => null, StackedBars: () => null }));
const orgState = vi.hoisted(() => ({ value: {} as { data?: { organizations: unknown[] } } }));
vi.mock("../lib/workspaceApi", () => ({ useWorkspaceResource: (_token: string, path: string | null) => path === "/operations/company-feed" ? {data:{events:[],tasks:[],threads:[],updates:[]}} : orgState.value, workspaceRequest: vi.fn() }));

import {
  canReviewSupplierQuotes,
  defaultQuoteIntakeId,
  EventTaskList,
  SilaOperationsDashboard,
  silaNewEventShortcut,
  silaTabChange,
  type SilaTab
} from "./SilaOperationsDashboard";
import { NEW_EVENT_LABEL_AR, NEW_EVENT_LABEL_EN } from "./OrganizerWorkspace";
import { CompanyDashboard } from "../pages/ops/CompanyDashboard";

/**
 * VIS-04: the operations task cards come from the current event's tasks and
 * the scoped drivers, and the seeded client chat is gone. No DOM test
 * environment exists here, so the list is rendered with react-dom/server;
 * tab switching itself is left to the browser check.
 */

const source = fs.readFileSync(
  path.join(process.cwd(), "client/src/components/SilaOperationsDashboard.tsx"),
  "utf8"
);

const driver = (id: string, name: string): Driver =>
  ({ id, status: "ASSIGNED", user: { id: `u-${id}`, name } }) as unknown as Driver;

const task = (overrides: Partial<Task> & { id: string }): Task =>
  ({
    eventId: "evt",
    type: "AIRPORT_PICKUP",
    status: "ASSIGNED",
    pickupLocation: "Pickup",
    dropoffLocation: "Dropoff",
    scheduledAt: "2027-01-01T10:00:00.000Z",
    ...overrides
  }) as Task;

function render(tasks: Task[], drivers: Driver[], isArabic = false) {
  return renderToStaticMarkup(
    <EventTaskList cards={eventTaskCards(tasks, drivers, isArabic)} isArabic={isArabic} />
  );
}

describe("EventTaskList", () => {
  it("renders each event's own routes and captains", () => {
    const first = render(
      [task({ id: "a1", pickupLocation: "Taif Airport", dropoffLocation: "Shubra Palace", driverId: "d1" })],
      [driver("d1", "Majed Rashed")]
    );
    const second = render(
      [task({ id: "b1", type: "HOTEL_TRANSFER", pickupLocation: "Hail Station", dropoffLocation: "Aja Lodge", driverId: "d2" })],
      [driver("d2", "Yousef Amin")]
    );

    expect(first).toContain("Taif Airport → Shubra Palace");
    expect(first).toContain("Majed Rashed");
    expect(first).toContain("Airport pickup");
    expect(first).not.toContain("Hail Station");
    expect(second).toContain("Hail Station → Aja Lodge");
    expect(second).toContain("Yousef Amin");
    expect(second).toContain("Hotel transfer");
    expect(second).not.toContain("Majed Rashed");
  });

  it("shows honest unassigned, unnamed-captain and missing-time states", () => {
    const html = render(
      [
        task({ id: "u1", pickupLocation: "Gate A" }),
        task({ id: "u2", pickupLocation: "Gate B", driverId: "hidden" }),
        task({ id: "u3", pickupLocation: "Gate C", scheduledAt: "" })
      ],
      []
    );
    expect(html).toContain("Unassigned");
    expect(html).toContain("Captain assigned (name not available)");
    expect(html).toContain("No time set");
    expect(html).toContain("Scheduled ·");
  });

  it("renders Arabic labels for the same data", () => {
    const html = render([task({ id: "x1", type: "VIP_ESCORT", ownerName: "Field Lead" })], [], true);
    expect(html).toContain("مرافقة كبار الشخصيات");
    expect(html).toContain("المسؤول:");
    expect(html).toContain("Field Lead");
  });

  it("has an empty state and a limit note instead of invented rows", () => {
    expect(render([], [])).toContain("No tasks for this event yet");
    const many = Array.from({ length: TASK_CARD_LIMIT + 3 }, (_, i) => task({ id: `m${i}` }));
    expect(render(many, [])).toContain(`Showing ${TASK_CARD_LIMIT} of ${TASK_CARD_LIMIT + 3} tasks`);
  });
});

describe("company messaging and task schedule", () => {
  it("renders the real event feed in both tabs and a rehearsal notice in demo mode", () => {
    expect(renderSila({initialTab:"reports"})).toContain("No company messages yet");
    expect(renderSila({initialTab:"delegation"})).toContain("No company-submitted tasks yet");
    expect(renderSila({initialTab:"reports",isDemoMode:true})).toContain("Rehearsal mode");
    expect(renderSila({initialTab:"delegation",isDemoMode:true})).toContain("Rehearsal mode");
  });
});

describe("SilaOperationsDashboard source", () => {
  it("no longer carries the fixed sample delegations or seeded chat", () => {
    for (const fixed of [
      "UK Delegation",
      "Four Seasons",
      "Saud Al Otaibi",
      "Sultan Al Ghamdi",
      "Ministry of Culture",
      "all 12 vehicles",
      "handleSendClientReply",
      "TaskDelegation"
    ]) {
      expect(source).not.toContain(fixed);
    }
    expect(source).toMatch(/eventTaskCards\(tasks, data\.drivers, isArabic\)/);
  });
});

/**
 * SILA-INTAKE-002: Sila → Intake is the default tab and embeds the organizer
 * workspace (the only event-creation form) in normal and demo modes. The
 * live radar sits in Fleet; nothing is hidden under a previous-workspace drawer.
 */
const session = (role: Session["user"]["role"]) =>
  ({
    accessToken: "synthetic",
    refreshToken: "synthetic",
    user: { id: "synthetic", role, name: "Synthetic", email: "synthetic@example.test", phone: "", language: "en" }
  }) as Session;

const emptyData = {
  events: [],
  drivers: [],
  guestJourneys: [],
  activityIntakes: [],
  companyReports: [],
  contracts: []
} as unknown as MidyafData;

/** The Sila hero shortcut (opening tag and label). */
const shortcut = (html: string) =>
  html.match(/<button[^>]*data-sila-new-event="shortcut"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? "";

function renderSila({
  isDemoMode = false,
  isArabic = false,
  initialTab,
  data = emptyData,
  role = "LOGISTICS_MANAGER"
}: { isDemoMode?: boolean; isArabic?: boolean; initialTab?: SilaTab; data?: MidyafData; role?: Session["user"]["role"] } = {}) {
  return renderToStaticMarkup(
    <SilaOperationsDashboard
      data={data}
      session={session(role)}
      isDemoMode={isDemoMode}
      isArabic={isArabic}
      initialTab={initialTab}
    />
  );
}

const selectedTab = (html: string) =>
  html.match(/role="tab" aria-selected="true"(?:(?!<\/button>)[\s\S])*?<span class="relative">([^<]+)<\/span>/)?.[1];

describe("Sila Intake", () => {
  afterEach(() => {
    orgState.value = {};
  });

  for (const isDemoMode of [false, true]) {
    it(`opens on Intake with the embedded organizer workspace${isDemoMode ? " in demo mode" : ""}`, () => {
      const html = renderSila({ isDemoMode });
      expect(selectedTab(html)).toBe("Intake");
      expect(html).toContain('data-organizer-workspace="LOGISTICS_MANAGER"');
      expect(html).toContain("How to enter a new event");
      expect(html).toContain(`Press «${NEW_EVENT_LABEL_EN}»`);
      expect(html).toContain("Save &amp; open event plan");
      expect(html).toContain("Approve plan &amp; unlock operations");
      // No second form, no legacy drawer, and the radar is not on the default tab.
      expect(html).not.toContain("<form");
      expect(html).not.toContain("Previous personal workspace");
      expect(html).not.toContain("data-operational-radar");
    });
  }

  it("displays Operations / عمليات as the dashboard title without Sila branding", () => {
    const enHtml = renderSila({ isArabic: false });
    expect(enHtml).toContain("Operations");
    expect(enHtml).toContain("Intake: set up a new event");
    expect(enHtml).not.toContain("Sila Operations");
    expect(enHtml).not.toContain("Sila Intake");

    const arHtml = renderSila({ isArabic: true });
    expect(arHtml).toContain("عمليات");
    expect(arHtml).not.toContain("عمليات صلة");
  });

  it("works for an organization without events and in Arabic", () => {
    const html = renderSila({ isArabic: true });
    expect(html).toContain('data-organizer-workspace="LOGISTICS_MANAGER"');
    expect(html).toContain('data-arabic="true"');
    expect(html).toContain("كيف تُدخل فعالية جديدة");
    expect(html).toContain("اعتماد الخطة وتفعيل التشغيل");
    expect(html).not.toContain("Earlier activity records");
  });

  it("keeps earlier activity intake records as a read-only list below the workspace", () => {
    const data = {
      ...emptyData,
      activityIntakes: [{ id: "ai1", activityName: "Synthetic gala", activityPlace: "Synthetic hall", status: "SUBMITTED", visitorCount: 10, vipVisitorCount: 2 }]
    } as unknown as MidyafData;
    const html = renderSila({ data });
    expect(html).toContain("Earlier activity records (1)");
    expect(html).toContain("Synthetic gala");
    expect(html.indexOf("data-organizer-workspace")).toBeLessThan(html.indexOf("Synthetic gala"));
  });

  it("leaves the role explanation to the canonical workspace (no duplicate note here)", () => {
    orgState.value = { data: { organizations: [] } };
    const html = renderSila({ role: "SUPER_ADMIN" });
    expect(html).not.toContain("data-intake-no-access");
    expect(html.match(/data-organizer-workspace=/g)).toHaveLength(1);
  });
});

/**
 * SILA-DASHBOARD-003: a prominent, localized «New event / activity» shortcut
 * in the Sila hero, available from every tab. It only switches to Intake and
 * asks the canonical OrganizerWorkspace for its entry; no form lives here.
 */
describe("Sila new event / activity shortcut", () => {
  it("is offered in English and Arabic from every tab and controls the Intake section", () => {
    for (const initialTab of ["intake", "fleet", "contracts", "reports", "ai"] as const) {
      const english = shortcut(renderSila({ initialTab }));
      expect(english, initialTab).toContain(NEW_EVENT_LABEL_EN);
      expect(english).toContain('aria-controls="section-intake"');
      expect(english).not.toContain('disabled=""');
    }
    expect(shortcut(renderSila({ isArabic: true }))).toContain(NEW_EVENT_LABEL_AR);
    expect(shortcut(renderSila({ isDemoMode: true }))).toContain(NEW_EVENT_LABEL_EN);
  });

  it("does not request the entry by itself: the workspace starts with no pending request", () => {
    expect(renderSila()).toContain('data-new-event-request="0"');
  });

  it("opens Intake and issues a request on every press; tab navigation withdraws an untaken one", () => {
    expect(silaNewEventShortcut()).toEqual({ tab: "intake", issueRequest: true });
    expect(silaTabChange("fleet")).toEqual({ tab: "fleet", withdrawRequest: true });
    // Returning to Intake by the tab bar never reopens the form on its own.
    expect(silaTabChange("intake")).toEqual({ tab: "intake", withdrawRequest: true });
  });

  it("hands the canonical workspace the one-shot request together with its acknowledgement", () => {
    // Rendered with the tab the shortcut produces, from another tab.
    const next = silaNewEventShortcut();
    const html = renderToStaticMarkup(
      <SilaOperationsDashboard data={emptyData} session={session("ORGANIZER")} isDemoMode={false} isArabic={false} initialTab={next.tab} />
    );
    expect(selectedTab(html)).toBe("Intake");
    expect(html).toContain('data-organizer-workspace="ORGANIZER"');
    // The workspace acknowledges what it takes, so Sila keeps nothing to replay.
    expect(html).toContain('data-new-event-ack="function"');
  });
});

describe("Sila Fleet & Radar", () => {
  it("puts the live event radar in the Fleet tab, with an honest empty state", () => {
    const html = renderSila({ initialTab: "fleet" });
    expect(selectedTab(html)).toBe("Fleet &amp; Radar");
    expect(html).toContain("data-operational-radar");
    expect(html).toContain("No approved event for the radar yet");
    expect(html).not.toContain("data-organizer-workspace");
  });

  it("leaves the scripted demo fleet view without the live radar", () => {
    const html = renderSila({ initialTab: "fleet", isDemoMode: true });
    expect(html).not.toContain("data-operational-radar");
    expect(html).toContain("Live Fleet Telemetry");
  });
});

/**
 * Migrated from the retired ActivityIntakePage wrapper test: the company
 * portal stays the same organizer workspace for every role and in demo mode,
 * and no entry module uses browser-local plan state or legacy intake calls.
 */
describe("single organizer entry path", () => {
  const props = (over: Partial<PortalProps>) => ({ data: {}, isDemoMode: false, ...over }) as unknown as PortalProps;

  for (const role of ["SUPER_ADMIN", "ORGANIZER", "COMPANY_ORGANIZER", "LOGISTICS_MANAGER"] as const) {
    for (const isDemoMode of [false, true]) {
      it(`renders the organizer workspace in the company portal for ${role}${isDemoMode ? " in demo mode" : ""}`, () => {
        const html = renderToStaticMarkup(<CompanyDashboard {...props({ session: session(role), isDemoMode })} />);
        expect(html).toContain(`data-organizer-workspace="${role}"`);
        expect(html).not.toContain("<form");
      });
    }
  }

  it("keeps no browser-local plan approval or legacy intake calls in the entry modules", () => {
    for (const file of ["client/src/pages/ops/CompanyDashboard.tsx", "client/src/components/SilaOperationsDashboard.tsx"]) {
      const text = fs.readFileSync(path.join(process.cwd(), file), "utf8");
      expect(text, file).not.toMatch(
        /localPlanApproved|saveActivityIntake|analyzeActivityIntake|localStorage|\/activity-intakes|ActivityIntakePage/
      );
    }
    const company = fs.readFileSync(path.join(process.cwd(), "client/src/pages/ops/CompanyDashboard.tsx"), "utf8");
    expect(company).not.toMatch(/isDemoMode\s*\?/);
  });
});

describe("Sila supplier quotations (D-011)", () => {
  it("is offered to the logistics roles the server allows", () => {
    expect(canReviewSupplierQuotes("SUPER_ADMIN")).toBe(true);
    expect(canReviewSupplierQuotes("LOGISTICS_MANAGER")).toBe(true);
    expect(canReviewSupplierQuotes("ORGANIZER")).toBe(true);
    expect(canReviewSupplierQuotes("COMPANY_ORGANIZER")).toBe(false);
    expect(canReviewSupplierQuotes("SUPPLIER")).toBe(false);
  });

  it("opens a quoting activity first", () => {
    expect(defaultQuoteIntakeId([{ id: "a", status: "DRAFT" }, { id: "b", status: "QUOTING" }])).toBe("b");
    expect(defaultQuoteIntakeId([{ id: "a", status: "DRAFT" }])).toBe("a");
    expect(defaultQuoteIntakeId([])).toBe("");
  });
});
