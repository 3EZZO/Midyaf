import { Router } from "express";
import {
  DispatchFlow,
  EventMemberRole,
  EventPermission,
  MembershipStatus,
  MessageClass,
  OrganizationRole,
  Prisma,
  Role,
  TaskSource,
  TaskStatus
} from "@prisma/client";
import type { Server } from "socket.io";
import {
  COMPANY_SCHEDULE_OWNER,
  COMPANY_UPDATE_KINDS,
  companyReplySchema,
  companyScheduleTaskCreateSchema,
  companyScheduleTaskUpdateSchema,
  companyUpdateMessageSchema,
  formatCompanyTaskLocations,
  formatCompanyTaskOwner,
  isCompanyScheduleOwner,
  parseCompanyTaskNotes,
  parseCompanyTaskTitle,
  type CompanyActivityUpdateDto,
  type CompanyScheduleDto,
  type CompanyScheduleTaskDto,
  type CompanyUpdateKind,
  type CompanyUpdateThreadDto,
  type OperationsCompanyFeedDto
} from "../../../shared/companySchedule.js";
import { prisma } from "../db.js";
import { notifyUsersByWebPush } from "../services/webPush.js";
import type { AuthRequest, AuthenticatedUser } from "../types/auth.js";
import {
  canViewGuestDetails,
  GUEST_CODE_SELECT,
  loadGuestViewer,
  loadMessageRedactions,
  redactMessagePayload,
  type MessageRedactions
} from "../utils/guestPrivacy.js";
import { HttpError, asyncHandler } from "../utils/http.js";
import {
  WORKSPACE_TRANSACTION,
  WORKSPACE_EVENT_SELECT,
  eventNotFound,
  hasEventRole,
  hasPermission,
  loadEventAccess,
  lockRow,
  parseRouteId,
  requireEventOpen,
  requirePermission,
  writeWorkspaceAudit,
  type EventAccess,
  type OrgEventRow
} from "../utils/workspacePolicy.js";

const router = Router();
const INTERNAL_ROLES = [
  EventMemberRole.PROJECT_MANAGER,
  EventMemberRole.OPERATIONS_MANAGER,
  EventMemberRole.PRODUCTION_MANAGER,
  EventMemberRole.COORDINATOR,
  EventMemberRole.LOGISTICS_MANAGER
];
const OPERATIONS_ROLES = [
  EventMemberRole.LOGISTICS_MANAGER,
  EventMemberRole.OPERATIONS_MANAGER,
  EventMemberRole.PROJECT_MANAGER
];
const ORG_ADMINS = [OrganizationRole.OWNER, OrganizationRole.ADMIN];
const EXTERNAL_ACCOUNTS: Role[] = [
  Role.GUEST,
  Role.SUPPLIER,
  Role.DRIVER,
  Role.CLIENT
];
const UPDATE_ACTION = "workspace.company.update";
const SCHEDULE_WHERE = {
  source: TaskSource.CLIENT_TASK,
  ownerName: { startsWith: COMPANY_SCHEDULE_OWNER },
  guestId: null,
  conversationId: null
};

type ScheduleAccess = {
  event: OrgEventRow;
  actorId: string;
  actor: AuthenticatedUser;
  role: Role;
  canonical: EventAccess | null;
  fallback: boolean;
  canEdit: boolean;
  canSendUpdate: boolean;
  readOnly: boolean;
  operator: boolean;
};

function allowedAccount(req: AuthRequest, allowClientRead = false) {
  const role = req.user!.role;
  if (
    EXTERNAL_ACCOUNTS.includes(role) &&
    !(allowClientRead && role === Role.CLIENT)
  ) {
    throw new HttpError(403, "Company operations access required");
  }
}

async function eventLogisticsMembers(
  db: Prisma.TransactionClient,
  eventId: string
) {
  return db.eventMembership.findMany({
    where: {
      eventId,
      status: MembershipStatus.ACTIVE,
      role: EventMemberRole.LOGISTICS_MANAGER
    },
    select: {
      userId: true,
      permissions: true,
      user: { select: { role: true, onboardingPending: true } }
    }
  });
}

