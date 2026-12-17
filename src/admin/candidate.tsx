import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  CalendarPlus,
  Check,
  ChevronDown,
  Download,
  ExternalLink,
  Link2,
  FileText,
  Mail,
  MessageCircle,
  MoreHorizontal,
  Phone,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { ApiError, api, authHeaders } from "../api";
import { navigate } from "../router";
import {
  APPLICATION_STATUSES,
  APPLICATION_STATUS_LABELS,
  INTERVIEW_STATUS_LABELS,
  RECOMMENDATION_LABELS,
  type ApplicationStatus,
  type InterviewStatus,
} from "../../shared/labels";
import { formatMalaysiaShort, malaysiaInputToUtc, utcToMalaysiaInput } from "../../shared/time";
import { TEMPLATE_LABELS, messageValues, renderTemplate, waLink, waNumber, type TemplateKey } from "../../shared/whatsapp";
import type { Me } from "./AdminApp";
import { ApplicationInfo, PhoneScreen, type Screen } from "./ApplicationInfo";
import { AiSummary, type AiSummaryData } from "./AiSummary";
import { CandidateEmails, type MessageRow, type RejectionState } from "./CandidateEmails";
import { CandidateWhatsapp, type WaLine, type WaReplyWindow } from "./CandidateWhatsapp";
import { BookingDialog, BookingLinks, type BookingLink } from "./Booking";
import { MeetingSummary, type RecordingInfo } from "./MeetingSummary";
import { greetingName, type ApplicationDetails, type SavedAnswer } from "../../shared/form";
import { AppStatus, ErrorText, Field, InterviewStatusPill, Pill, selectClass, setPanelParam, useLoad } from "./ui";
import { BRAND } from "../../shared/brand";

interface Person {
  id: string;
  name: string;
  email: string;
}
export interface Interview {
  id: string;
  start_at: number;
  duration_min: number;
  mode: "online" | "onsite";
  location: string;
  meet_link: string;
  notes_for_interviewers: string;
  status: InterviewStatus;
  owner_staff_id: string;
  owner_name: string;
  sync_status: "pending" | "synced" | "failed";
  sync_message: string;
  whatsapp_sent_at: number | null;
  interviewers: Person[];
  recording?: RecordingInfo | null;
  feedback: {
    staff_id: string;
    name: string;
    recommendation: keyof typeof RECOMMENDATION_LABELS;
    comment: string;
    values_score: number | null;
    mindset: string;
    updated_at: number;
  }[];
}
export interface Detail {
  application: {
    id: string;
    candidate_id: string;
    name: string;
    email: string;
    phone: string;
    portfolio_url: string;
    note_from_candidate: string;
    job_title: string;
    job_title_en: string;
    job_kind: "job" | "talent_pool";
    job_id: string;
    lang: "zh" | "en";
    interests: string;
    resume_link: string;
    moved_from_title: string | null;
    status: ApplicationStatus;
    submitted_at: number;
    resume_filename: string;
    resume_type: string;
    portfolio_key: string;
    portfolio_filename: string;
    portfolio_type: string;
    portfolio_size: number;
    whatsapp_consent: number;
    whatsapp_opt_out: number;
    email_opt_out: number;
    details: ApplicationDetails;
    answers: SavedAnswer[];
    source: Record<string, string>;
    screen: Screen | null;
    ai_status: string | null;
    ai_summary: AiSummaryData | null;
    ai_updated_at: number | null;
    ai_enabled: boolean;
  };
  interviews: Interview[];
  notes?: { id: string; body: string; author: string; created_at: number }[];
  activity?: { action: string; detail: string; actor: string; created_at: number }[];
  other_applications?: { id: string; job_title: string; status: ApplicationStatus; submitted_at: number }[];
  templates?: Record<"zh" | "en", Record<TemplateKey, string>>;
  messages?: MessageRow[];
  whatsapp?: WaLine[];
  whatsapp_reply?: WaReplyWindow;
  rejection?: RejectionState;
  booking_links?: BookingLink[];
  phone_script?: string;
}
type StaffMember = Person & { role: string; active: number };

const ACTION_LABELS: Record<string, string> = {
  "application.submitted": "Application submitted",
  "application.status": "Status changed",
  "note.added": "Note added",
  "interview.scheduled": "Interview scheduled",
  "interview.rescheduled": "Rescheduled",
  "interview.updated": "Interview updated",
  "interview.cancelled": "Interview cancelled",
  "interview.status": "Interview status changed",
  "whatsapp.opened": "WhatsApp opened",
  "whatsapp.marked_sent": "WhatsApp marked as sent",
  "whatsapp.unmarked_sent": "WhatsApp marked as unsent",
  "feedback.saved": "Interview result recorded",
  "application.moved": "Application moved",
  "screen.saved": "Phone screen recorded",
  "booking.created": "Booking link created",
  "booking.booked": "Candidate chose an interview time",
  "booking.changed": "Candidate changed the interview time",
  "booking.note": "Candidate said none of the times work",
  "booking.cancelled": "Booking link stopped",
  "email.sent": "Email sent",
  "email.cancelled": "Email cancelled",
  "email.send_now": "Email sent manually",
  "candidate.email_opt_out": "Email preference changed",
  "recording.settings": "Recording setting changed",
  "recording.transcript_pasted": "Interview transcript summarised",
  "recording.retry": "Recording summary retried",
  "recording.deleted": "Interview summary deleted",
};

function describe(a: { action: string; detail: string }) {
  let d: Record<string, any> = {};
  try {
    d = a.detail ? JSON.parse(a.detail) : {};
  } catch {
    /* ignore */
  }
  const base = ACTION_LABELS[a.action] || a.action;
  if (a.action === "application.status")
    return `${base}: ${APPLICATION_STATUS_LABELS[d.from as ApplicationStatus] || d.from} → ${APPLICATION_STATUS_LABELS[d.to as ApplicationStatus] || d.to}${d.auto ? " (automatic)" : d.bulk ? " (several at once)" : ""}`;
  if (a.action === "interview.status") return `${base}: ${INTERVIEW_STATUS_LABELS[d.to as InterviewStatus] || d.to}`;
  if (a.action === "application.moved" && d.to_title) return `${base}: ${d.to_title}`;
  if (a.action === "whatsapp.opened") return `${base} (${TEMPLATE_LABELS[d.template as TemplateKey] || d.template})`;
  return base;
}

