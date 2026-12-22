import { useEffect, useState } from "react";
import type { OperationsCompanyFeedDto } from "@shared/companySchedule";
import type { Session } from "@shared/domain";
import { useWorkspaceResource } from "../lib/workspaceApi";
import {
  CompanyTaskCard,
  CompanyThreads,
  CompanyUpdateList,
  RehearsalScheduleNotice,
  useCompanyMutation,
  useCompanyScheduleRevision
} from "./CompanyScheduleManager";
import { EmptyState, Section } from "./ui";

export function OperationsCompanyFeed({
  mode,
  session,
  isArabic: ar,
  isDemoMode
}: {
  mode: "tasks" | "messages";
  session: Session | null;
  isArabic: boolean;
  isDemoMode: boolean;
}) {
  const token = session?.accessToken ?? "";
  const enabled = Boolean(token) && !isDemoMode;
  const [eventId, setEventId] = useState("");
  const { revision, refresh } = useCompanyScheduleRevision(enabled);
  const resource = useWorkspaceResource<OperationsCompanyFeedDto>(
    token,
    enabled ? "/operations/company-feed" : null,
    revision,
    "/workspace",
    true
  );
  const [cached, setCached] = useState<{
    token: string;
    data: OperationsCompanyFeedDto;
  } | null>(null);
  useEffect(() => {
    if (resource.data && token) setCached({ token, data: resource.data });
  }, [resource.data, token]);
  const data =
    resource.data ?? (cached && cached.token === token ? cached.data : undefined);
  const action = useCompanyMutation(token, enabled && Boolean(data), ar, refresh);
  if (isDemoMode) return <RehearsalScheduleNotice ar={ar} />;
  if (!session)
    return (
      <EmptyState
        compact
        title={
          ar
            ? "سجل الدخول لعرض مستجدات الشركة"
            : "Sign in to view company updates"
        }
      />
    );
  if (!data && resource.error)
    return (
      <p role="alert" className="text-sm text-danger">
        {resource.error}
      </p>
    );
  if (!data)
    return (
      <p role="status" className="text-sm text-ink-muted">
        {ar ? "جارٍ تحميل مستجدات الشركة" : "Loading company updates"}
      </p>
    );
  const { events, tasks, threads, updates } = data;
  const selected = events.some((event) => event.id === eventId) ? eventId : "";
  const eventNames = new Map(events.map((event) => [event.id, event.name]));
  const filter = <T extends { eventId: string }>(items: T[]) =>
    selected ? items.filter((item) => item.eventId === selected) : items;
  return (
    <div dir={ar ? "rtl" : "ltr"} data-operations-company-feed={mode}>
      <Section
        title={
          mode === "tasks"
            ? ar
              ? "جداول مهام الفعاليات والأنشطة المقدمة من الشركات"
              : "Company-submitted event/activity task schedules"
            : ar
              ? "رسائل الشركات المنظمة ومستجدات الجدول"
              : "Organizing company messages & schedule updates"
        }
        isArabic={ar}
      >
        {(action.error || resource.error) && (
          <p role="alert" className="text-sm text-danger">
            {action.error || resource.error}
          </p>
        )}
        {events.length > 0 && (
          <label className="mb-3 block text-sm text-ink-muted">
            {ar ? "الفعالية" : "Event"}
            <select
              className="w-full rounded-md border border-hairline bg-surface-1 p-2 text-ink"
              value={selected}
              onChange={(e) => setEventId(e.target.value)}
            >
              <option value="">{ar ? "كل الفعاليات" : "All events"}</option>
              {events.map((event) => (
                <option value={event.id} key={event.id}>
                  {event.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {mode === "tasks" ? (
          <div className="space-y-2">
            {filter(tasks).length ? (
              filter(tasks).map((task) => (
                <CompanyTaskCard
                  task={task}
                  key={task.id}
                  ar={ar}
                  action={action}
                  canEdit={enabled}
                  operations
                  eventName={eventNames.get(task.eventId)}
                />
              ))
            ) : (
              <EmptyState
                compact
                title={
                  ar
                    ? "لا توجد مهام مقدمة من الشركات بعد"
                    : "No company-submitted tasks yet"
                }
              />
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <CompanyThreads
              threads={filter(threads)}
              ar={ar}
              action={action}
              enabled={enabled}
              eventNames={eventNames}
            />
            <h3 className="text-sm font-semibold text-ink">
              {ar
                ? "آخر مستجدات الجدول والفعاليات"
                : "Recent schedule and event updates"}
            </h3>
            <CompanyUpdateList
              updates={filter(updates)}
              ar={ar}
              eventNames={eventNames}
            />
          </div>
        )}
      </Section>
    </div>
  );
}