// The fallback is deliberately limited to this feature and only opens while
// no logistics manager is assigned. A revoked or differently scoped explicit
// event membership, or a revoked/non-active organization membership, never
// becomes a fallback grant.
async function fallbackLogistics(
  db: Prisma.TransactionClient,
  eventId: string,
  organizationId: string
) {
  const assigned = await eventLogisticsMembers(db, eventId);
  if (assigned.length) {
    return {
      assigned: true,
      ids: assigned
        .filter(
          (member) =>
            member.permissions.includes(EventPermission.VIEW) &&
            !member.user.onboardingPending &&
            !EXTERNAL_ACCOUNTS.includes(member.user.role)
        )
        .map((member) => member.userId)
    };
  }
  const [users, explicit, orgInactive] = await Promise.all([
    db.user.findMany({
      where: { role: Role.LOGISTICS_MANAGER, onboardingPending: false },
      select: { id: true }
    }),
    db.eventMembership.findMany({
      where: { eventId },
      select: { userId: true }
    }),
    db.organizationMembership.findMany({
      where: { organizationId, status: { not: MembershipStatus.ACTIVE } },
      select: { userId: true }
    })
  ]);
  const excluded = new Set([
    ...explicit.map((member) => member.userId),
    ...orgInactive.map((member) => member.userId)
  ]);
  return {
    assigned: false,
    ids: users.filter((user) => !excluded.has(user.id)).map((user) => user.id)
  };
}

async function hasCompanyActivity(
  db: Prisma.TransactionClient,
  eventId: string
) {
  return Boolean(
    (await db.task.findFirst({
      where: { eventId, ...SCHEDULE_WHERE },
      select: { id: true }
    })) ||
    (await db.auditLog.findFirst({
      where: { eventId, action: UPDATE_ACTION },
      select: { id: true }
    }))
  );
}

async function scheduleAccess(
  req: AuthRequest,
  eventId: string,
  db: Prisma.TransactionClient = prisma
): Promise<ScheduleAccess> {
  allowedAccount(req, true);
  const actor = req.user!;
  let access: EventAccess | null = null;
  try {
    access = await loadEventAccess(req, eventId, db);
  } catch (error) {
    if (
      !(
        error instanceof HttpError &&
        error.status === 404 &&
        actor.role === Role.LOGISTICS_MANAGER
      )
    )
      throw error;
  }
  if (access) {
    requirePermission(access, EventPermission.VIEW);
    const authorizedWriter =
      !EXTERNAL_ACCOUNTS.includes(actor.role) &&
      !access.support &&
      (access.isOrgAdmin || hasEventRole(access, INTERNAL_ROLES));
    const readOnly =
      !authorizedWriter &&
      (access.support ||
        hasEventRole(access, [
          EventMemberRole.CLIENT_VIEWER,
          EventMemberRole.EXECUTIVE_VIEWER
        ]));
    if (!authorizedWriter && !readOnly)
      throw new HttpError(403, "Company operations access required");
    return {
      event: access.event,
      actorId: actor.id,
      actor,
      role: actor.role,
      canonical: access,
      fallback: false,
      canEdit:
        authorizedWriter &&
        hasPermission(access, EventPermission.EDIT) &&
        access.event.operationalStatus !== "COMPLETED",
      canSendUpdate:
        authorizedWriter && access.event.operationalStatus !== "COMPLETED",
      readOnly,
      operator:
        !readOnly &&
        !access.support &&
        (actor.role === Role.SUPER_ADMIN ||
          hasEventRole(access, [EventMemberRole.LOGISTICS_MANAGER]))
    };
  }
  const event = await db.event.findUnique({
    where: { id: eventId },
    select: WORKSPACE_EVENT_SELECT
  });
  if (!event?.organizationId) throw eventNotFound();
  const fallback = await fallbackLogistics(db, eventId, event.organizationId);
  if (
    fallback.assigned ||
    !fallback.ids.includes(actor.id) ||
    !(await hasCompanyActivity(db, eventId))
  )
    throw eventNotFound();
  return {
    event: { ...event, organizationId: event.organizationId },
    actorId: actor.id,
    actor,
    role: actor.role,
    canonical: null,
    fallback: true,
    canEdit: event.operationalStatus !== "COMPLETED",
    canSendUpdate: false,
    readOnly: false,
    operator: true
  };
}

function requireOpen(access: ScheduleAccess) {
  if (access.canonical) requireEventOpen(access.canonical);
  else if (access.event.operationalStatus === "COMPLETED")
    throw new HttpError(409, "The event is completed");
}
function requireWriter(access: ScheduleAccess) {
  requireOpen(access);
  if (!access.canEdit)
    throw new HttpError(403, "Company schedule requires EDIT permission");
}

