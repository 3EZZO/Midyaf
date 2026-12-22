import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { WorkspaceEventDto } from "@shared/overhaul";
import type { Session } from "@shared/domain";
import type {
  CompanyScheduleDto,
  CompanyScheduleTaskDto,
  OperationsCompanyFeedDto
} from "@shared/companySchedule";

const mock = vi.hoisted(() => ({
  paths: [] as Array<string | null>,
  data: undefined as unknown,
  request: vi.fn()
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } })
}));
vi.mock("../lib/workspaceApi", () => ({
  useWorkspaceResource: (_token: string, path: string | null) => {
    mock.paths.push(path);
    return { data: mock.data };
  },
  workspaceRequest: mock.request
}));

import {
  CompanyScheduleManager,
  chooseScheduleEvent,
  groupCompanyTasks,
  isoToRiyadhInput,
  nextCompanyStatus,
  replyPath,
  riyadhInputToIso,
  schedulePath
} from "./CompanyScheduleManager";
import { OperationsCompanyFeed } from "./OperationsCompanyFeed";

const event = (
  id: string,
  operationalStatus: WorkspaceEventDto["operationalStatus"]
) =>
  ({
    id,
    name: "Event " + id,
    operationalStatus,
    planApproved: false
  }) as WorkspaceEventDto;
const events = [
  event("planning", "PLANNING"),
  event("active", "ACTIVE"),
  event("closed", "COMPLETED")
];
const task = (
  id: string,
  status: CompanyScheduleTaskDto["status"],
  scheduledAt: string
): CompanyScheduleTaskDto => ({
  id,
  eventId: "active",
  title: "Task " + id,
  type: "VENUE_TRANSFER",
  pickupLocation: "Hotel",
  dropoffLocation: "Hall",
  scheduledAt,
  deadlineAt: null,
  notes: "VIP route",
  status,
  createdById: "owner",
  source: "CLIENT_TASK",
  canEdit: true
});
const tasks = [
  task("closed", "COMPLETED", "2026-12-21T09:00:00Z"),
  task("active", "EN_ROUTE", "2026-12-22T09:00:00Z"),
  task("next", "PENDING", "2099-01-01T09:00:00Z")
];
const thread = {
  conversationId: "thread_a",
  eventId: "active",
  subject: "Arrival update",
  kind: "ALERT",
  messageClass: "ALERT",
  lastMessageAt: "2026-12-22T08:00:00Z",
  unreadCount: 1,
  canReply: true,
  messages: [
    {
      id: "m1",
      senderId: "lm",
      senderName: "Logistics Manager",
      body: "Confirmed",
      createdAt: "2026-12-22T08:00:00Z"
    }
  ]
} as const;
const data: CompanyScheduleDto = {
  tasks,
  messages: [{ ...thread, messages: [...thread.messages] }],
  updates: [
    {
      id: "a",
      eventId: "active",
      action: "workspace.schedule.task_added",
      actor: "Company",
      at: "2026-12-22T07:00:00Z"
    }
  ],
  canEdit: true,
  canCreateTask: true,
  canSendUpdate: true
};
const session = {
  accessToken: "synthetic",
  user: { id: "lm", role: "LOGISTICS_MANAGER" }
} as Session;

afterEach(() => {
  mock.paths.length = 0;
  mock.data = undefined;
  mock.request.mockClear();
});

