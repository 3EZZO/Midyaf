import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode
} from "react";
import { TASK_TYPES, type WorkspaceEventDto } from "@shared/overhaul";
import {
  companyScheduleTaskCreateSchema,
  companyUpdateMessageSchema,
  type CompanyActivityUpdateDto,
  type CompanyScheduleDto,
  type CompanyScheduleStatus,
  type CompanyScheduleTaskDto,
  type CompanyUpdateThreadDto
} from "@shared/companySchedule";
import { useLiveEvent } from "../lib/liveEvents";
import { useWorkspaceResource, workspaceRequest } from "../lib/workspaceApi";
import { readJwtSubject } from "../lib/demoGuideHint";
import {
  Badge,
  Button,
  EmptyState,
  Section,
  StatusPill,
  Surface,
  useToast
} from "./ui";

const input =
  "w-full min-w-0 rounded-md border border-hairline bg-surface-1 p-2 text-sm text-ink";
const taskLabels = {
  AIRPORT_PICKUP: ["Airport pickup", "استقبال المطار"],
  HOTEL_TRANSFER: ["Hotel transfer", "نقل الفندق"],
  VENUE_TRANSFER: ["Venue transfer", "نقل موقع الفعالية"],
  RESTAURANT_PICKUP: ["Restaurant pickup", "استقبال المطعم"],
  VIP_ESCORT: ["VIP escort", "مرافقة كبار الشخصيات"]
} as const;
const statusLabels: Record<CompanyScheduleStatus, [string, string]> = {
  PENDING: ["Pending", "قيد الانتظار"],
  ASSIGNED: ["Assigned", "مُسندة"],
  EN_ROUTE: ["En route", "في الطريق"],
  ARRIVED: ["Arrived", "وصلت"],
  COMPLETED: ["Completed", "مكتملة"],
  DELAYED: ["Delayed", "متأخرة"],
  CANCELLED: ["Cancelled", "ملغاة"]
};

export const schedulePath = (eventId: string) =>
  "/events/" + encodeURIComponent(eventId) + "/schedule-tasks";
export const replyPath = (conversationId: string) =>
  "/operations/company-feed/" + encodeURIComponent(conversationId) + "/reply";
const closed = (status: string) =>
  status === "COMPLETED" || status === "CANCELLED";

export function nextCompanyStatus(
  status: string
): CompanyScheduleStatus | undefined {
  switch (status) {
    case "PENDING":
      return "ASSIGNED";
    case "ASSIGNED":
    case "ACCEPTED":
    case "DELAYED":
      return "EN_ROUTE";
    case "EN_ROUTE":
      return "ARRIVED";
    case "ARRIVED":
    case "PICKED_UP":
      return "COMPLETED";
    default:
      return undefined;
  }
}

export function chooseScheduleEvent(
  events: WorkspaceEventDto[],
  selected?: string
) {
  return (
    events.find((event) => event.id === selected) ??
    events.find((event) => event.operationalStatus === "ACTIVE") ??
    events.find((event) => event.operationalStatus === "PLANNING") ??
    events[0]
  );
}

/** Date/time inputs describe Riyadh local wall-clock time, irrespective of browser timezone. */
export function riyadhInputToIso(value: string) {
  if (!value) return null;
  const date = new Date(value + "+03:00");
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}
export function isoToRiyadhInput(value: string) {
  return new Date(new Date(value).getTime() + 3 * 3600000)
    .toISOString()
    .slice(0, 16);
}
export function riyadhTime(value: string, ar: boolean) {
  return new Intl.DateTimeFormat(ar ? "ar-SA" : "en-GB", {
    timeZone: "Asia/Riyadh",
    dateStyle: "medium",
    timeStyle: "short",
    calendar: "gregory"
  }).format(new Date(value));
}