function Section({ title, action, children, className }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("space-y-3", className)}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The candidate view used both inside the side panel and as a full page. */
export function CandidateView({ id, me, variant, onChanged }: { id: string; me: Me; variant: "panel" | "page"; onChanged?: () => void }) {
  const { data, error, reload } = useLoad<Detail>(`/api/admin/applications/${id}`);
  const staff = useLoad<{ staff: StaffMember[] }>(me.role === "interviewer" ? null : "/api/admin/staff");
  const [scheduling, setScheduling] = useState<Interview | "new" | null>(null);
  const [booking, setBooking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [moving, setMoving] = useState(false);
  const canEdit = me.role === "admin";
  const refresh = () => {
    reload();
    onChanged?.();
  };
  // Opening a new application marks it "reviewing" on the server; let the list / Today page catch up once.
  const notified = useRef(false);
  useEffect(() => {
    if (data && !notified.current && canEdit) {
      notified.current = true;
      onChanged?.();
    }
  }, [data, canEdit, onChanged]);

  if (error) return <ErrorText error={error} />;
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const a = data.application;
  const waBlocked = a.whatsapp_opt_out ? "The candidate asked to stop WhatsApp messages" : !a.whatsapp_consent ? "The candidate has not agreed to WhatsApp contact" : "";

  const setStatus = async (status: ApplicationStatus, message = "Status updated") => {
    if (status === "rejected" && a.status !== "rejected") {
      const ok = confirm(
        `Mark ${a.name} as not hired (Rejected)?\n\nNo message goes to the candidate now. Any interview invitations or reminders still waiting are stopped.\n\nIf they had an interview, you can send the not-selected message afterwards with “Send not-selected message”.`,
      );
      if (!ok) return false;
    }
    if (status === "hired" && a.status !== "hired" && !confirm(`Mark ${a.name} as hired?`)) return false;
    try {
      await api(`/api/admin/applications/${id}`, { method: "PATCH", json: { status } });
      toast.success(message, status === "rejected" ? { description: "To tell the candidate, use “Send not-selected message” under “Emails and WhatsApp to the candidate”." } : undefined);
      refresh();
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      return false;
    }
  };
  const toggleEmailOptOut = async () => {
    try {
      await api(`/api/admin/candidates/${a.candidate_id}`, { method: "PATCH", json: { email_opt_out: !a.email_opt_out } });
      refresh();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const toggleOptOut = async () => {
    try {
      await api(`/api/admin/candidates/${a.candidate_id}`, { method: "PATCH", json: { whatsapp_opt_out: !a.whatsapp_opt_out } });
      refresh();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const active = data.interviews.filter((i) => i.status !== "cancelled");
  const resultInterviews = data.interviews.filter((i) => i.status !== "cancelled" || i.feedback.length > 0);
  const done = [
    Boolean(a.screen?.result),
    active.length > 0,
    active.length > 0 && active.every((i) => i.interviewers.length > 0 && i.interviewers.every((p) => i.feedback.some((f) => f.staff_id === p.id))),
  ];
  // The step to do now is the first open one after the furthest finished step.
  // An Interview booked without a phone screen means the phone screen was skipped, not that it is next.
  const furthest = done.lastIndexOf(true);
  const current = done.findIndex((d, n) => !d && n > furthest);
  const stepState = done.map((d, n): StepState => (d ? "done" : n === current ? "current" : n < furthest ? "skipped" : "waiting"));
  const interests = parseInterests(a.interests);
  const quick: ReactNode[] = [];
  if (canEdit) {
    if (["new", "reviewing"].includes(a.status))
      quick.push(
        <Button key="s" size="sm" onClick={() => setStatus("shortlisted", "Added to Shortlist")}>
          Shortlist
        </Button>,
      );
    if (["interviewed", "interview_scheduled"].includes(a.status))
      quick.push(
        <Button key="h" size="sm" variant="outline" onClick={() => setStatus("hired", "Marked as hired")}>
          Hire
        </Button>,
      );
    if (!["hired", "rejected", "withdrawn"].includes(a.status))
      quick.push(
        <Button key="r" size="sm" variant="outline" onClick={() => setStatus("rejected", "Marked as rejected")}>
          Reject
        </Button>,
      );
  }

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {variant === "page" ? <h1 className="text-2xl font-semibold tracking-tight">{a.name}</h1> : <h2 className="text-lg font-semibold tracking-tight">{a.name}</h2>}
            <p className="text-sm text-muted-foreground">
              {a.job_kind === "talent_pool" ? "Talent pool (general applications)" : a.job_title} · Applied on {formatMalaysiaShort(a.submitted_at)} · {a.lang === "zh" ? "Chinese" : "English"}
            </p>
            {a.moved_from_title && <p className="text-xs text-muted-foreground">Moved from {a.moved_from_title}</p>}
          </div>
          {/* Admins see the status in the menu below; showing it twice adds noise. */}
          {!canEdit && <AppStatus status={a.status} />}
        </div>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">Status</span>
              <select aria-label="Status" className={cn(selectClass, "h-8 w-auto")} value={a.status} onChange={(e) => setStatus(e.target.value as ApplicationStatus)}>
                {APPLICATION_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {APPLICATION_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
            </label>
            {quick}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="ghost" aria-label="More actions">
                  <MoreHorizontal /> More
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuItem onSelect={() => setMoving(true)}>{a.job_kind === "talent_pool" ? "Move to job…" : "Move to another job…"}</DropdownMenuItem>
                <DropdownMenuItem onSelect={toggleOptOut}>{a.whatsapp_opt_out ? "Resume WhatsApp contact" : "Candidate asked to stop WhatsApp contact"}</DropdownMenuItem>
                <DropdownMenuItem onSelect={toggleEmailOptOut}>{a.email_opt_out ? "Resume automatic emails" : "Candidate asked to stop emails"}</DropdownMenuItem>
                {variant === "panel" && <DropdownMenuItem onSelect={() => navigate(`/admin/applications/${a.id}`)}>Open full page</DropdownMenuItem>}
                {me.role === "admin" && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
                      <Trash2 /> Delete candidate records
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </header>

      <dl className="grid grid-cols-[132px_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Phone</dt>
        <dd className="flex flex-wrap items-center gap-2">
          <Phone className="size-3.5 text-muted-foreground" />
          <a className="text-brand hover:underline" href={`tel:${a.phone.replace(/[^\d+]/g, "")}`}>
            {a.phone}
          </a>
          {waBlocked ? (
            <Pill tone="amber">{waBlocked}</Pill>
          ) : (
            <a
              className="inline-flex min-h-8 items-center gap-1 rounded-md px-1.5 text-sm font-medium text-success-ink hover:bg-success-soft"
              href={`https://wa.me/${waNumber(a.phone)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              <MessageCircle className="size-3.5" /> WhatsApp
            </a>
          )}
        </dd>
        <dt className="text-muted-foreground">Email</dt>
        <dd className="flex min-w-0 items-center gap-2">
          <Mail className="size-3.5 shrink-0 text-muted-foreground" />
          <a className="truncate text-brand hover:underline" href={`mailto:${a.email}`}>
            {a.email}
          </a>
        </dd>
        {(a.portfolio_url || a.portfolio_key) && (
          <>
            <dt className="text-muted-foreground">Portfolio</dt>
            <dd className="min-w-0">
              {a.portfolio_key ? (
                <PortfolioFileLink id={a.id} filename={a.portfolio_filename} size={a.portfolio_size} />
              ) : (
                <a className="inline-flex max-w-full items-center gap-1 text-brand hover:underline" href={a.portfolio_url} target="_blank" rel="noopener noreferrer">
                  <span className="truncate">{a.portfolio_url}</span> <ExternalLink className="size-3 shrink-0" />
                </a>
              )}
            </dd>
          </>
        )}
        {interests && (interests.departments.length > 0 || interests.note) && (
          <>
            <dt className="text-muted-foreground">Areas of interest</dt>
            <dd className="flex flex-wrap items-center gap-1.5">
              {interests.departments.map((d) => (
                <Pill key={d} tone="blue">
                  {d}
                </Pill>
              ))}
              {interests.note && <span className="text-sm">{interests.note}</span>}
            </dd>
          </>
        )}
        {a.note_from_candidate && (
          <>
            <dt className="text-muted-foreground">Candidate’s message</dt>
            <dd className="whitespace-pre-line">{a.note_from_candidate}</dd>
          </>
        )}
      </dl>
      {data.other_applications && data.other_applications.length > 0 && (
        <div className="rounded-lg bg-brand-soft px-3 py-2 text-sm">
          Other applications from this candidate
          {data.other_applications.map((o) => (
            <button key={o.id} className="ml-1 font-medium text-brand hover:underline" onClick={() => navigate(`/admin/applications/${o.id}`)}>
              {o.job_title} ({APPLICATION_STATUS_LABELS[o.status]})
            </button>
          ))}
        </div>
      )}

      <Separator />
      <Section title="Application details">
        <ApplicationInfo details={a.details} answers={a.answers || []} source={a.source || {}} showPay={me.role !== "interviewer"} />
      </Section>

      <Separator />
      <ResumeSection key={a.id} id={a.id} type={a.resume_type} filename={a.resume_filename} link={a.resume_link} defaultOpen={variant === "page"} />

      <Separator />
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Hiring steps</h3>
        <Step n={1} title="Phone screen" who="HR calls the candidate and records the result." state={stepState[0]}>
          {canEdit ? (
            <PhoneScreen id={a.id} screen={a.screen} script={data.phone_script || ""} onSaved={reload} />
          ) : a.screen ? (
            <PhoneScreen id={a.id} screen={a.screen} script="" onSaved={reload} readOnly />
          ) : (
            <p className="text-sm text-muted-foreground">HR has not done the phone screen yet.</p>
          )}
        </Step>
        <Step
          n={2}
          title="Schedule the interview"
          who="HR books a time with the candidate and the interviewers. It goes into everyone's Google Calendar."
          state={stepState[1]}
          action={
            canEdit ? (
              <span className="flex flex-wrap gap-1">
                <Button size="sm" variant="outline" onClick={() => setBooking(true)}>
                  Send booking link
                </Button>
                <Button size="sm" variant={active.length ? "ghost" : "default"} onClick={() => setScheduling("new")}>
                  <CalendarPlus /> {active.length ? "Schedule another" : "Schedule interview"}
                </Button>
              </span>
            ) : undefined
          }
        >
          {data.booking_links && (
            <BookingLinks
              links={data.booking_links}
              canEdit={canEdit}
              phone={a.phone}
              lang={a.lang}
              name={a.name}
              job={a.lang === "en" ? a.job_title_en || a.job_title : a.job_title}
              waBlocked={waBlocked}
              onChanged={refresh}
            />
          )}
          {data.interviews.length === 0 ? (
            <p className="text-sm text-muted-foreground">No interviews scheduled yet.</p>
          ) : (
            data.interviews.map((i) => (
              <InterviewCard key={i.id} i={i} me={me} app={a} templates={data.templates} waBlocked={waBlocked} onChanged={refresh} onReschedule={() => setScheduling(i)} />
            ))
          )}
        </Step>
        <Step n={3} title="Interview results" who="Everyone on the interview fills in their result and values score." state={stepState[2]}>
          {resultInterviews.length === 0 ? (
            <p className="text-sm text-muted-foreground">Results can be filled in once an interview is scheduled.</p>
          ) : (
            resultInterviews.map((i) => <InterviewResults key={i.id} i={i} me={me} onChanged={refresh} />)
          )}
        </Step>
      </div>

      <Section title="AI summary">
        <AiSummary
          key={a.id}
          appId={a.id}
          status={a.ai_status}
          summary={a.ai_summary}
          updatedAt={a.ai_updated_at}
          enabled={a.ai_enabled}
          canRun={canEdit}
          onDone={reload}
        />
      </Section>

      {data.messages && (
        <Section title="Emails and WhatsApp to the candidate">
          <CandidateEmails applicationId={id} messages={data.messages} optedOut={Boolean(a.email_opt_out)} canEdit={canEdit} rejection={data.rejection} onChanged={reload} />
        </Section>
      )}

      {data.whatsapp && (data.whatsapp.length > 0 || Boolean(data.whatsapp_reply?.open_until)) && (
        <Section title="WhatsApp conversation">
          <CandidateWhatsapp applicationId={id} lines={data.whatsapp} canEdit={canEdit} reply={data.whatsapp_reply} onChanged={reload} />
        </Section>
      )}

      {data.notes && (
        <>
          <Separator />
          <Notes id={id} notes={data.notes} onAdded={reload} />
        </>
      )}

      {data.activity && (
        <>
          <Separator />
          <Section title="Activity log">
            <ol className="space-y-2 text-sm">
              {data.activity.map((x, n) => (
                <li key={n} className="flex flex-col">
                  <span>{describe(x)}</span>
                  <span className="text-xs text-muted-foreground">
                    {x.actor === "candidate" ? "Candidate" : x.actor} · {formatMalaysiaShort(x.created_at)}
                  </span>
                </li>
              ))}
            </ol>
          </Section>
        </>
      )}

      {scheduling && staff.data && (
        <InterviewDialog
          applicationId={id}
          me={me}
          existing={scheduling === "new" ? null : scheduling}
          staff={staff.data.staff.filter((s) => s.active)}
          onClose={() => setScheduling(null)}
          onSaved={(i) => {
            setScheduling(null);
            refresh();
            if (i.sync_status === "synced") toast.success("Added to the interviewers’ Google Calendar");
            else toast.warning("Interview saved. Calendar sync failed. See the interview card for details.");
          }}
        />
      )}
      {booking && staff.data && (
        <BookingDialog
          applicationId={a.id}
          me={me}
          staff={staff.data.staff.filter((s) => s.active)}
          phone={a.phone}
          lang={a.lang}
          name={a.name}
          job={a.lang === "en" ? a.job_title_en || a.job_title : a.job_title}
          waBlocked={waBlocked}
          onClose={() => setBooking(false)}
          onCreated={refresh}
        />
      )}
      {moving && (
        <MoveDialog
          applicationId={a.id}
          currentJobId={a.job_id}
          onClose={() => setMoving(false)}
          onMoved={() => {
            setMoving(false);
            toast.success("Application moved to the new job");
            refresh();
          }}
        />
      )}
      {deleting && (
        <DeleteDialog
          candidateId={a.candidate_id}
          name={a.name}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            onChanged?.();
            if (variant === "panel") setPanelParam(null);
            else navigate("/admin/applications");
          }}
        />
      )}
    </div>
  );
}

function parseInterests(raw: string): { departments: string[]; note: string } | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return { departments: Array.isArray(v.departments) ? v.departments.map(String) : [], note: typeof v.note === "string" ? v.note : "" };
  } catch {
    return null;
  }
}

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Portfolio uploaded as a file: fetched with the admin's login when clicked, then opened or saved. */
function PortfolioFileLink({ id, filename, size }: { id: string; filename: string; size: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function open() {
    setBusy(true);
    setError("");
    try {
      const r = await fetch(`/api/admin/applications/${id}/portfolio`, { headers: authHeaders(), credentials: "same-origin" });
      if (!r.ok) throw new Error("Could not load the portfolio file.");
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      if (blob.type === "application/pdf") {
        window.open(url, "_blank", "noopener");
      } else {
        const el = document.createElement("a");
        el.href = url;
        el.download = filename || "portfolio";
        el.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the portfolio file.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-x-2">
      <button type="button" onClick={open} disabled={busy} className="inline-flex max-w-full items-center gap-1 text-brand hover:underline disabled:opacity-60">
        <FileText className="size-3.5 shrink-0" />
        <span className="truncate">{filename || "Portfolio file"}</span>
      </button>
      <span className="text-xs text-muted-foreground">{Math.max(1, Math.round(size / 1024))} KB</span>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </span>
  );
}

function ResumeSection({ id, type, filename, link, defaultOpen }: { id: string; type: string; filename: string; link: string; defaultOpen: boolean }) {
  if (type === "link" || (!filename && link))
    return (
      <Section title="Resume">
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-muted/50"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Link2 className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{link}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1 text-xs text-brand">
            Google Drive <ExternalLink className="size-3" />
          </span>
        </a>
        <p className="text-xs text-muted-foreground">The candidate shared a Google Drive link. If it does not open, ask them on WhatsApp to give you access.</p>
      </Section>
    );
  return <FileResume id={id} type={type} filename={filename} defaultOpen={defaultOpen} />;
}

function FileResume({ id, type, filename, defaultOpen }: { id: string; type: string; filename: string; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [url, setUrl] = useState("");
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState("");
  const isPdf = type === "application/pdf";
  const isDocx = type === DOCX;
  useEffect(() => {
    let created = "";
    let cancelled = false;
    fetch(`/api/admin/applications/${id}/resume`, { headers: authHeaders(), credentials: "same-origin" })
      .then(async (r) => {
        if (!r.ok) throw new Error("Could not load the resume.");
        const b = await r.blob();
        if (cancelled) return;
        created = URL.createObjectURL(b);
        setBlob(b);
        setUrl(created);
      })
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [id]);
  // Word files: convert to HTML in the browser only when opened. The original file stays as uploaded.
  useEffect(() => {
    if (!open || !isDocx || !blob || html !== null) return;
    let cancelled = false;
    (async () => {
      try {
        const mod = await import("mammoth/mammoth.browser");
        const mammoth = mod.default ?? mod;
        const r = await mammoth.convertToHtml({ arrayBuffer: await blob.arrayBuffer() }, { ignoreEmptyParagraphs: true });
        if (!cancelled) setHtml(r.value || "<p>This document has no text to display.</p>");
      } catch {
        if (!cancelled) setError("Download this Word file to view it.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, isDocx, blob, html]);
  const canPreview = isPdf || isDocx;
  return (
    <Section
      title="Resume"
      action={
        url ? (
          <Button size="xs" variant="ghost" asChild>
            <a href={url} download={filename}>
              <Download /> Download original file
            </a>
          </Button>
        ) : undefined
      }
    >
      <ErrorText error={error} />
      <button
        type="button"
        className="flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted/50"
        onClick={() => setOpen((x) => !x)}
        aria-expanded={open}
      >
        <span className="flex min-w-0 items-center gap-2">
          <FileText className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{filename}</span>
        </span>
        <span className="flex items-center gap-1 text-xs text-brand">
          {canPreview ? (open ? "Hide preview" : "Show preview") : "Please download"}
          {canPreview && <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />}
        </span>
      </button>
      {open && isPdf && url && <iframe title="Resume preview" src={url} className="h-[70vh] min-h-[420px] w-full rounded-lg border" />}
      {open && isDocx && html !== null && (
        <>
          <p className="text-xs text-muted-foreground">The layout may look different in this preview. Download the Word file to see the original layout.</p>
          <iframe
            title="Resume preview"
            sandbox=""
            srcDoc={`<!doctype html><meta charset="utf-8"><style>body{font:14px/1.6 system-ui,-apple-system,"PingFang SC",sans-serif;color:#1f2937;margin:24px;max-width:760px}img{max-width:100%;height:auto}table{border-collapse:collapse}td,th{border:1px solid #e5e7eb;padding:4px 8px;vertical-align:top}h1,h2,h3{line-height:1.3}</style>${html}`}
            className="h-[70vh] min-h-[420px] w-full rounded-lg border bg-white"
          />
        </>
      )}
      {open && canPreview && ((isPdf && !url) || (isDocx && html === null)) && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
    </Section>
  );
}

function MoveDialog({ applicationId, currentJobId, onClose, onMoved }: { applicationId: string; currentJobId: string; onClose: () => void; onMoved: () => void }) {
  const jobs = useLoad<{ jobs: { id: string; title: string; kind: string; status: string }[] }>("/api/admin/jobs");
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const options = (jobs.data?.jobs || []).filter((j) => j.kind === "job" && j.id !== currentJobId && j.status !== "draft");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    try {
      await api(`/api/admin/applications/${applicationId}/move`, { method: "POST", json: { job_id: target } });
      onMoved();
    } catch (err) {
      setError(err as ApiError);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Move to job</DialogTitle>
          <DialogDescription>The application, notes and interviews will move together. The activity log will show the original job.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={submit}>
          <Field label="New job">
            <select className={selectClass} value={target} onChange={(e) => setTarget(e.target.value)} required>
              <option value="">Select a job…</option>
              {options.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title}
                  {j.status === "closed" ? " (closed)" : ""}
                </option>
              ))}
            </select>
          </Field>
          {jobs.data && options.length === 0 && <p className="text-sm text-muted-foreground">No other jobs available.</p>}
          <ErrorText error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={busy || !target}>Move application</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function InterviewCard({
  i,
  me,
  app,
  templates,
  waBlocked,
  onChanged,
  onReschedule,
}: {
  i: Interview;
  me: Me;
  app: Detail["application"];
  templates?: Record<"zh" | "en", Record<TemplateKey, string>>;
  waBlocked: string;
  onChanged: () => void;
  onReschedule: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [askSent, setAskSent] = useState(false);
  const [msgLang, setMsgLang] = useState<"zh" | "en">(app.lang === "zh" ? "zh" : "en");
  const canEdit = me.role === "admin";
  const cancelled = i.status === "cancelled";
  const assigned = i.interviewers.some((p) => p.id === me.id);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      if (ok) toast.success(ok);
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const keys: TemplateKey[] = cancelled ? ["cancel"] : ["invite", "reminder", "reschedule"];
  const link = (key: TemplateKey) =>
    templates
      ? waLink(
          app.phone,
          renderTemplate(
            templates[msgLang][key],
            messageValues(
              {
              candidate_name: greetingName(app.name, JSON.stringify(app.details || {})),
              hr_name: me.name,
              job_title: msgLang === "en" ? app.job_title_en || app.job_title : app.job_title,
              start_at: i.start_at,
              duration_min: i.duration_min,
              mode: i.mode,
              meet_link: i.meet_link,
              location: i.location,
              },
              msgLang,
            ),
          ),
        )
      : "#";
  const logClick = (key: TemplateKey) => {
    setAskSent(true);
    fetch(`/api/admin/interviews/${i.id}/whatsapp`, {
      method: "POST",
      keepalive: true,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ template: key }),
    }).catch(() => undefined);
  };
  // Do not invite the candidate until the interviewers' calendars have the event.
  const waitingForCalendar = !cancelled && (i.sync_status !== "synced" || (i.mode === "online" && !i.meet_link));

  return (
    <article className={cn("space-y-3 rounded-xl border p-3", cancelled && "bg-muted/40")}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-medium">{formatMalaysiaShort(i.start_at)}</p>
          <p className="text-xs text-muted-foreground">
            {i.duration_min} minutes · {i.mode === "online" ? "Online via Google Meet" : `In person at ${i.location}`}
          </p>
        </div>
        <InterviewStatusPill status={i.status} />
      </div>
      <div className="space-y-1 text-xs text-muted-foreground">
        {i.mode === "online" && i.meet_link && (
          <a href={i.meet_link} target="_blank" rel="noopener noreferrer" className="block truncate text-brand hover:underline">
            {i.meet_link}
          </a>
        )}
        <p>
          Interviewers: {i.interviewers.map((p) => p.name).join(", ")} · HR contact: {i.owner_name}
        </p>
        {i.notes_for_interviewers && <p className="whitespace-pre-line">Notes: {i.notes_for_interviewers}</p>}
      </div>

      {i.sync_status === "failed" && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning-ink">
          <span>{i.sync_message}</span>
          {canEdit && (
            <Button size="xs" variant="outline" disabled={busy} onClick={() => run(() => api(`/api/admin/interviews/${i.id}/retry`, { method: "POST" }), "Sync retried")}>
              <RefreshCw /> Retry
            </Button>
          )}
        </div>
      )}
      {i.sync_status === "pending" && <p className="text-xs text-muted-foreground">Syncing with Google Calendar…</p>}

      {canEdit && (
        <div className="space-y-2">
          {waBlocked ? (
            <p className="text-xs text-muted-foreground">WhatsApp: {waBlocked}</p>
          ) : waitingForCalendar ? (
            <p className="text-xs text-muted-foreground">Wait for calendar sync before sending the WhatsApp invitation so the interviewer has the event too.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex gap-0.5 rounded-md bg-muted p-0.5 text-xs" role="group" aria-label="Message language">
                  {(["zh", "en"] as const).map((l) => (
                    <button
                      key={l}
                      type="button"
                      aria-pressed={msgLang === l}
                      onClick={() => setMsgLang(l)}
                      className={cn("rounded px-2 py-1", msgLang === l ? "bg-background font-medium shadow-sm" : "text-muted-foreground")}
                      title={l === app.lang ? "Language used to apply" : undefined}
                    >
                      {l === "zh" ? "Chinese" : "English"}
                    </button>
                  ))}
                </div>
                {keys.map((k, n) => (
                  <Button
                    key={k}
                    size="sm"
                    variant={n === 0 && !i.whatsapp_sent_at ? "default" : "outline"}
                    className={n === 0 && !i.whatsapp_sent_at ? "bg-success hover:bg-success-ink" : ""}
                    asChild
                  >
                    <a href={link(k)} target="_blank" rel="noopener noreferrer" onClick={() => logClick(k)}>
                      <MessageCircle /> {TEMPLATE_LABELS[k]}
                    </a>
                  </Button>
                ))}
              </div>
              {i.owner_staff_id !== me.id && <p className="text-xs text-muted-foreground">HR contact: {i.owner_name}. This message will be sent from your WhatsApp account.</p>}
              {i.whatsapp_sent_at ? (
                <p className="text-xs text-success">
                  WhatsApp marked as sent ({formatMalaysiaShort(i.whatsapp_sent_at)})
                  <button className="ml-2 text-muted-foreground underline" onClick={() => run(() => api(`/api/admin/interviews/${i.id}/whatsapp-sent`, { method: "POST", json: { sent: false } }))}>
                    Mark as unsent
                  </button>
                </p>
              ) : (
                askSent && (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg bg-brand-soft px-3 py-2 text-xs">
                    <span>Have you sent the message? The tracker cannot check WhatsApp delivery.</span>
                    <Button size="xs" onClick={() => run(() => api(`/api/admin/interviews/${i.id}/whatsapp-sent`, { method: "POST", json: { sent: true } }), "Marked as sent")}>
                      Mark as sent
                    </Button>
                  </div>
                )
              )}
            </>
          )}
        </div>
      )}

      {canEdit && !cancelled && (
        <div className="flex flex-wrap items-center gap-2 border-t pt-3">
          <select
            aria-label="Interview status"
            className={cn(selectClass, "h-7 w-auto text-xs")}
            value={i.status}
            disabled={busy}
            onChange={(e) => run(() => api(`/api/admin/interviews/${i.id}/status`, { method: "POST", json: { status: e.target.value } }), "Updated")}
          >
            {(["scheduled", "confirmed", "reschedule_requested", "completed", "no_show"] as InterviewStatus[]).map((s) => (
              <option key={s} value={s}>
                {INTERVIEW_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          <Button size="sm" variant="outline" disabled={busy} onClick={onReschedule}>
            Reschedule / edit
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive"
            disabled={busy}
            onClick={() => {
              if (confirm("Cancel this interview and its calendar event? Send the candidate a WhatsApp message afterwards."))
                run(() => api(`/api/admin/interviews/${i.id}/cancel`, { method: "POST" }), "Cancelled");
            }}
          >
            Cancel
          </Button>
        </div>
      )}

    </article>
  );
}

/** Step 3 for one Interview: who has filled in a result, the average values score, and my own form. */
function InterviewResults({ i, me, onChanged }: { i: Interview; me: Me; onChanged: () => void }) {
  const cancelled = i.status === "cancelled";
  const assigned = i.interviewers.some((p) => p.id === me.id);
  const canEdit = me.role === "admin";
  const mine = i.feedback.find((f) => f.staff_id === me.id);
  const scored = i.feedback.filter((f) => f.values_score != null);
  const filled = new Set(i.feedback.map((f) => f.staff_id));
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <p className="text-xs font-semibold">
        Interview on {formatMalaysiaShort(i.start_at)}
        {scored.length > 0 && (
          <span className="ml-2 font-normal text-muted-foreground">
            Average values score: {(scored.reduce((n, f) => n + (f.values_score || 0), 0) / scored.length).toFixed(1)} / 10 ({scored.length} ratings)
          </span>
        )}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {i.interviewers.map((p) => (
          <Pill key={p.id} tone={filled.has(p.id) ? "green" : "amber"}>
            {filled.has(p.id) ? `✓ ${p.name}` : `${p.name} · waiting`}
          </Pill>
        ))}
      </div>
      {i.feedback
        .filter((f) => f.staff_id !== me.id)
        .map((f) => (
          <div key={f.staff_id} className="text-xs">
            <p>
              <span className="font-medium">{f.name}</span>: {RECOMMENDATION_LABELS[f.recommendation]}
              {f.values_score != null && <span> · Values score: {f.values_score}/10</span>}
              {f.comment && <span className="whitespace-pre-line text-muted-foreground"> — {f.comment}</span>}
            </p>
            {f.mindset && <p className="whitespace-pre-line text-muted-foreground">Mindset: {f.mindset}</p>}
          </div>
        ))}
      {!cancelled && (assigned || canEdit || me.role === "hod") && (i.recording || canEdit) && (
        <MeetingSummary interviewId={i.id} mode={i.mode} rec={i.recording || null} canEdit={canEdit} onChanged={onChanged} />
      )}
      {!cancelled && (assigned || canEdit) && <FeedbackForm interviewId={i.id} mine={mine} onSaved={onChanged} />}
    </div>
  );
}

type StepState = "done" | "current" | "waiting" | "skipped";
const STEP_PILL: Record<StepState, { text: string; tone: "green" | "blue" | "grey" }> = {
  done: { text: "Done", tone: "green" },
  current: { text: "To do", tone: "blue" },
  waiting: { text: "Waiting", tone: "grey" },
  skipped: { text: "Not done", tone: "grey" },
};

function Step({ n, title, who, state, action, children }: { n: number; title: string; who: string; state: StepState; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={cn("rounded-xl border p-4", state === "current" && "border-brand/60 bg-brand-soft/30")}>
      <div className="flex items-start gap-3">
        <span
          className={cn(
            "grid size-8 shrink-0 place-items-center rounded-full text-sm font-bold",
            state === "done" ? "bg-success text-white" : state === "current" ? "bg-brand text-white" : "bg-muted text-muted-foreground",
          )}
          aria-hidden
        >
          {state === "done" ? <Check className="size-4" /> : n}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">
              Step {n}: {title}
            </h3>
            <Pill tone={STEP_PILL[state].tone}>{STEP_PILL[state].text}</Pill>
            {action && <div className="ml-auto">{action}</div>}
          </div>
          <p className="text-xs text-muted-foreground">{who}</p>
        </div>
      </div>
      <div className="mt-3 space-y-3 sm:pl-11">{children}</div>
    </section>
  );
}

function FeedbackForm({ interviewId, mine, onSaved }: { interviewId: string; mine?: Interview["feedback"][number]; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  if (!open)
    return (
      <p className="text-xs">
        {mine && (
          <>
            My result: {RECOMMENDATION_LABELS[mine.recommendation]}
            {mine.values_score != null && <span> · Values score: {mine.values_score}/10</span>}
            {mine.comment && <span className="text-muted-foreground"> — {mine.comment}</span>}{" "}
          </>
        )}
        {mine ? (
          <button className="inline-flex min-h-8 items-center font-medium text-brand hover:underline" onClick={() => setOpen(true)}>
            Edit my result
          </button>
        ) : (
          <Button size="sm" className="mt-1" onClick={() => setOpen(true)}>
            Add my interview result
          </Button>
        )}
      </p>
    );
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const score = String(f.get("values_score") || "");
      await api(`/api/admin/interviews/${interviewId}/feedback`, {
        method: "PUT",
        json: { recommendation: f.get("recommendation"), comment: f.get("comment"), values_score: score ? Number(score) : null, mindset: f.get("mindset") },
      });
      setOpen(false);
      toast.success("Interview result saved");
      onSaved();
    } catch (err) {
      setError(err as ApiError);
    }
  };
  return (
    <form className="space-y-2" onSubmit={submit}>
      <div className="flex flex-wrap gap-3 text-sm">
        {(Object.keys(RECOMMENDATION_LABELS) as (keyof typeof RECOMMENDATION_LABELS)[]).map((k) => (
          <label key={k} className="flex items-center gap-1.5">
            <input type="radio" name="recommendation" value={k} defaultChecked={(mine?.recommendation || "undecided") === k} className="accent-primary" />
            {RECOMMENDATION_LABELS[k]}
          </label>
        ))}
      </div>
      <label className="flex items-center gap-2 text-sm">
        Values score
        <select name="values_score" defaultValue={mine?.values_score ?? ""} className={cn(selectClass, "h-8 w-24")}>
          <option value="">No score</option>
          {Array.from({ length: 10 }, (_, n) => n + 1).map((n) => (
            <option key={n} value={n}>
              {n} / 10
            </option>
          ))}
        </select>
      </label>
      <Textarea name="mindset" rows={2} defaultValue={mine?.mindset || ""} placeholder="Candidate’s mindset during the interview (optional)" maxLength={3000} aria-label="Candidate’s mindset" />
      <Textarea name="comment" rows={3} defaultValue={mine?.comment || ""} placeholder="Comments (optional)" maxLength={5000} aria-label="Comments" />
      <ErrorText error={error} />
      <div className="flex gap-2">
        <Button size="sm">Save</Button>
        <Button size="sm" type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Notes({ id, notes, onAdded }: { id: string; notes: NonNullable<Detail["notes"]>; onAdded: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try {
      await api(`/api/admin/applications/${id}/notes`, { method: "POST", json: { body: text } });
      setText("");
      onAdded();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="HR notes">
      <form className="space-y-2" onSubmit={add}>
        <Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a note. Interviewers cannot see it." aria-label="New note" maxLength={5000} />
        <Button size="sm" variant="outline" disabled={busy || !text.trim()}>
          Add note
        </Button>
      </form>
      <ul className="space-y-3">
        {notes.map((n) => (
          <li key={n.id} className="text-sm">
            <p className="whitespace-pre-line">{n.body}</p>
            <p className="text-xs text-muted-foreground">
              {n.author} · {formatMalaysiaShort(n.created_at)}
            </p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function InterviewDialog({
  applicationId,
  me,
  existing,
  staff,
  onClose,
  onSaved,
}: {
  applicationId: string;
  me: Me;
  existing: Interview | null;
  staff: StaffMember[];
  onClose: () => void;
  onSaved: (i: Interview) => void;
}) {
  const [start, setStart] = useState(existing ? utcToMalaysiaInput(existing.start_at) : "");
  const [mode, setMode] = useState<"online" | "onsite">(existing?.mode || "online");
  const [location, setLocation] = useState(existing?.location || "");
  const [duration, setDuration] = useState(existing?.duration_min || 60);
  // `staff` only contains active members; drop anyone deactivated since the interview was set up, or saving would fail.
  const activeIds = new Set(staff.map((s) => s.id));
  const [selected, setSelected] = useState<string[]>((existing?.interviewers.map((p) => p.id) || []).filter((x) => activeIds.has(x)));
  const owners = staff.filter((s) => s.role === "admin");
  const ownerIds = new Set(owners.map((o) => o.id));
  const [owner, setOwner] = useState(
    existing && ownerIds.has(existing.owner_staff_id) ? existing.owner_staff_id : ownerIds.has(me.id) ? me.id : owners[0]?.id || "",
  );
  const dropped = (existing?.interviewers || []).filter((p) => !activeIds.has(p.id));
  const [notes, setNotes] = useState(existing?.notes_for_interviewers || "");
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<{ interviewer: string; start_at: number; candidate: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const presets = [30, 45, 60, 90];

  const save = async (force = false) => {
    const startAt = malaysiaInputToUtc(start);
    if (!Number.isFinite(startAt)) return setError("Select a date and time.");
    if (!selected.length) return setError("Select at least one interviewer.");
    if (mode === "onsite" && location.trim().length < 3) return setError("Enter the address for the in-person interview.");
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ interview: Interview }>(existing ? `/api/admin/interviews/${existing.id}` : `/api/admin/applications/${applicationId}/interviews`, {
        method: existing ? "PATCH" : "POST",
        json: { start_at: startAt, duration_min: duration, mode, location, interviewer_ids: selected, owner_staff_id: owner, notes_for_interviewers: notes, force },
      });
      onSaved(r.interview);
    } catch (err) {
      const x = err as ApiError;
      if (x.code === "SCHEDULE_CONFLICT") setConflicts(x.extra.conflicts || []);
      else setError(x.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{existing ? "Reschedule or edit interview" : "Schedule interview"}</DialogTitle>
          <DialogDescription>
            The candidate also gets their own Google Calendar invitation (time, format and link or address only; switch off in Settings). Reschedule here: changes made in
            Google Calendar will not appear in the tracker.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save(false);
          }}
          onChange={() => setConflicts(null)}
        >
          <Field label={`Start date and time (${BRAND.timeZoneLabel.en})`}>
            <Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} required />
          </Field>
          <Field label="Duration" group>
            <div className="flex flex-wrap gap-2">
              {presets.map((p) => (
                <Button key={p} type="button" size="sm" variant={duration === p ? "default" : "outline"} onClick={() => setDuration(p)}>
                  {p} minutes
                </Button>
              ))}
              <Input
                type="number"
                min={10}
                max={480}
                className="w-24"
                aria-label="Custom duration (minutes)"
                value={presets.includes(duration) ? "" : duration}
                placeholder="Custom"
                onChange={(e) => setDuration(Number(e.target.value) || 60)}
              />
            </div>
          </Field>
          <Field label="Format" group>
            <div className="grid grid-cols-2 gap-2">
              {(["online", "onsite"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={cn("rounded-lg border px-3 py-2 text-left text-sm", mode === m ? "border-brand bg-brand-soft" : "hover:bg-muted/50")}
                >
                  <span className="font-medium">{m === "online" ? "Online" : "In person"}</span>
                  <span className="block text-xs font-normal text-muted-foreground">{m === "online" ? "Create a Google Meet link automatically" : "Address required"}</span>
                </button>
              ))}
            </div>
          </Field>
          {mode === "onsite" && (
            <Field label="Address">
              <Input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={300} placeholder={`${BRAND.name}, Level 3`} />
            </Field>
          )}
          <Field label="Interviewers" hint={dropped.length ? `${dropped.map((p) => p.name).join(", ")} removed from the interviewer list (inactive)` : "Will receive a Google Calendar invitation"} group>
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border p-2">
              {staff.map((s) => (
                <label key={s.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 font-normal hover:bg-muted/50">
                  <Checkbox checked={selected.includes(s.id)} onCheckedChange={(c) => setSelected((x) => (c ? [...x, s.id] : x.filter((y) => y !== s.id)))} />
                  <span>{s.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{s.email}</span>
                </label>
              ))}
            </div>
          </Field>
          <Field label="HR contact" hint="Handles WhatsApp replies from the candidate">
            <select className={selectClass} value={owner} onChange={(e) => setOwner(e.target.value)}>
              {owners.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Notes for interviewers (optional, included in the calendar event)">
            <Textarea rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <ErrorText error={error} />
          {conflicts && (
            <div className="space-y-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning-ink">
              <p className="font-medium">Scheduling conflict</p>
              {conflicts.map((c, n) => (
                <p key={n}>
                  {c.interviewer} at {formatMalaysiaShort(c.start_at)} already has an interview with {c.candidate}
                </p>
              ))}
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => save(true)}>
                Schedule anyway
              </Button>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={busy}>{busy ? "Saving…" : existing ? "Save and update calendar" : "Schedule and add to calendar"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({ candidateId, name, onClose, onDeleted }: { candidateId: string; name: string; onClose: () => void; onDeleted: () => void }) {
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const del = async (force: boolean) => {
    setBusy(true);
    try {
      await api(`/api/admin/candidates/${candidateId}${force ? "?force=1" : ""}`, { method: "DELETE" });
      toast.success("Deleted");
      onDeleted();
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete candidate records</DialogTitle>
          <DialogDescription>
            This will permanently delete all records for {name}, including applications, notes, interviews, results, uploaded interview recordings, AI summaries and resumes (including backup copies). Any remaining calendar events will be cancelled. You cannot undo this. Old records in daily database backups expire within 30 days. Google Meet recordings (if any) stay in the Google Drive of the account that hosted the Meet: delete those there yourself.
          </DialogDescription>
        </DialogHeader>
        <Field label="Enter the candidate’s name to confirm">
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} />
        </Field>
        <ErrorText error={error} />
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {error?.code === "CALENDAR_CANCEL_FAILED" && (
            <Button variant="outline" disabled={busy} onClick={() => del(true)}>
              Delete anyway
            </Button>
          )}
          <Button variant="destructive" disabled={busy || typed.trim() !== name.trim()} onClick={() => del(false)}>
            Delete permanently
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