// Fallback operators have no guest grants; use the same fail-closed redaction
// policy as the regular workspace inbox without granting broader event access.
function privacyContext(access: ScheduleAccess): EventAccess {
  return (
    access.canonical ?? {
      actor: access.actor,
      event: access.event,
      organizationRole: null,
      membership: null,
      isOrgAdmin: false,
      support: false,
      guestId: null,
      permissions: new Set([EventPermission.VIEW])
    }
  );
}

const TASK_SELECT = {
  id: true,
  eventId: true,
  type: true,
  status: true,
  source: true,
  pickupLocation: true,
  dropoffLocation: true,
  scheduledAt: true,
  deadlineAt: true,
  ownerName: true,
  createdById: true,
  guestId: true,
  conversation: { select: { subject: true } },
  trip: {
    select: {
      passengers: { select: { eventGuest: { select: GUEST_CODE_SELECT } } }
    }
  }
} satisfies Prisma.TaskSelect;
type TaskRow = Prisma.TaskGetPayload<{ select: typeof TASK_SELECT }>;

function taskDto(
  row: TaskRow,
  access: ScheduleAccess,
  withheld = false,
  privacy?: MessageRedactions
): CompanyScheduleTaskDto {
  const isSchedule = isCompanyScheduleOwner(row.ownerName);
  const location = isSchedule
    ? parseCompanyTaskTitle(row.pickupLocation)
    : {
        title: row.conversation?.subject || row.pickupLocation,
        pickupLocation: row.pickupLocation
      };
  const fields = {
    name: withheld ? "Client task" : location.title,
    body: withheld ? "" : location.pickupLocation,
    subject: withheld ? "" : row.dropoffLocation,
    preview:
      withheld || !isSchedule ? null : parseCompanyTaskNotes(row.ownerName)
  };
  const safe = privacy ? redactMessagePayload(fields, privacy) : fields;
  return {
    id: row.id,
    eventId: row.eventId,
    type: row.type,
    status: row.status,
    source: "CLIENT_TASK",
    title: safe.name,
    pickupLocation: safe.body,
    dropoffLocation: safe.subject,
    scheduledAt: row.scheduledAt.toISOString(),
    deadlineAt: row.deadlineAt?.toISOString() ?? null,
    notes: safe.preview,
    createdById: row.createdById,
    canEdit: access.canEdit && !withheld && isSchedule
  };
}

async function taskViews(
  db: Prisma.TransactionClient,
  access: ScheduleAccess,
  rows: TaskRow[],
  privacy: MessageRedactions
) {
  const context = privacyContext(access);
  const [viewer, guests] = await Promise.all([
    loadGuestViewer(db, context),
    db.eventGuest.findMany({
      where: {
        eventId: access.event.id,
        guestId: {
          in: rows.flatMap((row) => (row.guestId ? [row.guestId] : []))
        }
      },
      select: { ...GUEST_CODE_SELECT, guestId: true }
    })
  ]);
  return rows.map((row) => {
    const guest = guests.find((item) => item.guestId === row.guestId);
    const masked =
      Boolean(guest?.privacyMasked && !canViewGuestDetails(guest, viewer)) ||
      Boolean(
        row.trip?.passengers.some(
          (p) =>
            p.eventGuest.privacyMasked &&
            !canViewGuestDetails(p.eventGuest, viewer)
        )
      );
    return taskDto(row, access, masked, privacy);
  });
}

function taskWhere(access: ScheduleAccess): Prisma.TaskWhereInput {
  return {
    eventId: access.event.id,
    source: TaskSource.CLIENT_TASK,
    ...(access.fallback || access.readOnly ? SCHEDULE_WHERE : {})
  };
}

