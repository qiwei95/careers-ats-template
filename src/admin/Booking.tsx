// let the candidate pick the Interview time. Dialog to create a link, the links on the applicant page,
// and the Settings card.

import { useState, type ReactNode } from "react";
import { CalendarClock, Copy, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { ApiError, api } from "../api";
import { formatMalaysiaShort } from "../../shared/time";
import { waLink } from "../../shared/whatsapp";
import type { Me } from "./AdminApp";
import { ErrorText, Field, Notice, Pill, selectClass } from "./ui";
import { BRAND } from "../../shared/brand";

export interface BookingLink {
  id: string;
  status: "open" | "booked" | "expired" | "cancelled";
  url: string;
  mode: "online" | "onsite";
  duration_min: number;
  interview_id: string | null;
  reschedule_count: number;
  candidate_note: string;
  candidate_note_at: number | null;
  note_handled_at?: number | null;
  note_handled_by?: string;
  expires_at: number;
  created_at: number;
  booked_at: number | null;
}
interface StaffMember {
  id: string;
  name: string;
  email: string;
  role: string;
}

function waText(lang: "zh" | "en", name: string, job: string, url: string) {
  return lang === "zh"
    ? `${name} 你好，我是 ${BRAND.name} 的招聘团队。想邀请你来面试「${job}」这个岗位。\n\n请在这里选一个你方便的时间：\n${url}\n\n谢谢！`
    : `Hi ${name}, this is the ${BRAND.name} recruitment team. We'd like to invite you to an interview for the ${job} position.\n\nPlease choose a time that suits you here:\n${url}\n\nThank you!`;
}

function ShareButtons({ url, phone, lang, name, job, waBlocked }: { url: string; phone: string; lang: "zh" | "en"; name: string; job: string; waBlocked: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => navigator.clipboard.writeText(url).then(() => toast.success("Link copied"), () => toast.error("Could not copy. Select the link and copy it."))}
      >
        <Copy /> Copy link
      </Button>
      {waBlocked ? (
        <span className="self-center text-xs text-muted-foreground">{waBlocked}</span>
      ) : (
        <Button asChild size="sm" variant="outline">
          <a href={waLink(phone, waText(lang, name, job, url))} target="_blank" rel="noopener noreferrer">
            <MessageCircle /> Send on WhatsApp
          </a>
        </Button>
      )}
    </div>
  );
}

const STATUS: Record<BookingLink["status"], { text: string; tone: "green" | "blue" | "grey" | "amber" }> = {
  open: { text: "Waiting for the candidate", tone: "blue" },
  booked: { text: "Time chosen", tone: "green" },
  expired: { text: "Expired", tone: "amber" },
  cancelled: { text: "Cancelled", tone: "grey" },
};