describe("company task schedule and messages", () => {
  it("defaults to an active/planning event and round-trips Riyadh wall-clock date/time", () => {
    expect(chooseScheduleEvent(events)?.id).toBe("active");
    expect(chooseScheduleEvent(events, "planning")?.id).toBe("planning");
    expect(chooseScheduleEvent([events[0]])?.id).toBe("planning");
    expect(riyadhInputToIso("2026-12-22T09:30")).toBe(
      "2026-12-22T06:30:00.000Z"
    );
    expect(isoToRiyadhInput("2026-12-22T06:30:00.000Z")).toBe(
      "2026-12-22T09:30"
    );
    expect(schedulePath("event a")).toBe("/events/event%20a/schedule-tasks");
    expect(replyPath("thread_a")).toBe(
      "/operations/company-feed/thread_a/reply"
    );
  });
  it("groups and orders genuine tasks and handles existing lifecycle states", () => {
    const grouped = groupCompanyTasks(
      tasks,
      new Date("2026-12-22T09:00:00Z").getTime()
    );
    expect(grouped.past.map((t) => t.id)).toEqual(["closed"]);
    expect(grouped.active.map((t) => t.id)).toEqual(["active"]);
    expect(grouped.upcoming.map((t) => t.id)).toEqual(["next"]);
    expect(
      [
        "PENDING",
        "ASSIGNED",
        "ACCEPTED",
        "EN_ROUTE",
        "ARRIVED",
        "PICKED_UP",
        "DELAYED",
        "COMPLETED",
        "CANCELLED"
      ].map(nextCompanyStatus)
    ).toEqual([
      "ASSIGNED",
      "EN_ROUTE",
      "EN_ROUTE",
      "ARRIVED",
      "COMPLETED",
      "COMPLETED",
      "EN_ROUTE",
      undefined,
      undefined
    ]);
  });
  it("shows immediate schedule and update entry, persisted threads, and bilingual labels", () => {
    mock.data = data;
    const html = renderToStaticMarkup(
      <CompanyScheduleManager
        token="synthetic"
        events={events}
        isArabic={false}
      />
    );
    expect(mock.paths).toContain("/events/active/schedule-tasks");
    for (const text of [
      "Add event/activity task to schedule",
      "Pickup / origin",
      "Scheduled date and time",
      "Messages &amp; updates to Logistics Manager",
      "Task next",
      "VIP route",
      "Arrival update",
      "Confirmed",
      "Send reply",
      "Schedule task added"
    ])
      expect(html).toContain(text);
    const ar = renderToStaticMarkup(
      <CompanyScheduleManager
        token="synthetic"
        events={events}
        eventId="active"
        isArabic
      />
    );
    expect(ar).toContain('dir="rtl"');
    expect(ar).toContain("إضافة مهمة فعالية أو نشاط للجدول");
    expect(ar).toContain("الرسائل والمستجدات إلى مدير الخدمات اللوجستية");
    expect(mock.request).not.toHaveBeenCalled();
  });
  it("does not offer live mutation controls in rehearsal or to read-only schedules", () => {
    mock.data = {
      ...data,
      canEdit: false,
      canCreateTask: false,
      canSendUpdate: false
    };
    const read = renderToStaticMarkup(
      <CompanyScheduleManager
        token="synthetic"
        events={events}
        isArabic={false}
      />
    );
    expect(read).not.toContain("Add event/activity task to schedule");
    expect(read).not.toContain("Cancel task");
    mock.paths.length = 0;
    const rehearsal = renderToStaticMarkup(
      <CompanyScheduleManager
        token="synthetic"
        events={events}
        isArabic={false}
        isDemoMode
      />
    );
    expect(rehearsal).toContain("Rehearsal mode");
    expect(rehearsal).not.toContain("<form");
    expect(mock.paths).toEqual([]);
    expect(mock.request).not.toHaveBeenCalled();
  });
  it("shows actual schedule, urgency, unread replies and update feed to Operations", () => {
    mock.data = {
      events: [
        { id: "active", name: "Active event", operationalStatus: "ACTIVE" }
      ],
      tasks,
      threads: data.messages,
      updates: data.updates
    } satisfies OperationsCompanyFeedDto;
    const taskHtml = renderToStaticMarkup(
      <OperationsCompanyFeed
        mode="tasks"
        session={session}
        isArabic={false}
        isDemoMode={false}
      />
    );
    expect(taskHtml).toContain(
      "Company-submitted event/activity task schedules"
    );
    expect(taskHtml).toContain("Next status: Arrived");
    expect(taskHtml).toContain("Mark delayed");
    const messagesHtml = renderToStaticMarkup(
      <OperationsCompanyFeed
        mode="messages"
        session={session}
        isArabic={false}
        isDemoMode={false}
      />
    );
    expect(messagesHtml).toContain("Arrival update");
    expect(messagesHtml).toContain("Confirmed");
    expect(messagesHtml).toContain("1 unread");
    expect(messagesHtml).toContain("Send reply");
    const demo = renderToStaticMarkup(
      <OperationsCompanyFeed
        mode="tasks"
        session={session}
        isArabic={false}
        isDemoMode
      />
    );
    expect(demo).not.toContain("Next status");
    expect(mock.paths.at(-1)).toBeNull();
  });
});
