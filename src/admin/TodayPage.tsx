import type { ReactNode } from "react";
import { AlertTriangle, CalendarClock, CalendarX, FileText, MessageCircle, RefreshCw, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { navigate } from "../router";
import type { Me } from "./AdminApp";
import { CandidatePanel } from "./CandidatePanel";
import { ErrorText, InterviewStatusPill, Pill, setPanelParam, useLoad } from "./ui";
import type { InterviewStatus } from "../../shared/labels";
import { BRAND } from "../../shared/brand";

interface IvRow {
  id: string;
  application_id: string;
  start_at: number;
  duration_min: number;
  mode: "online" | "onsite";
  location: string;
  status: InterviewStatus;
  sync_status: string;
  whatsapp_sent_at: number | null;
  name: string;
  job_title: string;
  interviewer_names: string | null;
}
interface AppRow {
  id: string;
  name: string;
  job_title: string;
  submitted_at: number;
}
interface Today {
  today: IvRow[];
  week_upcoming: number;
  upcoming?: IvRow[];
  whatsapp_pending?: IvRow[];
  reschedule?: IvRow[];
  sync_failed?: IvRow[];
  new_applications?: AppRow[];
  new_count?: number;
  whatsapp_replies?: { id: string; application_id: string; text: string; created_at: number; name: string; job_title: string }[];
  booking_notes?: { id: string; application_id: string; text: string; created_at: number; name: string; job_title: string }[];
  pending_access?: number;
}

const time = (ms: number) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: BRAND.timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms));
const day = (ms: number) =>
  new Intl.DateTimeFormat(BRAND.locale, { timeZone: BRAND.timeZone, month: "numeric", day: "numeric", weekday: "short" }).format(new Date(ms));
const ago = (ms: number) => {
  const h = Math.floor((Date.now() - ms) / 3600000);
  if (h < 1) return "Just now";
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
};

function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: BRAND.timeZone, hour: "numeric", hour12: false }).format(new Date()));
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function Stat({ n, label, tone, keep }: { n: number; label: string; tone?: "amber" | "red"; keep?: boolean }) {
  // Zero tiles are noise; only the main count stays when it is zero.
  if (n === 0 && !keep) return null;
  return (
    <div className="rounded-xl bg-muted/60 px-4 py-3">
      <p className={cn("text-2xl font-semibold tabular-nums", tone === "amber" && "text-warning", tone === "red" && "text-danger")}>{n}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

function Row({ active, onClick, lead, title, sub, tail }: { active: boolean; onClick: () => void; lead: ReactNode; title: string; sub: string; tail: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-3 rounded-xl border bg-background px-3 py-2.5 text-left transition-colors hover:border-foreground/20",
        active && "border-brand bg-brand-soft/60 hover:border-brand",
      )}
    >
      <span className="w-12 shrink-0 text-sm font-medium tabular-nums">{lead}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{title}</span>
        <span className="line-clamp-2 block text-xs text-muted-foreground">{sub}</span>
      </span>
      {tail}
    </button>
  );
}