async function companyRecipients(
  db: Prisma.TransactionClient,
  event: OrgEventRow,
  includeWriters = false
) {
  const [logistics, team, admins] = await Promise.all([
    fallbackLogistics(db, event.id, event.organizationId),
    db.eventMembership.findMany({
      where: {
        eventId: event.id,
        status: MembershipStatus.ACTIVE,
        role: { in: includeWriters ? INTERNAL_ROLES : OPERATIONS_ROLES },
        permissions: { has: EventPermission.VIEW },
        user: { onboardingPending: false, role: { notIn: EXTERNAL_ACCOUNTS } }
      },
      select: { userId: true }
    }),
    db.organizationMembership.findMany({
      where: {
        organizationId: event.organizationId,
        status: MembershipStatus.ACTIVE,
        role: { in: ORG_ADMINS },
        user: { onboardingPending: false, role: { notIn: EXTERNAL_ACCOUNTS } }
      },
      select: { userId: true }
    })
  ]);
  return [
    ...new Set([
      ...logistics.ids,
      ...team.map((p) => p.userId),
      ...admins.map((p) => p.userId)
    ])
  ];
}

async function notify(
  db: Prisma.TransactionClient,
  ids: string[],
  actorId: string,
  title: string,
  body: string,
  metadata: Prisma.InputJsonObject
) {
  const recipients = [...new Set(ids)].filter((id) => id !== actorId);
  if (recipients.length)
    await db.notification.createMany({
      data: recipients.map((userId) => ({ userId, title, body, metadata }))
    });
  return recipients;
}

function broadcastTask(
  req: AuthRequest,
  ids: string[],
  task: CompanyScheduleTaskDto,
  created = false
) {
  const io = req.app.get("io") as Server | undefined;
  // Org-bound events may contain guests/vendors in the general room; user rooms
  // carry these restricted updates to explicit recipients and fallback managers.
  for (const id of new Set([...ids, req.user!.id])) {
    io?.to("user:" + id).emit("task:status_change", {
      taskId: task.id,
      status: task.status,
      eventId: task.eventId
    });
    if (created)
      io?.to("user:" + id).emit("message:new", {
        eventId: task.eventId,
        taskId: task.id
      });
  }
  io?.to("event-ops:" + task.eventId).emit("task:status_change", {
    taskId: task.id,
    status: task.status,
    eventId: task.eventId
  });
}

function broadcastMessage(
  req: AuthRequest,
  ids: string[],
  eventId: string,
  conversationId: string
) {
  const io = req.app.get("io") as Server | undefined;
  for (const id of new Set([...ids, req.user!.id]))
    io?.to("user:" + id).emit("message:new", { eventId, conversationId });
  notifyUsersByWebPush(
    ids,
    {
      title: "Midyaf — Company update",
      body: "Open Midyaf to view the company conversation.",
      titleAr: "مضياف — مستجد من الشركة",
      bodyAr: "افتح مضياف لعرض المحادثة مع الشركة.",
      tag: "midyaf-company-" + conversationId,
      url: "/"
    },
    { excludeUserId: req.user!.id }
  );
}

const THREAD_SELECT = {
  id: true,
  eventId: true,
  subject: true,
  lastMessageAt: true,
  messageClass: true,
  dispatchFlow: true,
  participants: { select: { userId: true, lastReadAt: true } },
  messages: {
    select: {
      id: true,
      senderId: true,
      body: true,
      createdAt: true,
      sender: { select: { name: true } }
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }]
  }
} satisfies Prisma.ConversationSelect;
type ThreadRow = Prisma.ConversationGetPayload<{
  select: typeof THREAD_SELECT;
}>;

function updateKind(metadata: Prisma.JsonValue | null): CompanyUpdateKind {
  if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
    const kind = metadata.kind;
    if (
      typeof kind === "string" &&
      (COMPANY_UPDATE_KINDS as readonly string[]).includes(kind)
    )
      return kind as CompanyUpdateKind;
  }
  return "UPDATE";
}

async function companyThreadKinds(
  db: Prisma.TransactionClient,
  eventId: string
) {
  const rows = await db.auditLog.findMany({
    where: { eventId, action: UPDATE_ACTION, entityType: "CONVERSATION" },
    select: { entityId: true, metadata: true }
  });
  return new Map(rows.map((row) => [row.entityId, updateKind(row.metadata)]));
}

function threadPermission(
  row: ThreadRow,
  access: ScheduleAccess,
  kinds: Map<string, CompanyUpdateKind>
) {
  const company =
    kinds.has(row.id) || row.dispatchFlow === DispatchFlow.ORGANIZER_TO_LM;
  const member = row.participants.some((p) => p.userId === access.actorId);
  if (access.fallback && !kinds.has(row.id)) return false;
  return (
    company &&
    (member || access.operator || Boolean(access.canonical?.support))
  );
}

