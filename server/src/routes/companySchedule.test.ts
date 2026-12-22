import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from "vitest";
import type { MemoryPrisma } from "../testing/memoryPrisma.js";
import type { Harness } from "../testing/httpHarness.js";
import {
  formatCompanyTaskLocations,
  parseCompanyTaskTitle
} from "../../../shared/companySchedule.js";

const memory = vi.hoisted(() => ({
  current: undefined as unknown as MemoryPrisma
}));
const push = vi.hoisted(() => vi.fn());
vi.mock("../db.js", async () => {
  const { createMemoryPrisma } = await import("../testing/memoryPrisma.js");
  memory.current = createMemoryPrisma();
  return { prisma: memory.current.prisma };
});
vi.mock("../services/webPush.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/webPush.js")>()),
  notifyUsersByWebPush: push
}));

const { startHarness } = await import("../testing/httpHarness.js");
const { buildWorkspaceTestWorld } = await import("../testing/memoryPrisma.js");
const router = (await import("./workspace.js")).default;
const legacyTasks = (await import("./tasks.js")).default;
const { actors: a, seed } = buildWorkspaceTestWorld();
let http: Harness;
beforeAll(async () => {
  http = await startHarness([
    ["/api/workspace", router],
    ["/api/tasks", legacyTasks]
  ]);
});
afterAll(async () => {
  await http.close();
});
beforeEach(() => {
  memory.current.seed(structuredClone(seed));
  for (const user of memory.current.rows("user"))
    user.onboardingPending = false;
  http.emitted.length = 0;
  push.mockClear();
});
const base = "/api/workspace";
const schedule = (event = "evt_locked") =>
  base + "/events/" + event + "/schedule-tasks";
const updates = (event = "evt_locked") =>
  base + "/events/" + event + "/company-updates";
const operations = base + "/operations/company-feed";
const taskInput = {
  title: "Guest movement",
  pickupLocation: "Hotel lobby",
  dropoffLocation: "Event hall",
  scheduledAt: "2026-12-22T09:30:00+03:00",
  deadlineAt: "2026-12-22T10:00:00+03:00",
  notes: "Bring signage"
};
const updateInput = {
  subject: "Arrival change",
  body: "Please stage at the hall.",
  kind: "ALERT"
};