function Block({ title, extra, children }: { title: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span className="font-medium uppercase tracking-wide">{title}</span>
        {extra}
      </div>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

export function TodayPage({ me, selected }: { me: Me; selected: string | null }) {
  const { data, error, reload } = useLoad<Today>("/api/admin/today");
  const staffView = me.role !== "interviewer";
  if (error) return <ErrorText error={error} />;
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;

  const syncFailed = data.sync_failed || [];
  const todo = [
    ...(data.reschedule || []).map((r) => ({ r, kind: "reschedule" as const })),
    ...(data.whatsapp_pending || []).map((r) => ({ r, kind: "whatsapp" as const })),
  ];
  const order = [...new Set([...data.today.map((r) => r.application_id), ...(data.upcoming || []).map((r) => r.application_id), ...todo.map((t) => t.r.application_id), ...syncFailed.map((r) => r.application_id), ...(data.new_applications || []).map((a) => a.id)])];
  const open = (id: string) => setPanelParam(id);
  const dateLabel = new Intl.DateTimeFormat(BRAND.locale, { timeZone: BRAND.timeZone, month: "long", day: "numeric", weekday: "long" }).format(new Date());
  const summary = staffView
    ? `Interviews today: ${data.today.length} · Unread applications: ${data.new_count || 0}`
    : `Your interviews today: ${data.today.length}`;

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">
            {greeting()}, {me.name}
          </h1>
          <p className="text-sm text-muted-foreground">
            {dateLabel} · {summary}
          </p>
        </div>
        <Button size="sm" variant="ghost" onClick={reload}>
          <RefreshCw /> Refresh
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat n={data.today.length} label="Today’s interviews" keep />
        <Stat n={data.week_upcoming} label="Interviews in the next 7 days" />
        {staffView && (
          <>
            <Stat n={data.new_count || 0} label="Unread applications" />
            <Stat n={(data.whatsapp_pending || []).length + (data.whatsapp_replies || []).length} label="WhatsApp to send or reply to" tone="amber" />
            <Stat n={(data.reschedule || []).length + (data.booking_notes || []).length} label="Asked for a new time" tone="amber" />
            <Stat n={(data.sync_failed || []).length} label="Calendar problems" tone="red" />
          </>
        )}
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
        <Block title="Today’s interviews" extra={<span>Next 7 days: {data.week_upcoming}</span>}>
          {data.today.length === 0 && <p className="rounded-xl border border-dashed px-3 py-4 text-sm text-muted-foreground">No interviews today.</p>}
          {data.today.map((r) => (
            <Row
              key={r.id}
              active={selected === r.application_id}
              onClick={() => open(r.application_id)}
              lead={time(r.start_at)}
              title={r.name}
              sub={`${r.job_title} · ${r.interviewer_names || "—"} · ${r.mode === "online" ? "Online" : `In person · ${r.location}`}`}
              tail={<InterviewStatusPill status={r.status} />}
            />
          ))}
          {(data.upcoming || []).length > 0 && (
            <>
              <p className="pt-2 text-xs font-medium text-muted-foreground">Coming up</p>
              {(data.upcoming || []).map((r) => (
                <Row
                  key={"up" + r.id}
                  active={selected === r.application_id}
                  onClick={() => open(r.application_id)}
                  lead={<span className="text-xs leading-tight">{day(r.start_at)}<br />{time(r.start_at)}</span>}
                  title={r.name}
                  sub={`${r.job_title} · ${r.interviewer_names || "—"}`}
                  tail={<InterviewStatusPill status={r.status} />}
                />
              ))}
            </>
          )}
        </Block>

        {staffView && (
          <div className="space-y-6">
            <Block title="Needs attention">
              {(data.pending_access || 0) > 0 && (
                <Row
                  active={false}
                  onClick={() => navigate("/admin/team")}
                  lead={<UserPlus className="size-4 text-brand" />}
                  title={`Pending access requests: ${data.pending_access}`}
                  sub="Open Team to approve or decline requests"
                  tail={<Pill tone="blue">Pending approval</Pill>}
                />
              )}
              {(data.whatsapp_replies || []).map((w) => (
                <Row
                  key={"wa" + w.id}
                  active={selected === w.application_id}
                  onClick={() => open(w.application_id)}
                  lead={<MessageCircle className="size-4 text-success" />}
                  title={w.name || "Unknown candidate"}
                  sub={`${ago(w.created_at)} · “${w.text.slice(0, 80)}”`}
                  tail={<Pill tone="amber">WhatsApp reply</Pill>}
                />
              ))}
              {(data.booking_notes || []).map((b) => (
                <Row
                  key={"bn" + b.id}
                  active={selected === b.application_id}
                  onClick={() => open(b.application_id)}
                  lead={<CalendarX className="size-4 text-warning" />}
                  title={b.name || "Unknown candidate"}
                  sub={`${ago(b.created_at)} · “${b.text.slice(0, 80)}”`}
                  tail={<Pill tone="amber">None of the times work</Pill>}
                />
              ))}
              {todo.length === 0 && !data.pending_access && !(data.whatsapp_replies || []).length && !(data.booking_notes || []).length && <p className="rounded-xl border border-dashed px-3 py-4 text-sm text-muted-foreground">Nothing needs your attention.</p>}
              {todo.map(({ r, kind }) => (
                <Row
                  key={kind + r.id}
                  active={selected === r.application_id}
                  onClick={() => open(r.application_id)}
                  lead={
                    kind === "whatsapp" ? <MessageCircle className="size-4 text-success" /> : <CalendarClock className="size-4 text-warning" />
                  }
                  title={r.name}
                  sub={
                    kind === "whatsapp"
                      ? `Interview ${day(r.start_at)} ${time(r.start_at)} · WhatsApp invitation not sent yet`
                      : `Candidate asked for a new time (was ${day(r.start_at)} ${time(r.start_at)})`
                  }
                  tail={<Pill tone="amber">{kind === "whatsapp" ? "Not sent" : "New time asked"}</Pill>}
                />
              ))}
            </Block>
            {syncFailed.length > 0 && (
              <Block title="Calendar problems">
                {syncFailed.map((r) => (
                  <Row
                    key={"sync" + r.id}
                    active={selected === r.application_id}
                    onClick={() => open(r.application_id)}
                    lead={<AlertTriangle className="size-4 text-danger" />}
                    title={r.name}
                    sub={`Interview ${day(r.start_at)} ${time(r.start_at)} · The calendar invite did not go out, so interviewers may not know. Open it and press “Retry”.`}
                    tail={<Pill tone="red">Invite failed</Pill>}
                  />
                ))}
              </Block>
            )}
            <Block
              title="Unread applications"
              extra={
                (data.new_count || 0) > 0 ? (
                  <button className="text-brand hover:underline" onClick={() => navigate("/admin/applications?status=new")}>
                    View all {data.new_count}
                  </button>
                ) : undefined
              }
            >
              {(data.new_applications || []).length === 0 && <p className="rounded-xl border border-dashed px-3 py-4 text-sm text-muted-foreground">No unread applications.</p>}
              {(data.new_applications || []).map((a) => (
                <Row
                  key={a.id}
                  active={selected === a.id}
                  onClick={() => open(a.id)}
                  lead={<FileText className="size-4 text-muted-foreground" />}
                  title={a.name}
                  sub={`${a.job_title} · ${ago(a.submitted_at)}`}
                  tail={<Pill tone="blue">New application</Pill>}
                />
              ))}
            </Block>
          </div>
        )}
      </div>
      <CandidatePanel id={selected} me={me} order={order} onChanged={reload} />
    </div>
  );
}