export function BookingLinks({
  links,
  canEdit,
  phone,
  lang,
  name,
  job,
  waBlocked,
  onChanged,
}: {
  links: BookingLink[];
  canEdit: boolean;
  phone: string;
  lang: "zh" | "en";
  name: string;
  job: string;
  waBlocked: string;
  onChanged: () => void;
}) {
  const shown = links.filter((l) => l.status !== "cancelled" || l.candidate_note).slice(0, 3);
  if (!shown.length) return null;
  const markHandled = async (id: string) => {
    try {
      await api(`/api/admin/booking-links/${id}/note-handled`, { method: "POST" });
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const cancel = async (id: string) => {
    if (!confirm("Stop this link? The candidate will no longer be able to choose a time with it.")) return;
    try {
      await api(`/api/admin/booking-links/${id}/cancel`, { method: "POST" });
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return (
    <div className="space-y-2">
      {shown.map((l) => (
        <div key={l.id} className="space-y-2 rounded-lg border border-dashed p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <CalendarClock className="size-4 text-muted-foreground" />
            <span className="font-medium">Booking link</span>
            <Pill tone={STATUS[l.status].tone}>{STATUS[l.status].text}</Pill>
            <span className="text-xs text-muted-foreground">
              {l.status === "open" ? `Works until ${formatMalaysiaShort(l.expires_at)}` : l.booked_at ? `Chosen ${formatMalaysiaShort(l.booked_at)}` : `Created ${formatMalaysiaShort(l.created_at)}`}
              {l.reschedule_count > 0 && ` · changed by the candidate`}
            </span>
            {canEdit && l.status === "open" && (
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => cancel(l.id)}>
                Stop link
              </Button>
            )}
          </div>
          {l.candidate_note && (
            <Notice tone={l.note_handled_at ? "info" : "warning"}>
              None of the times work. Candidate wrote{l.candidate_note_at ? ` (${formatMalaysiaShort(l.candidate_note_at)})` : ""}: “{l.candidate_note}”
              {l.note_handled_at ? (
                <span className="block pt-1">Handled{l.note_handled_by ? ` by ${l.note_handled_by.split("@")[0]}` : ""} · {formatMalaysiaShort(l.note_handled_at)}</span>
              ) : (
                canEdit && (
                  <span className="block pt-1">
                    Reply to them (WhatsApp or a new link). Sending a new link or booking an interview marks this handled.{" "}
                    <button type="button" className="font-semibold underline" onClick={() => markHandled(l.id)}>
                      Mark as handled
                    </button>
                  </span>
                )
              )}
            </Notice>
          )}
          {canEdit && (l.status === "open" || l.status === "booked") && l.url && (
            <ShareButtons url={l.url} phone={phone} lang={lang} name={name} job={job} waBlocked={waBlocked} />
          )}
        </div>
      ))}
    </div>
  );
}

export function BookingDialog({
  applicationId,
  me,
  staff,
  phone,
  lang,
  name,
  job,
  waBlocked,
  onClose,
  onCreated,
}: {
  applicationId: string;
  me: Me;
  staff: StaffMember[];
  phone: string;
  lang: "zh" | "en";
  name: string;
  job: string;
  waBlocked: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const owners = staff.filter((s) => s.role === "admin");
  const [selected, setSelected] = useState<string[]>([]);
  const [owner, setOwner] = useState(owners.some((o) => o.id === me.id) ? me.id : owners[0]?.id || "");
  const [mode, setMode] = useState<"online" | "onsite">("online");
  const [location, setLocation] = useState("");
  const [duration, setDuration] = useState(60);
  const [notes, setNotes] = useState("");
  const [email, setEmail] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [made, setMade] = useState<{ url: string; slots: number; emailed: boolean } | null>(null);

  const create = async () => {
    if (!selected.length) return setError(new ApiError(400, "VALIDATION", "Select at least one interviewer."));
    if (mode === "onsite" && location.trim().length < 3) return setError(new ApiError(400, "VALIDATION", "Enter the address for the in-person interview."));
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ url: string; slots: number; emailed: boolean }>(`/api/admin/applications/${applicationId}/booking-links`, {
        method: "POST",
        json: { interviewer_ids: selected, owner_staff_id: owner, mode, location, duration_min: duration, notes_for_interviewers: notes, email_candidate: email },
      });
      setMade(r);
      onCreated();
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Let the candidate choose the time</DialogTitle>
          <DialogDescription>
            The candidate gets a private link showing only times when every interviewer you pick is free (working hours from Settings). Their choice is booked like a normal
            Interview: calendar, Meet link and emails.
          </DialogDescription>
        </DialogHeader>
        {made ? (
          <div className="space-y-3 text-sm">
            <Notice tone="success" size="sm">
              Link ready. {made.slots} free time{made.slots === 1 ? "" : "s"} to choose from right now.
              {made.emailed && " It is also being emailed to the candidate from the HR mailbox."}
            </Notice>
            {made.slots === 0 && <ErrorText error="No free times in the next days: check the interviewers' calendars or the hours in Settings, or schedule the interview yourself." />}
            <Input readOnly value={made.url} onFocus={(e) => e.currentTarget.select()} />
            <ShareButtons url={made.url} phone={phone} lang={lang} name={name} job={job} waBlocked={waBlocked} />
            <DialogFooter>
              <Button onClick={onClose}>Done</Button>
            </DialogFooter>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              create();
            }}
          >
            <Field label="Interviewers" hint="Only times when all of them are free are shown" group>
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
            <Field label="Duration" group>
              <div className="flex flex-wrap gap-2">
                {[30, 45, 60, 90].map((p) => (
                  <Button key={p} type="button" size="sm" variant={duration === p ? "default" : "outline"} onClick={() => setDuration(p)}>
                    {p} minutes
                  </Button>
                ))}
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
                    <span className="block text-xs font-normal text-muted-foreground">{m === "online" ? "Google Meet link created" : "Address required"}</span>
                  </button>
                ))}
              </div>
            </Field>
            {mode === "onsite" && (
              <Field label="Address">
                <Input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={300} placeholder={`${BRAND.name}, Level 3`} />
              </Field>
            )}
            <Field label="HR contact">
              <select className={selectClass} value={owner} onChange={(e) => setOwner(e.target.value)}>
                {owners.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Notes for interviewers (optional, in their calendar event only)">
              <Textarea rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 size-4" checked={email} onChange={(e) => setEmail(e.target.checked)} />
              <span>
                Also email the link to the candidate
                <span className="block text-xs text-muted-foreground">From the HR mailbox, in the language they applied in. Needs the mailbox connected in Settings.</span>
              </span>
            </label>
            {error && <ErrorText error={error.message} />}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button disabled={busy}>{busy ? "Checking calendars…" : "Create link"}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Settings

export interface BookingInfo {
  days: number[];
  start: string;
  end: string;
  step_min: 15 | 30 | 60;
  min_notice_hours: number;
  link_days: number;
  window_days: number;
  max_reschedules: number;
  closed_dates: string[];
  candidate_invites: boolean;
  calendar_ready: boolean;
}

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function BookingSettingsCard({ info, card, onChanged }: { info: BookingInfo; card: (p: { title: string; description?: ReactNode; children: ReactNode }) => ReactNode; onChanged: () => void }) {
  const [f, setF] = useState({ ...info, closed: info.closed_dates.join("\n") });
  const [busy, setBusy] = useState(false);
  const num = (k: "min_notice_hours" | "link_days" | "window_days" | "max_reschedules") => (
    <Input type="number" min={0} value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: Number(e.target.value) }))} className="w-24" />
  );
  const save = async () => {
    setBusy(true);
    try {
      const closed = f.closed
        .split(/[\s,]+/)
        .map((x) => x.trim())
        .filter(Boolean);
      await api("/api/admin/settings/booking", {
        method: "PUT",
        json: {
          days: f.days,
          start: f.start,
          end: f.end,
          step_min: f.step_min,
          min_notice_hours: f.min_notice_hours,
          link_days: f.link_days,
          window_days: f.window_days,
          max_reschedules: f.max_reschedules,
          closed_dates: closed,
          candidate_invites: f.candidate_invites,
        },
      });
      toast.success("Booking settings saved");
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return card({
    title: "Interview booking by candidates",
    description: `Used by “Send booking link” on the applicant page. Times are ${BRAND.timeZoneLabel.en}.`,
    children: (
      <>
        {!info.calendar_ready && (
          <ErrorText error="Google Calendar must be reconnected once (Google Calendar → Reconnect) so the tracker can check when interviewers are free." />
        )}
        <Field label="Days" group>
          <div className="flex flex-wrap gap-1.5">
            {DAY_NAMES.map((d, n) => {
              const v = n + 1;
              const on = f.days.includes(v);
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => setF((x) => ({ ...x, days: on ? x.days.filter((y) => y !== v) : [...x.days, v].sort() }))}
                  className={cn("rounded-md border px-2.5 py-1 text-xs font-medium", on ? "border-brand bg-brand-soft text-brand" : "text-muted-foreground")}
                >
                  {d}
                </button>
              );
            })}
          </div>
        </Field>
        <div className="flex flex-wrap gap-3">
          <Field label="From">
            <Input type="time" value={f.start} onChange={(e) => setF((x) => ({ ...x, start: e.target.value }))} className="w-32" />
          </Field>
          <Field label="Until (Interview ends by)">
            <Input type="time" value={f.end} onChange={(e) => setF((x) => ({ ...x, end: e.target.value }))} className="w-32" />
          </Field>
          <Field label="Start times every">
            <select className={selectClass} value={f.step_min} onChange={(e) => setF((x) => ({ ...x, step_min: Number(e.target.value) as 15 | 30 | 60 }))}>
              <option value={15}>15 minutes</option>
              <option value={30}>30 minutes</option>
              <option value={60}>60 minutes</option>
            </select>
          </Field>
        </div>
        <div className="flex flex-wrap gap-3">
          <Field label="Hours of notice">{num("min_notice_hours")}</Field>
          <Field label="Link works for (days)">{num("link_days")}</Field>
          <Field label="Show times up to (days ahead)">{num("window_days")}</Field>
          <Field label="Changes allowed">{num("max_reschedules")}</Field>
        </div>
        <Field label="Closed dates (public holidays, events)" hint="One date per line, like 2026-12-25. No times are offered on these days.">
          <Textarea rows={3} value={f.closed} onChange={(e) => setF((x) => ({ ...x, closed: e.target.value }))} placeholder="2026-12-25" />
        </Field>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5 size-4" checked={f.candidate_invites} onChange={(e) => setF((x) => ({ ...x, candidate_invites: e.target.checked }))} />
          <span>
            Send the candidate a Google Calendar invitation for every interview
            <span className="block text-xs text-muted-foreground">A separate invitation with only the time, format and link or address. Interviewer names, notes and the admin link are not included.</span>
          </span>
        </label>
        <Button onClick={save} disabled={busy || !f.days.length}>
          Save booking settings
        </Button>
      </>
    ),
  });
}