function threadDto(
  row: ThreadRow,
  access: ScheduleAccess,
  kinds: Map<string, CompanyUpdateKind>,
  privacy: MessageRedactions
): CompanyUpdateThreadDto {
  const member = row.participants.find((p) => p.userId === access.actorId);
  const lastReadAt = member?.lastReadAt?.getTime() ?? 0;
  const safe = redactMessagePayload(
    {
      subject: row.subject,
      messages: row.messages.map((m) => ({
        id: m.id,
        sender: { id: m.senderId, name: m.sender.name },
        body: m.body,
        createdAt: m.createdAt.toISOString()
      }))
    },
    privacy
  );
  return {
    conversationId: row.id,
    eventId: access.event.id,
    subject: safe.subject,
    messageClass: row.messageClass,
    kind:
      kinds.get(row.id) ??
      (row.messageClass === MessageClass.ALERT ? "ALERT" : "MESSAGE"),
    lastMessageAt: row.lastMessageAt.toISOString(),
    unreadCount: row.messages.filter(
      (m) => m.senderId !== access.actorId && m.createdAt.getTime() > lastReadAt
    ).length,
    canReply:
      !access.readOnly &&
      access.event.operationalStatus !== "COMPLETED" &&
      (Boolean(member) || access.operator),
    messages: safe.messages.map((m) => ({
      id: m.id,
      senderId: m.sender.id,
      senderName: m.sender.name,
      body: m.body,
      createdAt: m.createdAt
    }))
  };
}

async function getThreads(
  db: Prisma.TransactionClient,
  access: ScheduleAccess,
  privacy: MessageRedactions
) {
  const kinds = await companyThreadKinds(db, access.event.id);
  const rows = await db.conversation.findMany({
    where: {
      eventId: access.event.id,
      OR: [
        { id: { in: [...kinds.keys()] } },
        { dispatchFlow: DispatchFlow.ORGANIZER_TO_LM }
      ]
    },
    select: THREAD_SELECT,
    orderBy: [{ lastMessageAt: "desc" }, { id: "asc" }]
  });
  return rows
    .filter((row) => threadPermission(row, access, kinds))
    .map((row) => threadDto(row, access, kinds, privacy));
}

