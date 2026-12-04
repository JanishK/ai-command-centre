import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { CalendarDays, ChevronLeft, ChevronRight, ExternalLink, MapPin, Plus, RefreshCw, Star, Trash2 } from "lucide-react";
import { del, get, patch, post } from "@/lib/api";
import { relative } from "@/lib/format";
import type { Business, CalendarEvent, ConnectedCalendar } from "@/lib/types";
import { Alert, Badge, BusinessDot, Button, Card, CardHeader, DemoBadge, EmptyState, ErrorText, Field, Input, Modal, PageHeader, Select, Skeleton, Textarea, cn } from "@/components/ui";

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = (s: string | null) => { const m = s?.match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(); };
const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" });
const monthFmt = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" });
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Does the event cover any part of this local day? All-day events use their UTC dates. */
function onDay(e: CalendarEvent, day: Date) {
  if (e.allDay) {
    const d = ymd(day), s = e.startsAt.slice(0, 10), end = e.endsAt.slice(0, 10); // end is exclusive
    return d === s || (d > s && d < end);
  }
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  return new Date(e.startsAt).getTime() < start + 86_400_000 && new Date(e.endsAt).getTime() > start;
}

export function CalendarPage() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const selected = parseYmd(params.get("date"));
  const [businessId, setBusinessId] = useState("all");
  const [editing, setEditing] = useState<CalendarEvent | "new" | null>(null);
  const setDate = (d: Date) => setParams({ date: ymd(d) }, { replace: true });

  // Six-week grid starting on the Monday on or before the 1st.
  const first = new Date(selected.getFullYear(), selected.getMonth(), 1);
  const gridStart = new Date(first); gridStart.setDate(1 - ((first.getDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, i) => { const d = new Date(gridStart); d.setDate(gridStart.getDate() + i); return d; });
  const gridEnd = new Date(days[41]!); gridEnd.setDate(gridEnd.getDate() + 1);

  const businesses = useQuery({ queryKey: ["businesses"], queryFn: () => get<{ businesses: Business[] }>("/businesses") });
  const events = useQuery({
    queryKey: ["calendar", businessId, ymd(gridStart)],
    queryFn: () => get<{ events: CalendarEvent[]; calendars: ConnectedCalendar[] }>(`/calendar/events?from=${gridStart.toISOString()}&to=${gridEnd.toISOString()}${businessId !== "all" ? `&businessId=${businessId}` : ""}`),
    placeholderData: keepPreviousData,
  });
  const syncCal = useMutation({ mutationFn: (id: string) => post(`/email/accounts/${id}/calendar/sync`), onSettled: () => qc.invalidateQueries({ queryKey: ["calendar"] }) });
  const list = businesses.data?.businesses ?? [];
  const writable = list.filter((b) => b.role !== "VIEWER");
  const all = events.data?.events ?? [];
  const byDay = useMemo(() => days.map((d) => all.filter((e) => onDay(e, d))), [all, ymd(gridStart)]); // eslint-disable-line react-hooks/exhaustive-deps
  const selectedEvents = all.filter((e) => onDay(e, selected)).sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.startsAt.localeCompare(b.startsAt));
  const today = ymd(new Date());
  const move = (months: number) => setDate(new Date(selected.getFullYear(), selected.getMonth() + months, 1));

  return (
    <>
      <PageHeader title="Calendar" description="Meetings, deadlines and reminders across your businesses. Connected Google and Outlook calendars are shown read-only." actions={
        <>
          <Select value={businessId} onChange={(e) => setBusinessId(e.target.value)} className="sm:w-48" aria-label="Business">
            <option value="all">All businesses</option>
            {list.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          {writable.length > 0 && <Button icon={Plus} onClick={() => setEditing("new")}>New event</Button>}
        </>
      } />
      <ErrorText error={events.error ?? syncCal.error} />
      {businesses.data && !list.length ? (
        <Card><EmptyState icon={CalendarDays} title="Add a business first" action={<Link to="/businesses?new=1"><Button size="sm">Add a business</Button></Link>}>Events belong to a business so they stay in the right workspace.</EmptyState></Card>
      ) : (
        <div className="grid gap-5 xl:grid-cols-[1fr_340px]">
          <Card className="overflow-hidden">
            <div className="flex items-center gap-2 border-b border-border px-4 py-3">
              <h2 className="flex-1 text-base font-semibold">{monthFmt.format(selected)}</h2>
              <Button size="sm" variant="ghost" icon={ChevronLeft} aria-label="Previous month" onClick={() => move(-1)} />
              <Button size="sm" variant="secondary" onClick={() => setDate(new Date())}>Today</Button>
              <Button size="sm" variant="ghost" icon={ChevronRight} aria-label="Next month" onClick={() => move(1)} />
            </div>
            <div className="grid grid-cols-7 border-b border-border text-center text-[11px] font-medium uppercase tracking-wide text-muted">
              {WEEKDAYS.map((d) => <div key={d} className="py-2">{d}</div>)}
            </div>
            {events.isLoading ? <Skeleton className="m-4 h-96" /> : (
              <div className="grid grid-cols-7">
                {days.map((d, i) => {
                  const inMonth = d.getMonth() === selected.getMonth();
                  const isSel = ymd(d) === ymd(selected);
                  const evs = byDay[i] ?? [];
                  return (
                    <button key={i} onClick={() => setDate(d)} className={cn("min-h-[56px] border-b border-r border-border p-1 text-left align-top transition-colors sm:min-h-[96px] sm:p-1.5", (i + 1) % 7 === 0 && "border-r-0", !inMonth && "bg-surface-2/50 text-muted", isSel ? "bg-accent-soft" : "hover:bg-surface-2")}>
                      <span className={cn("inline-flex size-6 items-center justify-center rounded-full text-xs tabular", ymd(d) === today && "bg-accent font-semibold text-accent-fg")}>{d.getDate()}</span>
                      <div className="mt-0.5 hidden space-y-0.5 sm:block">
                        {evs.slice(0, 3).map((e) => (
                          <div key={e.id} className="flex items-center gap-1 truncate rounded px-1 text-[11px] leading-5" style={{ background: `${e.business.brandColor}1f` }}>
                            {e.isImportant && <Star className="size-2.5 shrink-0 fill-current text-warning" />}
                            <span className="truncate">{!e.allDay && <span className="tabular text-muted">{timeFmt.format(new Date(e.startsAt))} </span>}{e.title}</span>
                          </div>
                        ))}
                        {evs.length > 3 && <div className="px-1 text-[11px] text-muted">+{evs.length - 3} more</div>}
                      </div>
                      {evs.length > 0 && <div className="mt-1 flex gap-0.5 sm:hidden">{evs.slice(0, 4).map((e) => <span key={e.id} className="size-1.5 rounded-full" style={{ background: e.business.brandColor }} />)}</div>}
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          <div className="space-y-5">
            <Card>
              <CardHeader icon={CalendarDays} title={dayFmt.format(selected)} description={selectedEvents.length ? `${selectedEvents.length} event${selectedEvents.length === 1 ? "" : "s"}` : "Nothing scheduled"} action={writable.length > 0 && <Button size="sm" variant="ghost" icon={Plus} aria-label="Add event on this day" onClick={() => setEditing("new")} />} />
              <ul className="divide-y divide-border px-2 pb-2">
                {selectedEvents.map((e) => (
                  <li key={e.id}>
                    <button onClick={() => setEditing(e)} className="flex w-full gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-surface-2">
                      <span className="mt-1 h-8 w-1 shrink-0 rounded-full" style={{ background: e.business.brandColor }} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 text-sm font-medium">{e.isImportant && <Star className="size-3.5 shrink-0 fill-current text-warning" />}<span className="truncate">{e.title}</span></span>
                        <span className="block text-xs text-muted">{e.allDay ? "All day" : `${timeFmt.format(new Date(e.startsAt))} to ${timeFmt.format(new Date(e.endsAt))}`} · {e.business.name}{e.emailAccount ? ` · ${e.provider === "MICROSOFT" ? "Outlook" : "Google"}` : ""}</span>
                        {e.location && <span className="flex items-center gap-1 truncate text-xs text-muted"><MapPin className="size-3" />{e.location}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
            <Card>
              <CardHeader title="Connected calendars" description="Read-only. Add one from a connected Gmail or Outlook mailbox on the Integrations page." />
              <div className="px-5 pb-4 text-sm">
                {events.data?.calendars.length ? (
                  <ul className="space-y-2">
                    {events.data.calendars.map((c) => (
                      <li key={c.id} className="flex items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{c.address}</p>
                          <p className="text-xs text-muted">{c.calendarError ? <span className="text-danger">{c.calendarError}</span> : c.calendarSyncedAt ? `Synced ${relative(c.calendarSyncedAt)}` : "Not synced yet"}</p>
                        </div>
                        <Button size="sm" variant="ghost" icon={RefreshCw} loading={syncCal.isPending && syncCal.variables === c.id} onClick={() => syncCal.mutate(c.id)} aria-label="Sync now" />
                      </li>
                    ))}
                  </ul>
                ) : <Link to="/integrations" className="text-accent hover:underline">Connect a calendar</Link>}
              </div>
            </Card>
          </div>
        </div>
      )}
      {editing && <EventModal event={editing === "new" ? null : editing} day={selected} businesses={list} defaultBusinessId={businessId !== "all" ? businessId : undefined} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); qc.invalidateQueries({ queryKey: ["calendar"] }); qc.invalidateQueries({ queryKey: ["overview"] }); }} />}
    </>
  );
}

function EventModal({ event, day, businesses, defaultBusinessId, onClose, onSaved }: { event: CalendarEvent | null; day: Date; businesses: Business[]; defaultBusinessId?: string; onClose: () => void; onSaved: () => void }) {
  const writable = businesses.filter((b) => b.role !== "VIEWER");
  const start = event ? new Date(event.startsAt) : new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9, 0);
  const end = event ? new Date(event.endsAt) : new Date(start.getTime() + 3600_000);
  const [f, setF] = useState({
    businessId: event?.businessId ?? (writable.some((b) => b.id === defaultBusinessId) ? defaultBusinessId! : writable[0]?.id ?? ""),
    title: event?.title ?? "", location: event?.location ?? "", description: event?.description ?? "",
    date: event?.allDay ? event.startsAt.slice(0, 10) : ymd(start), endDate: event?.allDay ? new Date(Math.max(new Date(event.endsAt).getTime() - 86_400_000, new Date(event.startsAt).getTime())).toISOString().slice(0, 10) : ymd(end),
    startTime: `${pad(start.getHours())}:${pad(start.getMinutes())}`, endTime: `${pad(end.getHours())}:${pad(end.getMinutes())}`,
    allDay: event?.allDay ?? false, isImportant: event?.isImportant ?? false,
  });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const role = businesses.find((b) => b.id === f.businessId)?.role ?? "VIEWER";
  const readOnly = role === "VIEWER";
  const synced = !!event?.emailAccountId;
  const body = () => {
    if (f.allDay) {
      const endDay = new Date(`${f.endDate || f.date}T00:00:00Z`); endDay.setUTCDate(endDay.getUTCDate() + 1);
      return { title: f.title, location: f.location, description: f.description, allDay: true, isImportant: f.isImportant, startsAt: `${f.date}T00:00:00.000Z`, endsAt: endDay.toISOString() };
    }
    return { title: f.title, location: f.location, description: f.description, allDay: false, isImportant: f.isImportant, startsAt: new Date(`${f.date}T${f.startTime}`).toISOString(), endsAt: new Date(`${f.endDate || f.date}T${f.endTime}`).toISOString() };
  };
  const save = useMutation({ mutationFn: () => event ? patch(`/businesses/${event.businessId}/calendar/events/${event.id}`, synced ? { isImportant: f.isImportant } : body()) : post(`/businesses/${f.businessId}/calendar/events`, body()), onSuccess: onSaved });
  const remove = useMutation({ mutationFn: () => del(`/businesses/${event!.businessId}/calendar/events/${event!.id}`), onSuccess: onSaved });
  const locked = readOnly || synced;

  return (
    <Modal open onClose={onClose} title={event ? (synced ? "Calendar event" : "Edit event") : "New event"} footer={readOnly ? <Button variant="secondary" onClick={onClose}>Close</Button> : (
      <>
        {event && !synced && <Button variant="ghost" icon={Trash2} className="mr-auto text-danger" onClick={() => setConfirmDelete(true)}>Delete</Button>}
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="event-form" loading={save.isPending}>{event ? "Save" : "Add event"}</Button>
      </>
    )}>
      <form id="event-form" onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-3">
        {synced && (
          <Alert tone="neutral" title={`From ${event?.provider === "MICROSOFT" ? "Outlook" : "Google Calendar"} (${event?.emailAccount?.address})`} action={event?.htmlLink && <a href={event.htmlLink} target="_blank" rel="noopener noreferrer"><Button size="sm" variant="secondary" icon={ExternalLink}>Open</Button></a>}>
            Change or delete it in that calendar. You can still star it here to get a reminder.
          </Alert>
        )}
        {event?.business.isDemo && <DemoBadge />}
        {!event && writable.length > 1 && <Field label="Business"><Select value={f.businessId} onChange={(e) => setF({ ...f, businessId: e.target.value })}>{writable.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>}
        <Field label="Title"><Input required maxLength={300} value={f.title} disabled={locked} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. VAT return due" /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.allDay} disabled={locked} onChange={(e) => setF({ ...f, allDay: e.target.checked })} className="size-4 accent-[var(--accent)]" />All day</label>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Starts"><Input type="date" required value={f.date} disabled={locked} onChange={(e) => setF({ ...f, date: e.target.value, endDate: f.endDate < e.target.value ? e.target.value : f.endDate })} /></Field>
          <Field label="Ends"><Input type="date" required value={f.endDate} min={f.date} disabled={locked} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></Field>
          {!f.allDay && <>
            <Field label="Start time"><Input type="time" required value={f.startTime} disabled={locked} onChange={(e) => setF({ ...f, startTime: e.target.value })} /></Field>
            <Field label="End time"><Input type="time" required value={f.endTime} disabled={locked} onChange={(e) => setF({ ...f, endTime: e.target.value })} /></Field>
          </>}
        </div>
        <Field label="Location"><Input maxLength={300} value={f.location} disabled={locked} onChange={(e) => setF({ ...f, location: e.target.value })} /></Field>
        <Field label="Notes"><Textarea rows={3} maxLength={5000} value={f.description} disabled={locked} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={f.isImportant} disabled={readOnly} onChange={(e) => setF({ ...f, isImportant: e.target.checked })} className="mt-0.5 size-4 accent-[var(--accent)]" />
          <span>Important<span className="block text-xs text-muted">Owners and admins get a notification the day before.</span></span>
        </label>
        {event?.business && <p className="flex items-center gap-1.5 text-xs text-muted"><BusinessDot color={event.business.brandColor} />{event.business.name}{synced && <Badge>Read-only</Badge>}</p>}
        <ErrorText error={save.error ?? remove.error} />
        {confirmDelete && <Alert tone="danger" title="Delete this event?" action={<Button size="sm" variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>Delete</Button>} />}
      </form>
    </Modal>
  );
}