export function groupCompanyTasks(
  tasks: CompanyScheduleTaskDto[],
  now = Date.now()
) {
  const groups: {
    past: CompanyScheduleTaskDto[];
    active: CompanyScheduleTaskDto[];
    upcoming: CompanyScheduleTaskDto[];
  } = {
    past: [],
    active: [],
    upcoming: []
  };
  for (const task of [...tasks].sort((a, b) =>
    a.scheduledAt.localeCompare(b.scheduledAt)
  )) {
    const time = new Date(task.scheduledAt).getTime();
    if (
      closed(task.status) ||
      (task.status === "PENDING" && time < now - 15 * 60000)
    )
      groups.past.push(task);
    else if (task.status !== "PENDING" || time <= now + 15 * 60000)
      groups.active.push(task);
    else groups.upcoming.push(task);
  }
  return groups;
}

export function useCompanyScheduleRevision(enabled: boolean, eventId?: string) {
  const [revision, refresh] = useState(0);
  useLiveEvent("task:status_change", (payload, event) => {
    if (
      enabled &&
      event.source === "socket" &&
      (!eventId || !payload.eventId || payload.eventId === eventId)
    )
      refresh((n) => n + 1);
  });
  useLiveEvent("message:new", (payload, event) => {
    if (
      enabled &&
      event.source === "socket" &&
      (!eventId || !payload.eventId || payload.eventId === eventId)
    )
      refresh((n) => n + 1);
  });
  // A reconnect or foregrounding the dashboard should reconcile missed
  // notifications without introducing another socket connection.
  useEffect(() => {
    if (!enabled) return;
    const onFocus = () => refresh((n) => n + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [enabled]);
  return { revision, refresh: () => refresh((n) => n + 1) };
}

export function useCompanyMutation(
  token: string,
  enabled: boolean,
  ar: boolean,
  refresh: () => void
) {
  const toast = useToast();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function mutate(path: string, data: unknown, method = "POST") {
    if (!enabled || !token || pending.current) return false;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await workspaceRequest(token, path, data, method);
      refresh();
      toast.success(ar ? "تم الحفظ" : "Saved");
      return true;
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : ar
            ? "تعذر حفظ التغيير"
            : "Unable to save change"
      );
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return { mutate, busy, error };
}
type Mutation = ReturnType<typeof useCompanyMutation>;

export function RehearsalScheduleNotice({ ar }: { ar: boolean }) {
  return (
    <Surface padding="sm">
      <p role="status" className="text-sm text-ink-muted">
        {ar
          ? "وضع المحاكاة — الجدول ورسائل الشركة للعرض فقط، ولا تُرسل طلبات مباشرة."
          : "Rehearsal mode — company schedules and messages are read-only. No live requests are sent."}
      </p>
    </Surface>
  );
}

export function CompanyTaskCard({
  task,
  ar,
  action,
  canEdit,
  operations = false,
  eventName
}: {
  task: CompanyScheduleTaskDto;
  ar: boolean;
  action: Mutation;
  canEdit: boolean;
  operations?: boolean;
  eventName?: string;
}) {
  const [reschedule, setReschedule] = useState(false);
  const editable = canEdit && task.canEdit && !closed(task.status);
  const changeStatus = (status: CompanyScheduleStatus) =>
    action.mutate(
      schedulePath(task.eventId) + "/" + encodeURIComponent(task.id),
      { status },
      "PATCH"
    );
  const next = nextCompanyStatus(task.status);
  return (
    <Surface padding="sm" className="space-y-2" data-company-task={task.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-sm text-ink">{task.title}</strong>
        <StatusPill status={task.status} />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
        {eventName && <Badge tone="gold">{eventName}</Badge>}
        <span>{taskLabels[task.type][ar ? 1 : 0]}</span>
        <time dateTime={task.scheduledAt} dir="auto">
          {riyadhTime(task.scheduledAt, ar)}
        </time>
        <span>{ar ? "توقيت الرياض" : "Riyadh"}</span>
      </div>
      <p className="text-sm text-ink-muted break-words">
        {task.pickupLocation || (ar ? "الموقع محجوب" : "Location withheld")}{" "}
        {ar ? "←" : "→"}{" "}
        {task.dropoffLocation || (ar ? "الموقع محجوب" : "Location withheld")}
      </p>
      {task.notes && (
        <p className="whitespace-pre-wrap text-sm text-ink-muted">
          {task.notes}
        </p>
      )}
      {editable && (
        <div className="flex flex-wrap items-center gap-2">
          {operations && next && (
            <Button
              size="sm"
              variant="gold"
              disabled={action.busy}
              onClick={() => void changeStatus(next)}
            >
              {ar ? "الحالة التالية" : "Next status"}:{" "}
              {statusLabels[next][ar ? 1 : 0]}
            </Button>
          )}
          {operations && task.status !== "DELAYED" && (
            <Button
              size="sm"
              variant="outline"
              disabled={action.busy}
              onClick={() => void changeStatus("DELAYED")}
            >
              {ar ? "تأخير" : "Mark delayed"}
            </Button>
          )}
          {!operations && (
            <Button
              size="sm"
              variant="outline"
              disabled={action.busy}
              onClick={() => void changeStatus("COMPLETED")}
            >
              {ar ? "إكمال" : "Complete"}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={action.busy}
            onClick={() => setReschedule((value) => !value)}
          >
            {ar ? "إعادة الجدولة" : "Reschedule"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={action.busy}
            onClick={() => void changeStatus("CANCELLED")}
          >
            {ar ? "إلغاء المهمة" : "Cancel task"}
          </Button>
        </div>
      )}
      {editable && reschedule && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const value = riyadhInputToIso(
              String(new FormData(e.currentTarget).get("scheduledAt") ?? "")
            );
            if (
              value &&
              (await action.mutate(
                schedulePath(task.eventId) + "/" + encodeURIComponent(task.id),
                { scheduledAt: value },
                "PATCH"
              ))
            )
              setReschedule(false);
          }}
        >
          <label className="text-xs text-ink-muted">
            {ar ? "التاريخ والوقت (الرياض)" : "Date and time (Riyadh)"}
            <input
              required
              type="datetime-local"
              name="scheduledAt"
              defaultValue={isoToRiyadhInput(task.scheduledAt)}
              className={input}
            />
          </label>
          <Button type="submit" size="sm" variant="gold" disabled={action.busy}>
            {ar ? "حفظ" : "Save"}
          </Button>
        </form>
      )}
    </Surface>
  );
}

export function CompanyThreads({
  threads,
  ar,
  action,
  enabled,
  eventNames
}: {
  threads: CompanyUpdateThreadDto[];
  ar: boolean;
  action: Mutation;
  enabled: boolean;
  eventNames?: Map<string, string>;
}) {
  const [selectedId, selectThread] = useState("");
  const selected =
    threads.find((thread) => thread.conversationId === selectedId) ??
    threads[0];
  if (!selected)
    return (
      <EmptyState
        compact
        title={ar ? "لا توجد رسائل من الشركة بعد" : "No company messages yet"}
      />
    );
  return (
    <div className="space-y-3">
      <div
        className="flex flex-col gap-2"
        aria-label={ar ? "محادثات الشركة" : "Company conversations"}
      >
        {threads.map((thread) => (
          <button
            type="button"
            key={thread.conversationId}
            onClick={() => selectThread(thread.conversationId)}
            aria-pressed={thread.conversationId === selected.conversationId}
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-hairline bg-surface-1 p-3 text-start text-sm text-ink aria-pressed:border-gold-500/60"
          >
            <span className="min-w-0 break-words">
              {thread.subject}{" "}
              {eventNames?.has(thread.eventId) && (
                <small className="block text-ink-muted">
                  {eventNames.get(thread.eventId)}
                </small>
              )}
            </span>
            <span className="flex flex-wrap gap-1">
              <Badge tone={thread.kind === "ALERT" ? "danger" : "gold"}>
                {thread.kind === "ALERT"
                  ? ar
                    ? "تنبيه"
                    : "Alert"
                  : thread.kind === "MESSAGE"
                    ? ar
                      ? "رسالة"
                      : "Message"
                    : ar
                      ? "مستجد"
                      : "Update"}
              </Badge>
              <Badge tone={thread.unreadCount ? "info" : "neutral"}>
                {thread.unreadCount} {ar ? "غير مقروءة" : "unread"}
              </Badge>
            </span>
          </button>
        ))}
      </div>
      <Surface
        padding="sm"
        className="space-y-2"
        data-company-thread={selected.conversationId}
      >
        <h3 className="text-sm font-semibold text-ink">{selected.subject}</h3>
        <ol className="max-h-96 space-y-2 overflow-y-auto">
          {selected.messages.map((message) => (
            <li key={message.id} className="rounded-md bg-surface-1 p-3">
              <div className="flex flex-wrap justify-between gap-2 text-xs text-ink-muted">
                <strong className="text-ink">{message.senderName}</strong>
                <time dateTime={message.createdAt}>
                  {riyadhTime(message.createdAt, ar)}
                </time>
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-ink">
                {message.body}
              </p>
            </li>
          ))}
        </ol>
        {enabled && selected.canReply && (
          <form
            key={selected.conversationId}
            className="flex flex-col gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const body = String(new FormData(form).get("body") ?? "").trim();
              if (
                body.length >= 2 &&
                (await action.mutate(replyPath(selected.conversationId), {
                  body
                }))
              )
                form.reset();
            }}
          >
            <label className="text-sm text-ink-muted">
              {ar ? "الرد" : "Reply"}
              <textarea
                name="body"
                minLength={2}
                maxLength={5000}
                required
                rows={2}
                className={input}
              />
            </label>
            <Button
              type="submit"
              size="sm"
              variant="gold"
              disabled={action.busy}
            >
              {ar ? "إرسال الرد" : "Send reply"}
            </Button>
          </form>
        )}
      </Surface>
    </div>
  );
}

const updateLabels: Record<string, [string, string]> = {
  "workspace.schedule.task_added": [
    "Schedule task added",
    "أُضيفت مهمة للجدول"
  ],
  "workspace.schedule.task_updated": [
    "Schedule task updated",
    "حُدثت مهمة الجدول"
  ],
  "workspace.company.update": ["Company update sent", "أُرسل مستجد الشركة"],
  "workspace.company.reply": ["Company reply", "رد الشركة"]
};

export function CompanyUpdateList({
  updates,
  ar,
  eventNames
}: {
  updates: CompanyActivityUpdateDto[];
  ar: boolean;
  eventNames?: Map<string, string>;
}) {
  if (!updates.length)
    return (
      <EmptyState
        compact
        title={ar ? "لا توجد مستجدات بعد" : "No schedule updates yet"}
      />
    );
  return (
    <ol className="max-h-72 space-y-2 overflow-y-auto">
      {updates.map((update) => (
        <li
          key={update.id}
          className="rounded-md border border-hairline p-2 text-sm"
        >
          <span className="text-ink">
            {updateLabels[update.action]?.[ar ? 1 : 0] ??
              (ar ? "مستجد الفعالية" : "Event update")}
          </span>
          <p className="text-xs text-ink-muted">
            {update.actor} ·{" "}
            {eventNames?.get(update.eventId)
              ? eventNames.get(update.eventId) + " · "
              : ""}
            <time dateTime={update.at}>{riyadhTime(update.at, ar)}</time>
          </p>
        </li>
      ))}
    </ol>
  );
}

function SchedulePanel({
  token,
  eventId,
  ar
}: {
  token: string;
  eventId: string;
  ar: boolean;
}) {
  const { revision, refresh } = useCompanyScheduleRevision(true, eventId);
  const resource = useWorkspaceResource<CompanyScheduleDto>(
    token,
    schedulePath(eventId),
    revision,
    "/workspace",
    true
  );
  // Retain the last good snapshot so a failed background focus/socket refetch
  // surfaces an inline alert banner without unmounting unsent form drafts.
  const [cached, setCached] = useState<CompanyScheduleDto | undefined>(
    resource.data
  );
  useEffect(() => {
    if (resource.data) setCached(resource.data);
  }, [resource.data]);
  const data = resource.data ?? cached;
  const action = useCompanyMutation(token, Boolean(data), ar, refresh);
  const [validation, setValidation] = useState("");
  if (!data && resource.error)
    return (
      <p role="alert" className="text-sm text-danger">
        {resource.error}
      </p>
    );
  if (!data)
    return (
      <p role="status" className="text-sm text-ink-muted">
        {ar
          ? "جارٍ تحميل الجدول والمحادثات"
          : "Loading schedule and conversations"}
      </p>
    );
  const { tasks, messages, updates, canEdit, canCreateTask, canSendUpdate } =
    data;
  const groups = groupCompanyTasks(tasks);
  const submitTask = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const values = new FormData(form);
    const notes = String(values.get("notes") ?? "").trim();
    const request = {
      title: String(values.get("title") ?? ""),
      type: values.get("type"),
      pickupLocation: values.get("pickupLocation"),
      dropoffLocation: values.get("dropoffLocation"),
      scheduledAt: riyadhInputToIso(String(values.get("scheduledAt") ?? "")),
      notes: notes || null
    };
    if (!companyScheduleTaskCreateSchema.safeParse(request).success) {
      setValidation(
        ar
          ? "تحقق من عنوان المهمة والمواقع والتاريخ والوقت."
          : "Check the task title, locations and scheduled date/time."
      );
      return;
    }
    setValidation("");
    if (await action.mutate(schedulePath(eventId), request)) form.reset();
  };
  const submitMessage = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const values = new FormData(form);
    const result = companyUpdateMessageSchema.safeParse({
      subject: values.get("subject"),
      body: values.get("body"),
      kind: values.get("kind")
    });
    if (!result.success) {
      setValidation(
        ar
          ? "تحقق من موضوع الرسالة ومحتواها."
          : "Check the message subject and body."
      );
      return;
    }
    setValidation("");
    if (
      await action.mutate(
        "/events/" + encodeURIComponent(eventId) + "/company-updates",
        result.data
      )
    )
      form.reset();
  };
  const field = (
    name: string,
    en: string,
    translated: string,
    type = "text",
    maxLength = 160,
    required = true
  ) => (
    <label className="text-sm text-ink-muted">
      {ar ? translated : en}
      <input
        type={type}
        name={name}
        required={required}
        minLength={type === "text" && required ? 2 : undefined}
        maxLength={maxLength}
        className={input}
      />
    </label>
  );
  return (
    <div className="space-y-4">
      {(validation || action.error || resource.error) && (
        <p role="alert" className="text-sm text-danger">
          {validation || action.error || resource.error}
        </p>
      )}
      {canCreateTask && (
        <Surface padding="sm">
          <h3 className="mb-3 text-sm font-semibold text-ink">
            {ar
              ? "إضافة مهمة فعالية أو نشاط للجدول"
              : "Add event/activity task to schedule"}
          </h3>
          <form className="grid gap-3 md:grid-cols-2" onSubmit={submitTask}>
            {field("title", "Task title", "عنوان المهمة")}
            <label className="text-sm text-ink-muted">
              {ar ? "نوع المهمة" : "Task type"}
              <select
                name="type"
                defaultValue="VENUE_TRANSFER"
                className={input}
              >
                {TASK_TYPES.map((type) => (
                  <option value={type} key={type}>
                    {taskLabels[type][ar ? 1 : 0]}
                  </option>
                ))}
              </select>
            </label>
            {field(
              "pickupLocation",
              "Pickup / origin",
              "الاستقبال / نقطة الانطلاق"
            )}
            {field(
              "dropoffLocation",
              "Dropoff / destination",
              "التوصيل / الوجهة"
            )}
            {field(
              "scheduledAt",
              "Scheduled date and time (Riyadh UTC+03:00)",
              "التاريخ والوقت المجدول (الرياض +03:00)",
              "datetime-local"
            )}
            {field(
              "notes",
              "Optional notes",
              "ملاحظات اختيارية",
              "text",
              200,
              false
            )}
            <Button type="submit" variant="gold" disabled={action.busy}>
              {ar ? "إضافة للجدول" : "Add to schedule"}
            </Button>
          </form>
        </Surface>
      )}
      <h3 className="text-sm font-semibold text-ink">
        {ar ? "جدول المهام" : "Task schedule"}
      </h3>
      {!tasks.length && (
        <EmptyState
          compact
          title={ar ? "لا توجد مهام مجدولة بعد" : "No scheduled tasks yet"}
        />
      )}
      {(
        [
          ["past", "Completed / Past", "مكتملة / سابقة"],
          ["active", "Active / Now", "نشطة / الآن"],
          ["upcoming", "Upcoming / Next", "قادمة / التالية"]
        ] as const
      ).map(
        ([key, en, translated]) =>
          groups[key].length > 0 && (
            <div key={key} className="space-y-2">
              <h4 className="text-xs font-semibold text-ink-muted">
                {ar ? translated : en} · {groups[key].length}
              </h4>
              {groups[key].map((task) => (
                <CompanyTaskCard
                  key={task.id}
                  task={task}
                  ar={ar}
                  action={action}
                  canEdit={canEdit}
                />
              ))}
            </div>
          )
      )}
      <h3 className="text-sm font-semibold text-ink">
        {ar
          ? "الرسائل والمستجدات إلى مدير الخدمات اللوجستية"
          : "Messages & updates to Logistics Manager"}
      </h3>
      {canSendUpdate && (
        <Surface padding="sm">
          <form className="grid gap-3" onSubmit={submitMessage}>
            {field("subject", "Subject", "الموضوع", "text", 150)}
            <label className="text-sm text-ink-muted">
              {ar ? "رسالة / مستجد" : "Message / update"}
              <textarea
                name="body"
                required
                minLength={2}
                maxLength={5000}
                rows={3}
                className={input}
              />
            </label>
            <label className="text-sm text-ink-muted">
              {ar ? "نوع المستجد" : "Update type"}
              <select name="kind" defaultValue="UPDATE" className={input}>
                <option value="UPDATE">
                  {ar ? "مستجد عادي" : "Normal update"}
                </option>
                <option value="MESSAGE">{ar ? "رسالة" : "Message"}</option>
                <option value="ALERT">
                  {ar ? "تنبيه عاجل" : "Urgent alert"}
                </option>
              </select>
            </label>
            <Button type="submit" variant="gold" disabled={action.busy}>
              {ar ? "إرسال إلى العمليات" : "Send to Operations"}
            </Button>
          </form>
        </Surface>
      )}
      <CompanyThreads threads={messages} ar={ar} action={action} enabled />
      <h3 className="text-sm font-semibold text-ink">
        {ar ? "آخر المستجدات" : "Latest schedule updates"}
      </h3>
      <CompanyUpdateList updates={updates} ar={ar} />
    </div>
  );
}