async function getUpdates(
  db: Prisma.TransactionClient,
  access: ScheduleAccess
): Promise<CompanyActivityUpdateDto[]> {
  const prefixes = access.readOnly
    ? ["workspace.schedule."]
    : [
        "workspace.schedule.",
        "workspace.company.",
        ...(access.fallback ? [] : ["workspace.event.", "workspace.plan."])
      ];
  const rows = await db.auditLog.findMany({
    where: {
      eventId: access.event.id,
      OR: prefixes.map((prefix) => ({ action: { startsWith: prefix } }))
    },
    select: {
      id: true,
      action: true,
      createdAt: true,
      actor: { select: { name: true } }
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 100
  });
  return rows.map((row) => ({
    id: row.id,
    eventId: access.event.id,
    action: row.action,
    at: row.createdAt.toISOString(),
    actor: row.actor?.name ?? "System"
  }));
}

async function getSchedule(
  db: Prisma.TransactionClient,
  access: ScheduleAccess
): Promise<CompanyScheduleDto> {
  const privacy = await loadMessageRedactions(db, privacyContext(access));
  const [tasks, messages, updates] = await Promise.all([
    db.task.findMany({
      where: taskWhere(access),
      select: TASK_SELECT,
      orderBy: [{ scheduledAt: "asc" }, { id: "asc" }]
    }),
    getThreads(db, access, privacy),
    getUpdates(db, access)
  ]);
  return {
    tasks: await taskViews(db, access, tasks, privacy),
    messages,
    updates,
    canEdit: access.canEdit,
    canCreateTask: access.canEdit && !access.fallback,
    canSendUpdate: access.canSendUpdate
  };
}

router.get(
  "/events/:eventId/schedule-tasks",
  asyncHandler(async (req: AuthRequest, res) => {
    const eventId = parseRouteId(req.params.eventId, eventNotFound);
    res.json(await getSchedule(prisma, await scheduleAccess(req, eventId)));
  })
);

router.post(
  "/events/:eventId/schedule-tasks",
  asyncHandler(async (req: AuthRequest, res) => {
    const eventId = parseRouteId(req.params.eventId, eventNotFound);
    const body = companyScheduleTaskCreateSchema.parse(req.body);
    const result = await prisma.$transaction(async (tx) => {
      await lockRow(tx, "Event", eventId);
      const access = await scheduleAccess(req, eventId, tx);
      requireWriter(access);
      if (access.fallback)
        throw new HttpError(
          403,
          "Event assignment is required to create schedule tasks"
        );
      const created = await tx.task.create({
        data: {
          eventId,
          ...formatCompanyTaskLocations(
            body.title,
            body.pickupLocation,
            body.dropoffLocation
          ),
          type: body.type,
          scheduledAt: body.scheduledAt,
          deadlineAt: body.deadlineAt ?? null,
          ownerName: formatCompanyTaskOwner(body.notes),
          source: TaskSource.CLIENT_TASK,
          status: TaskStatus.PENDING,
          createdById: access.actorId
        },
        select: TASK_SELECT
      });
      const privacy = await loadMessageRedactions(tx, privacyContext(access));
      const task = taskDto(created, access, false, privacy);
      await writeWorkspaceAudit(tx, req, {
        action: "workspace.schedule.task_added",
        entityType: "TASK",
        entityId: task.id,
        eventId,
        after: task
      });
      const { ids } = await fallbackLogistics(
        tx,
        eventId,
        access.event.organizationId
      );
      const recipients = await notify(
        tx,
        ids,
        access.actorId,
        "Company schedule task added",
        "Open Midyaf to view the event schedule.",
        { eventId, taskId: task.id, kind: "COMPANY_SCHEDULE" }
      );
      return { task, recipients };
    }, WORKSPACE_TRANSACTION);
    broadcastTask(req, result.recipients, result.task, true);
    res.status(201).json({ task: result.task });
  })
);

router.patch(
  "/events/:eventId/schedule-tasks/:taskId",
  asyncHandler(async (req: AuthRequest, res) => {
    const eventId = parseRouteId(req.params.eventId, eventNotFound);
    const taskId = parseRouteId(
      req.params.taskId,
      () => new HttpError(404, "Task not found")
    );
    const body = companyScheduleTaskUpdateSchema.parse(req.body);
    const result = await prisma.$transaction(async (tx) => {
      await lockRow(tx, "Event", eventId);
      await lockRow(tx, "Task", taskId);
      const access = await scheduleAccess(req, eventId, tx);
      requireWriter(access);
      // Only company schedule rows may be mutated through this route; regular
      // guest/captain dispatch tasks remain governed by workspaceDispatch.ts.
      const row = await tx.task.findFirst({
        where: { eventId: access.event.id, id: taskId, ...SCHEDULE_WHERE },
        select: TASK_SELECT
      });
      if (!row) throw new HttpError(404, "Task not found");
      const privacy = await loadMessageRedactions(tx, privacyContext(access));
      const [before] = await taskViews(tx, access, [row], privacy);
      if (!before.canEdit)
        throw new HttpError(403, "This task requires its assigned operator");
      if (
        (row.status === TaskStatus.COMPLETED ||
          row.status === TaskStatus.CANCELLED) &&
        ((body.status && body.status !== row.status) || body.scheduledAt)
      )
        throw new HttpError(409, "Task is closed");
      const data: Prisma.TaskUpdateInput = {
        ...(body.status !== undefined
          ? {
              status: body.status,
              completedAt:
                body.status === TaskStatus.COMPLETED ? new Date() : null
            }
          : {}),
        ...(body.scheduledAt !== undefined
          ? { scheduledAt: body.scheduledAt }
          : {}),
        ...(body.notes !== undefined
          ? { ownerName: formatCompanyTaskOwner(body.notes) }
          : {})
      };
      if (body.notes !== undefined && !isCompanyScheduleOwner(row.ownerName)) {
        throw new HttpError(
          409,
          "Only company schedule entries support schedule notes"
        );
      }
      const updated = await tx.task.update({
        where: { id: row.id },
        data,
        select: TASK_SELECT
      });
      const [task] = await taskViews(tx, access, [updated], privacy);
      await writeWorkspaceAudit(tx, req, {
        action: "workspace.schedule.task_updated",
        entityType: "TASK",
        entityId: task.id,
        eventId,
        before,
        after: task
      });
      const ids = await companyRecipients(tx, access.event, true);
      const recipients = await notify(
        tx,
        ids,
        access.actorId,
        "Company schedule task updated",
        "Open Midyaf to view the event schedule.",
        { eventId, taskId: task.id, kind: "COMPANY_SCHEDULE" }
      );
      return { task, recipients };
    }, WORKSPACE_TRANSACTION);
    broadcastTask(req, result.recipients, result.task);
    res.json({ task: result.task });
  })
);

router.post(
  "/events/:eventId/company-updates",
  asyncHandler(async (req: AuthRequest, res) => {
    const eventId = parseRouteId(req.params.eventId, eventNotFound);
    const body = companyUpdateMessageSchema.parse(req.body);
    const result = await prisma.$transaction(async (tx) => {
      await lockRow(tx, "Event", eventId);
      const access = await scheduleAccess(req, eventId, tx);
      requireOpen(access);
      if (!access.canSendUpdate)
        throw new HttpError(403, "Company update access required");
      const ids = [
        ...new Set([
          access.actorId,
          ...(await companyRecipients(tx, access.event))
        ])
      ];
      const now = new Date();
      const thread = await tx.conversation.create({
        data: {
          eventId,
          subject: body.subject,
          createdById: access.actorId,
          lastMessageAt: now,
          messageClass:
            body.kind === "ALERT"
              ? MessageClass.ALERT
              : MessageClass.INDIVIDUAL,
          participants: {
            create: ids.map((userId) => ({
              userId,
              lastReadAt: userId === access.actorId ? now : null
            }))
          },
          messages: {
            create: {
              senderId: access.actorId,
              body: body.body,
              createdAt: now
            }
          }
        },
        select: THREAD_SELECT
      });
      await writeWorkspaceAudit(tx, req, {
        action: UPDATE_ACTION,
        entityType: "CONVERSATION",
        entityId: thread.id,
        eventId,
        after: { subject: body.subject, kind: body.kind },
        metadata: { kind: body.kind }
      });
      const recipients = await notify(
        tx,
        ids,
        access.actorId,
        body.kind === "ALERT" ? "Company alert" : "Company update",
        "Open Midyaf to view the company conversation.",
        { eventId, conversationId: thread.id, kind: "COMPANY_UPDATE" }
      );
      const privacy = await loadMessageRedactions(tx, privacyContext(access));
      return {
        thread: threadDto(
          thread,
          access,
          new Map([[thread.id, body.kind]]),
          privacy
        ),
        recipients
      };
    }, WORKSPACE_TRANSACTION);
    broadcastMessage(
      req,
      result.recipients,
      eventId,
      result.thread.conversationId
    );
    res.status(201).json({ thread: result.thread });
  })
);

async function operationsAccess(req: AuthRequest) {
  allowedAccount(req);
  const actor = req.user!;
  const memberships = await prisma.eventMembership.findMany({
    where: {
      userId: actor.id,
      status: MembershipStatus.ACTIVE,
      role: { in: OPERATIONS_ROLES },
      permissions: { has: EventPermission.VIEW }
    },
    select: { eventId: true }
  });
  if (
    !(
      [Role.LOGISTICS_MANAGER, Role.SUPER_ADMIN, Role.ORGANIZER] as Role[]
    ).includes(actor.role) &&
    !memberships.length
  ) {
    throw new HttpError(403, "Operations company feed access required");
  }
  const organizations = await prisma.organizationMembership.findMany({
    where: {
      userId: actor.id,
      status: MembershipStatus.ACTIVE,
      role: { in: ORG_ADMINS }
    },
    select: { organizationId: true }
  });
  const possibleIds = new Set(memberships.map((m) => m.eventId));
  if (actor.role === Role.LOGISTICS_MANAGER) {
    const [tasks, threads] = await Promise.all([
      prisma.task.findMany({
        where: SCHEDULE_WHERE,
        select: { eventId: true }
      }),
      prisma.auditLog.findMany({
        where: { action: UPDATE_ACTION },
        select: { eventId: true }
      })
    ]);
    for (const row of [...tasks, ...threads])
      if (row.eventId) possibleIds.add(row.eventId);
  }
  const candidates = await prisma.event.findMany({
    where: {
      organizationId: { not: null },
      ...(actor.role === Role.SUPER_ADMIN
        ? {}
        : {
            OR: [
              { id: { in: [...possibleIds] } },
              {
                organizationId: {
                  in: organizations.map((o) => o.organizationId)
                }
              }
            ]
          })
    },
    select: { id: true },
    orderBy: { id: "asc" }
  });
  const result: ScheduleAccess[] = [];
  for (const event of candidates) {
    try {
      result.push(await scheduleAccess(req, event.id));
    } catch (error) {
      if (!(error instanceof HttpError && [403, 404].includes(error.status)))
        throw error;
    }
  }
  return result;
}

router.get(
  "/operations/company-feed",
  asyncHandler(async (req: AuthRequest, res) => {
    const accesses = await operationsAccess(req);
    const sections = await Promise.all(
      accesses.map((access) => getSchedule(prisma, access))
    );
    const feed: OperationsCompanyFeedDto = {
      events: accesses.map(({ event }) => ({
        id: event.id,
        name: event.name,
        operationalStatus: event.operationalStatus
      })),
      tasks: sections
        .flatMap((s) => s.tasks)
        .sort(
          (a, b) =>
            a.scheduledAt.localeCompare(b.scheduledAt) ||
            a.id.localeCompare(b.id)
        ),
      threads: sections
        .flatMap((s) => s.messages)
        .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt)),
      updates: sections
        .flatMap((s) => s.updates)
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, 200)
    };
    res.json(feed);
  })
);