describe("company schedule / operations sync", () => {
  it("round-trips title, origin, destination, and separator/backslash characters", () => {
    for (const [title, origin] of [
      ["Arrival", "Lobby"],
      ["Same", "Same"],
      ["Arrival · VIP", "Lobby · B"],
      ["Move ·", "Lobby"],
      ["Gate \\ A", "Gate \\ A"]
    ]) {
      const formatted = formatCompanyTaskLocations(title, origin, "Hall");
      expect(parseCompanyTaskTitle(formatted.pickupLocation)).toEqual({
        title,
        pickupLocation: origin
      });
      expect(formatted.dropoffLocation).toBe("Hall");
    }
  });

  it("creates a schedule and real update during planning before plan approval, notifies fallback managers, then supports manager progress and company reply", async () => {
    const created = await http.post(schedule(), a.owner, taskInput);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const taskId = created.body.task.id;
    expect(created.body.task).toMatchObject({
      title: taskInput.title,
      pickupLocation: taskInput.pickupLocation,
      dropoffLocation: taskInput.dropoffLocation,
      notes: taskInput.notes,
      status: "PENDING",
      type: "VENUE_TRANSFER",
      source: "CLIENT_TASK",
      scheduledAt: "2026-12-22T06:30:00.000Z"
    });
    expect(memory.current.rows("task")[0]).toMatchObject({
      eventId: "evt_locked",
      createdById: a.owner.id,
      source: "CLIENT_TASK",
      ownerName: "Company Schedule · Bring signage"
    });
    expect(memory.current.rows("notification").map((n) => n.userId)).toEqual(
      expect.arrayContaining([a.lm.id, a.lmOutsider.id])
    );
    expect(
      http.emitted.some(
        (event) =>
          event.room === "user:" + a.lm.id &&
          event.event === "task:status_change"
      )
    ).toBe(true);
    expect(http.emitted.some((event) => event.event === "message:new")).toBe(
      true
    );

    const message = await http.post(updates(), a.owner, updateInput);
    expect(message.status, JSON.stringify(message.body)).toBe(201);
    const conversationId = message.body.thread.conversationId;
    expect(message.body.thread).toMatchObject({
      eventId: "evt_locked",
      kind: "ALERT",
      messageClass: "ALERT",
      unreadCount: 0
    });
    expect(
      memory.current.rows("conversationParticipant").map((p) => p.userId)
    ).toEqual(
      expect.arrayContaining([
        a.owner.id,
        a.admin2.id,
        a.pm.id,
        a.lm.id,
        a.lmOutsider.id
      ])
    );
    expect(push).toHaveBeenCalled();

    const feed = await http.get(operations, a.lm);
    expect(feed.status, JSON.stringify(feed.body)).toBe(200);
    expect(feed.body.tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: taskId, canEdit: true })
      ])
    );
    expect(feed.body.threads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          conversationId,
          unreadCount: 1,
          canReply: true
        })
      ])
    );
    expect(
      feed.body.updates.map((update: { action: string }) => update.action)
    ).toEqual(
      expect.arrayContaining([
        "workspace.schedule.task_added",
        "workspace.company.update"
      ])
    );
    expect((await http.post(schedule(), a.lm, taskInput)).status).toBe(403);
    expect((await http.post(updates(), a.lm, updateInput)).status).toBe(403);
    const progress = await http.patch(schedule() + "/" + taskId, a.lm, {
      status: "ASSIGNED"
    });
    expect(progress.status, JSON.stringify(progress.body)).toBe(200);
    expect(progress.body.task.status).toBe("ASSIGNED");
    const reply = await http.post(
      operations + "/" + conversationId + "/reply",
      a.lm,
      { body: "Confirmed by Operations" }
    );
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    expect(reply.body.thread.unreadCount).toBe(0);
    const replierFeed = await http.get(operations, a.lm);
    expect(replierFeed.status).toBe(200);
    expect(replierFeed.body.threads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ conversationId, unreadCount: 0 })
      ])
    );
    const otherManagerFeed = await http.get(operations, a.lmOutsider);
    expect(otherManagerFeed.status).toBe(200);
    expect(otherManagerFeed.body.threads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ conversationId, unreadCount: 2 })
      ])
    );
    const company = await http.get(schedule(), a.owner);
    expect(company.status).toBe(200);
    expect(company.body.tasks[0].status).toBe("ASSIGNED");
    expect(
      company.body.messages[0].messages.map((m: { body: string }) => m.body)
    ).toEqual([updateInput.body, "Confirmed by Operations"]);
    expect(company.body.messages[0].unreadCount).toBe(1);
    expect(
      memory.current
        .rows("notification")
        .some(
          (row) =>
            row.userId === a.owner.id &&
            row.title === "Company conversation reply"
        )
    ).toBe(true);
    expect(
      company.body.updates.map((update: { action: string }) => update.action)
    ).toEqual(
      expect.arrayContaining([
        "workspace.schedule.task_updated",
        "workspace.company.reply"
      ])
    );
  });

  it("uses the assigned event manager instead of fallback managers and enforces company boundaries", async () => {
    const added = await http.post(schedule("evt_a"), a.owner, taskInput);
    expect(added.status).toBe(201);
    const message = await http.post(updates("evt_a"), a.owner, {
      ...updateInput,
      kind: "UPDATE"
    });
    expect(message.status).toBe(201);
    expect(
      memory.current.rows("conversationParticipant").map((row) => row.userId)
    ).not.toContain(a.lmOutsider.id);
    const foreign = await http.get(operations, a.lmOutsider);
    expect(foreign.status).toBe(200);
    expect(foreign.body.tasks).toEqual([]);
    expect(foreign.body.threads).toEqual([]);
    for (const actor of [a.vendor, a.guest, a.ownerB, a.orgMember]) {
      expect([403, 404]).toContain(
        (await http.get(schedule("evt_a"), actor)).status
      );
      expect([403, 404]).toContain(
        (await http.post(schedule("evt_a"), actor, taskInput)).status
      );
      expect([403, 404]).toContain(
        (await http.post(updates("evt_a"), actor, updateInput)).status
      );
      expect([403, 404]).toContain(
        (
          await http.patch(
            schedule("evt_a") + "/" + added.body.task.id,
            actor,
            { status: "COMPLETED" }
          )
        ).status
      );
      expect([403, 404]).toContain(
        (
          await http.post(
            operations + "/" + message.body.thread.conversationId + "/reply",
            actor,
            { body: "Not allowed" }
          )
        ).status
      );
    }
    expect([403, 404]).toContain(
      (
        await http.patch(
          schedule("evt_b") + "/" + added.body.task.id,
          a.ownerB,
          { status: "COMPLETED" }
        )
      ).status
    );
    expect((await http.get(operations, a.vendor)).status).toBe(403);
    expect((await http.get(operations, a.guest)).status).toBe(403);
  });

  it("rechecks fallback permission after assignment and atomically rolls back failed notifications", async () => {
    memory.current.failNext(
      "notification",
      "createMany",
      new Error("notification failure")
    );
    expect((await http.post(schedule(), a.owner, taskInput)).status).toBe(500);
    expect(memory.current.rows("task")).toHaveLength(0);
    expect(
      memory.current
        .rows("auditLog")
        .filter((row) => row.action === "workspace.schedule.task_added")
    ).toHaveLength(0);
    const created = await http.post(schedule(), a.owner, taskInput);
    expect(created.status).toBe(201);
    await memory.current.prisma.eventMembership.create({
      data: {
        eventId: "evt_locked",
        userId: a.lmOutsider.id,
        role: "LOGISTICS_MANAGER",
        status: "ACTIVE",
        permissions: ["VIEW", "EDIT"]
      }
    });
    expect(
      (
        await http.patch(schedule() + "/" + created.body.task.id, a.lm, {
          status: "ASSIGNED"
        })
      ).status
    ).toBe(404);
    expect(
      (
        await http.patch(
          schedule() + "/" + created.body.task.id,
          a.lmOutsider,
          { status: "ASSIGNED" }
        )
      ).status
    ).toBe(200);
  });

  it("keeps requests strict, denies completed-event writes, and sorts schedule tasks", async () => {
    expect(
      (
        await http.post(schedule(), a.owner, {
          ...taskInput,
          source: "CLIENT_TASK"
        })
      ).status
    ).toBe(400);
    const late = await http.post(schedule(), a.owner, {
      ...taskInput,
      scheduledAt: "2026-12-22T09:40:00+03:00"
    });
    const early = await http.post(schedule(), a.owner, taskInput);
    expect(late.status).toBe(201);
    expect(early.status).toBe(201);
    expect(
      (await http.get(schedule(), a.owner)).body.tasks.map(
        (task: { id: string }) => task.id
      )
    ).toEqual([early.body.task.id, late.body.task.id]);
    const changed = await http.patch(
      schedule() + "/" + early.body.task.id,
      a.owner,
      { notes: null, scheduledAt: "2026-12-22T09:45:00+03:00" }
    );
    expect(changed.body.task.notes).toBeNull();
    memory.current
      .rows("event")
      .find((row) => row.id === "evt_locked")!.operationalStatus = "COMPLETED";
    expect((await http.post(schedule(), a.owner, taskInput)).status).toBe(409);
    expect((await http.post(updates(), a.owner, updateInput)).status).toBe(409);
  });

  it("keeps VIEW-only event writers read-only for tasks, supports updates, and never lets client viewers write", async () => {
    const pm = memory.current
      .rows("eventMembership")
      .find(
        (member) => member.eventId === "evt_a" && member.userId === a.pm.id
      )!;
    pm.permissions = ["VIEW"];
    expect((await http.post(schedule("evt_a"), a.pm, taskInput)).status).toBe(
      403
    );
    const sent = await http.post(updates("evt_a"), a.pm, updateInput);
    expect(sent.status).toBe(201);
    const companyView = await http.get(schedule("evt_a"), a.pm);
    expect(companyView.body).toMatchObject({
      canEdit: false,
      canSendUpdate: true
    });
    await http.post(schedule("evt_a"), a.owner, taskInput);
    const viewer = await http.get(schedule("evt_a"), a.client);
    expect(viewer.status).toBe(200);
    expect(viewer.body).toMatchObject({
      canEdit: false,
      canSendUpdate: false,
      messages: []
    });
    expect(viewer.body.tasks).toHaveLength(1);
    expect(
      (await http.post(schedule("evt_a"), a.client, taskInput)).status
    ).toBe(403);
    expect(
      (await http.post(updates("evt_a"), a.client, updateInput)).status
    ).toBe(403);
  });

  it("redacts masked guest terms and lets a newly assigned manager join a company conversation", async () => {
    const guest = memory.current
      .rows("eventGuest")
      .find((row) => row.id === "eg_g03")!;
    const name = String(guest.fullName);
    const task = await http.post(schedule("evt_a"), a.owner, {
      ...taskInput,
      title: "Transfer " + name
    });
    expect(task.status).toBe(201);
    expect(task.body.task.title).not.toContain(name);
    const update = await http.post(updates("evt_a"), a.owner, {
      subject: "Arrival for " + name,
      body: "Notify " + name,
      kind: "MESSAGE"
    });
    expect(update.status).toBe(201);
    const id = update.body.thread.conversationId;
    expect(JSON.stringify(update.body)).not.toContain(name);
    expect(
      JSON.stringify((await http.get(schedule("evt_a"), a.pm)).body)
    ).toContain(name);
    const old = memory.current
      .rows("eventMembership")
      .find((row) => row.eventId === "evt_a" && row.userId === a.lm.id)!;
    old.status = "REVOKED";
    await memory.current.prisma.eventMembership.create({
      data: {
        eventId: "evt_a",
        userId: a.lmOutsider.id,
        role: "LOGISTICS_MANAGER",
        status: "ACTIVE",
        permissions: ["VIEW", "EDIT"]
      }
    });
    const feed = await http.get(operations, a.lmOutsider);
    expect(feed.status).toBe(200);
    expect(JSON.stringify(feed.body)).not.toContain(name);
    expect(
      feed.body.threads.map(
        (thread: { conversationId: string }) => thread.conversationId
      )
    ).toContain(id);
    const reply = await http.post(
      operations + "/" + id + "/reply",
      a.lmOutsider,
      { body: "Assigned manager confirmed" }
    );
    expect(reply.status).toBe(201);
    expect(reply.body.thread.unreadCount).toBe(0);
    expect(
      memory.current
        .rows("conversationParticipant")
        .some((p) => p.conversationId === id && p.userId === a.lmOutsider.id)
    ).toBe(true);
    expect(
      memory.current
        .rows("notification")
        .filter((row) => row.title === "Company conversation reply")
        .map((row) => row.userId)
    ).not.toContain(a.lm.id);
    expect((await http.get(schedule("evt_a"), a.lm)).status).toBe(404);
  });

  it("S1 prevents an organizer changing another organizer's legacy task status", async () => {
    const legacy = memory.current
      .rows("event")
      .find((event) => event.id === "evt_legacy")!;
    memory.current
      .rows("event")
      .push({ ...legacy, id: "evt_legacy_b", organizerId: a.ownerB.id });
    const task = await memory.current.prisma.task.create({
      data: {
        eventId: "evt_legacy_b",
        type: "VENUE_TRANSFER",
        pickupLocation: "Lobby",
        dropoffLocation: "Hall",
        scheduledAt: new Date("2026-12-22T08:00:00Z"),
        status: "PENDING"
      }
    });
    const denied = await http.put(
      "/api/tasks/" + task.id + "/status",
      a.owner,
      { status: "EN_ROUTE" }
    );
    expect([403, 404]).toContain(denied.status);
    expect(
      memory.current.rows("task").find((row) => row.id === task.id)?.status
    ).toBe("PENDING");
    const allowed = await http.put(
      "/api/tasks/" + task.id + "/status",
      a.ownerB,
      { status: "EN_ROUTE" }
    );
    expect(allowed.status).toBe(200);
  });

  it("B1 refuses PATCH on non-schedule dispatch CLIENT_TASK rows and marks them canEdit:false", async () => {
    const dispatchTask = await memory.current.prisma.task.create({
      data: {
        eventId: "evt_a",
        type: "VIP_ESCORT",
        pickupLocation: "Airport",
        dropoffLocation: "Hotel",
        scheduledAt: new Date("2026-12-22T09:00:00Z"),
        status: "EN_ROUTE",
        source: "CLIENT_TASK",
        ownerName: "Guest Dispatch"
      }
    });
    const list = await http.get(schedule("evt_a"), a.pm);
    expect(list.status).toBe(200);
    expect(list.body.tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: dispatchTask.id, canEdit: false })
      ])
    );
    const patch = await http.patch(
      schedule("evt_a") + "/" + dispatchTask.id,
      a.pm,
      { status: "CANCELLED" }
    );
    expect(patch.status).toBe(404);
    expect(
      memory.current.rows("task").find((row) => row.id === dispatchTask.id)
        ?.status
    ).toBe("EN_ROUTE");
  });

  it("B2 keeps SUPER_ADMIN support access strictly read-only for tasks, updates, and replies", async () => {
    const created = await http.post(schedule("evt_a"), a.owner, taskInput);
    expect(created.status).toBe(201);
    const sent = await http.post(updates("evt_a"), a.owner, updateInput);
    expect(sent.status).toBe(201);
    const view = await http.get(schedule("evt_a"), a.sa);
    expect(view.status).toBe(200);
    expect(view.body).toMatchObject({
      canEdit: false,
      canCreateTask: false,
      canSendUpdate: false
    });
    expect(view.body.tasks[0].canEdit).toBe(false);
    expect(view.body.messages[0].canReply).toBe(false);
    expect((await http.post(schedule("evt_a"), a.sa, taskInput)).status).toBe(
      403
    );
    expect(
      (
        await http.patch(
          schedule("evt_a") + "/" + created.body.task.id,
          a.sa,
          { status: "ASSIGNED" }
        )
      ).status
    ).toBe(403);
    expect((await http.post(updates("evt_a"), a.sa, updateInput)).status).toBe(
      403
    );
    expect(
      (
        await http.post(
          operations + "/" + sent.body.thread.conversationId + "/reply",
          a.sa,
          { body: "Support should not reply" }
        )
      ).status
    ).toBe(403);
  });

  it("D1 excludes an org-revoked logistics manager from unassigned fallback access", async () => {
    const created = await http.post(schedule(), a.owner, taskInput);
    expect(created.status).toBe(201);
    const evt = memory.current
      .rows("event")
      .find((row) => row.id === "evt_locked")!;
    await memory.current.prisma.organizationMembership.create({
      data: {
        organizationId: String(evt.organizationId),
        userId: a.lmOutsider.id,
        role: "MEMBER",
        status: "REVOKED"
      }
    });
    expect((await http.get(schedule(), a.lmOutsider)).status).toBe(404);
    expect(
      (
        await http.patch(
          schedule() + "/" + created.body.task.id,
          a.lmOutsider,
          { status: "ASSIGNED" }
        )
      ).status
    ).toBe(404);
    const feed = await http.get(operations, a.lmOutsider);
    expect(feed.status).toBe(200);
    expect(
      feed.body.tasks.some(
        (task: { id: string }) => task.id === created.body.task.id
      )
    ).toBe(false);
  });
});