export function CompanyScheduleManager({
  token,
  events,
  eventId,
  isArabic: ar,
  isDemoMode = false
}: {
  token: string;
  events: WorkspaceEventDto[];
  eventId?: string;
  isArabic: boolean;
  isDemoMode?: boolean;
}) {
  const [selection, setSelection] = useState("");
  const event = chooseScheduleEvent(events, eventId || selection);
  let content: ReactNode;
  if (isDemoMode) content = <RehearsalScheduleNotice ar={ar} />;
  else if (!event || !token)
    content = (
      <EmptyState
        compact
        title={ar ? "اختر فعالية أولاً" : "Select an event first"}
      />
    );
  else
    content = (
      <SchedulePanel
        key={(readJwtSubject(token) || token) + ":" + event.id}
        token={token}
        eventId={event.id}
        ar={ar}
      />
    );
  return (
    <div dir={ar ? "rtl" : "ltr"} data-company-schedule>
      <Section
        title={ar ? "جدول الفعاليات والأنشطة" : "Event / activity schedule"}
        isArabic={ar}
      >
        {!eventId && !isDemoMode && events.length > 0 && (
          <label className="mb-3 block text-sm text-ink-muted">
            {ar ? "الفعالية" : "Event"}
            <select
              value={event?.id ?? ""}
              onChange={(e) => setSelection(e.target.value)}
              className={input}
            >
              {events.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {content}
      </Section>
    </div>
  );
}