router.post(
  "/operations/company-feed/:conversationId/reply",
  asyncHandler(async (req: AuthRequest, res) => {
    const id = parseRouteId(
      req.params.conversationId,
      () => new HttpError(404, "Conversation not found")
    );
    const body = companyReplySchema.parse(req.body);
    const result = await prisma.$transaction(async (tx) => {
      const reference = await tx.conversation.findUnique({
        where: { id },
        select: { eventId: true }
      });
      if (!reference?.eventId)
        throw new HttpError(404, "Conversation not found");
      const eventId = reference.eventId;
      await lockRow(tx, "Event", eventId);
      await lockRow(tx, "Conversation", id);
      const access = await scheduleAccess(req, eventId, tx);
      requireOpen(access);
      if (access.readOnly)
        throw new HttpError(403, "Company reply access required");
      const kinds = await companyThreadKinds(tx, eventId);
      const thread = await tx.conversation.findFirst({
        where: { id, eventId },
        select: THREAD_SELECT
      });
      if (!thread || !threadPermission(thread, access, kinds))
        throw new HttpError(404, "Conversation not found");
      const now = new Date();
      await tx.conversationParticipant.upsert({
        where: {
          conversationId_userId: {
            conversationId: id,
            userId: access.actorId
          }
        },
        create: { conversationId: id, userId: access.actorId, lastReadAt: now },
        update: { lastReadAt: now }
      });
      // Only current authorized team/organization participants (and the narrow
      // unassigned fallback) receive notifications. A revoked member stays out.
      const currentlyAuthorized = new Set(
        await companyRecipients(tx, access.event, true)
      );
      if (access.canonical?.isOrgAdmin || access.operator)
        currentlyAuthorized.add(access.actorId);
      const participantIds = thread.participants
        .map((p) => p.userId)
        .filter((userId) => currentlyAuthorized.has(userId));
      const message = await tx.conversationMessage.create({
        data: {
          conversationId: id,
          senderId: access.actorId,
          body: body.body,
          createdAt: now
        },
        select: { id: true }
      });
      await tx.conversation.update({
        where: { id },
        data: { lastMessageAt: now }
      });
      await writeWorkspaceAudit(tx, req, {
        action: "workspace.company.reply",
        entityType: "CONVERSATION",
        entityId: id,
        eventId,
        after: { messageId: message.id }
      });
      const recipients = await notify(
        tx,
        participantIds,
        access.actorId,
        "Company conversation reply",
        "Open Midyaf to view the company conversation.",
        { eventId, conversationId: id, kind: "COMPANY_UPDATE" }
      );
      const updated = await tx.conversation.findUniqueOrThrow({
        where: { id },
        select: THREAD_SELECT
      });
      const privacy = await loadMessageRedactions(tx, privacyContext(access));
      return {
        thread: threadDto(updated, access, kinds, privacy),
        recipients,
        eventId
      };
    }, WORKSPACE_TRANSACTION);
    broadcastMessage(req, result.recipients, result.eventId, id);
    res.status(201).json({ thread: result.thread });
  })
);

export default router;
