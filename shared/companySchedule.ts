import { z } from "zod";
import {
  isoDateSchema,
  plainText,
  TASK_TYPES,
  type MessageClass,
  type OperationalStatus
} from "./overhaul.js";
import type { TaskStatus } from "./domain.js";

export const COMPANY_TASK_STATUSES = [
  "PENDING",
  "ASSIGNED",
  "EN_ROUTE",
  "ARRIVED",
  "COMPLETED",
  "DELAYED",
  "CANCELLED"
] as const;
export const COMPANY_UPDATE_KINDS = ["UPDATE", "MESSAGE", "ALERT"] as const;

export const companyScheduleTaskCreateSchema = z
  .object({
    title: plainText(2, 160),
    type: z.enum(TASK_TYPES).default("VENUE_TRANSFER"),
    pickupLocation: plainText(2, 160),
    dropoffLocation: plainText(2, 160),
    scheduledAt: isoDateSchema,
    deadlineAt: isoDateSchema.nullable().optional(),
    notes: plainText(1, 200).nullable().optional()
  })
  .strict()
  .refine(
    (value) => !value.deadlineAt || value.deadlineAt >= value.scheduledAt,
    {
      path: ["deadlineAt"],
      message: "Deadline must be at or after the scheduled time"
    }
  );

export const companyScheduleTaskUpdateSchema = z
  .object({
    status: z.enum(COMPANY_TASK_STATUSES).optional(),
    scheduledAt: isoDateSchema.optional(),
    notes: plainText(1, 200).nullable().optional()
  })
  .strict()
  .refine(
    (value) => Object.keys(value).length > 0,
    "At least one field is required"
  );

export const companyUpdateMessageSchema = z
  .object({
    subject: plainText(2, 150),
    body: plainText(2, 5000, true),
    kind: z.enum(COMPANY_UPDATE_KINDS).default("UPDATE")
  })
  .strict();

export const companyReplySchema = z
  .object({ body: plainText(2, 5000, true) })
  .strict();

export type CompanyUpdateKind = (typeof COMPANY_UPDATE_KINDS)[number];
export type CompanyScheduleStatus = (typeof COMPANY_TASK_STATUSES)[number];
export const COMPANY_SCHEDULE_OWNER = "Company Schedule";
const SEPARATOR = " · ";

// A backslash or embedded middle dot is escaped so user-entered titles and
// origins round-trip even when either contains or ends with the delimiter.
function escapeLocation(value: string) {
  return value.replaceAll("\\", "\\\\").replaceAll("·", "\\·");
}

function unescapeLocation(value: string) {
  return value.replace(/\\([\\·])/g, "$1");
}

export function formatCompanyTaskLocations(
  title: string,
  pickupLocation: string,
  dropoffLocation: string
) {
  return {
    pickupLocation:
      title === pickupLocation
        ? escapeLocation(title)
        : escapeLocation(title) + SEPARATOR + escapeLocation(pickupLocation),
    dropoffLocation
  };
}

export function parseCompanyTaskTitle(pickupLocation: string) {
  const separator = pickupLocation.indexOf(SEPARATOR);
  if (separator === -1) {
    const title = unescapeLocation(pickupLocation);
    return { title, pickupLocation: title };
  }
  return {
    title: unescapeLocation(pickupLocation.slice(0, separator)),
    pickupLocation: unescapeLocation(
      pickupLocation.slice(separator + SEPARATOR.length)
    )
  };
}

export function formatCompanyTaskOwner(notes?: string | null) {
  return notes
    ? COMPANY_SCHEDULE_OWNER +
        SEPARATOR +
        Array.from(notes).slice(0, 200).join("")
    : COMPANY_SCHEDULE_OWNER;
}

export function parseCompanyTaskNotes(ownerName?: string | null) {
  const prefix = COMPANY_SCHEDULE_OWNER + SEPARATOR;
  return ownerName?.startsWith(prefix) ? ownerName.slice(prefix.length) : null;
}

export function isCompanyScheduleOwner(ownerName?: string | null) {
  return (
    ownerName === COMPANY_SCHEDULE_OWNER ||
    Boolean(ownerName?.startsWith(COMPANY_SCHEDULE_OWNER + SEPARATOR))
  );
}

export type CompanyScheduleTaskDto = {
  id: string;
  eventId: string;
  title: string;
  type: (typeof TASK_TYPES)[number];
  pickupLocation: string;
  dropoffLocation: string;
  scheduledAt: string;
  deadlineAt: string | null;
  notes: string | null;
  status: TaskStatus;
  createdById: string | null;
  source: "CLIENT_TASK";
  canEdit: boolean;
};

export type CompanyUpdateThreadDto = {
  conversationId: string;
  eventId: string;
  subject: string;
  kind: CompanyUpdateKind;
  messageClass: MessageClass;
  lastMessageAt: string;
  unreadCount: number;
  canReply: boolean;
  messages: Array<{
    id: string;
    senderId: string;
    senderName: string;
    body: string;
    createdAt: string;
  }>;
};

export type CompanyActivityUpdateDto = {
  id: string;
  eventId: string;
  action: string;
  actor: string;
  at: string;
};

export type CompanyScheduleDto = {
  tasks: CompanyScheduleTaskDto[];
  messages: CompanyUpdateThreadDto[];
  updates: CompanyActivityUpdateDto[];
  canEdit: boolean;
  canCreateTask: boolean;
  canSendUpdate: boolean;
};

export type OperationsCompanyFeedDto = {
  events: Array<{
    id: string;
    name: string;
    operationalStatus: OperationalStatus;
  }>;
  tasks: CompanyScheduleTaskDto[];
  threads: CompanyUpdateThreadDto[];
  updates: CompanyActivityUpdateDto[];
};
