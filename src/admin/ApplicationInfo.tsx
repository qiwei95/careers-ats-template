// Admin: the candidate's form answers, the ad source, and HR's phone screen.

import { useState, type FormEvent, type ReactNode } from "react";
import { ChevronDown, PhoneCall } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { ApiError, api } from "../api";
import {
  AFTER_INTERN,
  AGE_RANGES,
  EMPLOYMENT_STATUS,
  HEARD_FROM,
  PT_DAYS,
  PT_SLOTS,
  START_WHEN,
  STATES,
  adminAnswerText,
  optionLabel,
  trackLabel,
  type ApplicationDetails,
  type Option,
  type SavedAnswer,
} from "../../shared/form";
import { formatMalaysiaShort } from "../../shared/time";
import { ErrorText, Pill } from "./ui";
import { BRAND } from "../../shared/brand";

export interface Screen {
  expected_salary: number | null;
  start_when: string;
  reason_leaving: string;
  their_questions: string;
  result: "" | "pass" | "hold" | "fail";
  summary: string;
  by?: string;
  at?: number;
}

export const SCREEN_RESULTS = { pass: "Pass", hold: "On hold", fail: "Fail" } as const;
const RESULT_TONE = { pass: "green", hold: "amber", fail: "grey" } as const;

const many = (list: Option[], v?: string[]) => (v || []).map((x) => optionLabel(list, x, "en")).join(", ");
const rm = (n: number | null | undefined, unit: string) => (n || n === 0 ? `${BRAND.currency} ${n.toLocaleString(BRAND.locale)} / ${unit}` : "");

/** A short label for where the candidate came from: the ad if we have it, else what they told us. */
export function sourceLabel(source: Record<string, string> | undefined, heard?: string[]) {
  const s = source || {};
  if (s.utm_source || s.utm_campaign)
    return [s.utm_source, s.utm_campaign, s.utm_content].filter(Boolean).join(" · ");
  if (heard?.length) return many(HEARD_FROM, heard);
  return s.ref || "";
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  if (children === "" || children === null || children === undefined) return null;
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words whitespace-pre-line">{children}</dd>
    </>
  );
}

export function ApplicationInfo({
  details,
  answers,
  source,
  showPay,
}: {
  details: ApplicationDetails;
  answers: SavedAnswer[];
  source: Record<string, string>;
  showPay: boolean;
}) {
  const d = details || {};
  const hasAny = Object.keys(d).length > 0 || answers.length > 0;
  if (!hasAny)
    return <p className="text-sm text-muted-foreground">These details were not collected on the old application form.</p>;
  const ad = [source.utm_source, source.utm_medium, source.utm_campaign, source.utm_term, source.utm_content].filter(Boolean).join(" · ");
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-[132px_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
        <Row label="Employment type">{d.track ? trackLabel(d.track, "en") : ""}</Row>
        <Row label="Preferred name">{d.preferred_name}</Row>
        <Row label="Age">{optionLabel(AGE_RANGES, d.age_range, "en")}</Row>
        <Row label="Location">{[optionLabel(STATES, d.state, "en"), d.area].filter(Boolean).join(" · ")}</Row>
        <Row label="Employment status">{optionLabel(EMPLOYMENT_STATUS, d.employment_status, "en")}</Row>
        <Row label="Earliest start date">{optionLabel(START_WHEN, d.start_when, "en")}</Row>
        {showPay && <Row label="Expected monthly salary">{rm(d.salary_monthly, "month")}</Row>}
        {showPay && <Row label="Expected hourly pay">{rm(d.salary_hourly, "hour")}</Row>}
        <Row label="Part-time days per week">{optionLabel(PT_DAYS, d.pt_days, "en")}</Row>
        <Row label="Part-time availability">{many(PT_SLOTS, d.pt_slots)}</Row>
        <Row label="School">{d.school}</Row>
        <Row label="Course">{d.course}</Row>
        <Row label="Internship dates">{d.intern_start ? `${d.intern_start} → ${d.intern_end || "?"}` : ""}</Row>
        <Row label="Plans after internship">{optionLabel(AFTER_INTERN, d.after_intern, "en")}</Row>
        <Row label="How they heard about us">{many(HEARD_FROM, d.heard_from)}</Row>
        <Row label="Referred by">{d.referred_by}</Row>
        <Row label="Ad source">{ad}</Row>
      </dl>
      {d.why_join && (
        <div className="rounded-lg bg-muted/50 px-3 py-2 text-sm">
          <p className="text-xs font-semibold text-muted-foreground">Why they want to join {BRAND.shortName}</p>
          <p className="mt-1 whitespace-pre-line">{d.why_join}</p>
        </div>
      )}
      {answers.map((x) => (
        <div key={x.id} className="rounded-lg bg-muted/50 px-3 py-2 text-sm">
          <p className="text-xs font-semibold text-muted-foreground">{x.label}</p>
          <p className="mt-1 whitespace-pre-line">{adminAnswerText(x)}</p>
        </div>
      ))}
    </div>
  );
}

export function PhoneScreen({ id, screen, script, onSaved, readOnly = false }: { id: string; screen: Screen | null; script: string; onSaved: () => void; readOnly?: boolean }) {
  const [open, setOpen] = useState(false);
  const [showScript, setShowScript] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const salary = String(f.get("expected_salary") || "").replace(/[,\s]/g, "");
    setBusy(true);
    setError(null);
    try {
      await api(`/api/admin/applications/${id}/screen`, {
        method: "PUT",
        json: {
          expected_salary: salary ? Math.round(Number(salary)) : null,
          start_when: f.get("start_when"),
          reason_leaving: f.get("reason_leaving"),
          their_questions: f.get("their_questions"),
          result: f.get("result") || "",
          summary: f.get("summary"),
        },
      });
      toast.success("Phone screen saved");
      setOpen(false);
      onSaved();
    } catch (err) {
      setError(err as ApiError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {script && (
        <div className="rounded-lg border">
          <button
            type="button"
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium"
            aria-expanded={showScript}
            onClick={() => setShowScript((v) => !v)}
          >
            <PhoneCall className="size-4 text-muted-foreground" /> Phone screen script
            <ChevronDown className={cn("ml-auto size-4 transition-transform", showScript && "rotate-180")} />
          </button>
          {showScript && <p className="border-t px-3 py-2 text-sm whitespace-pre-line">{script}</p>}
        </div>
      )}

      {!open && screen && (
        <dl className="grid grid-cols-[132px_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Result</dt>
          <dd className="flex flex-wrap items-center gap-2">
            {screen.result ? <Pill tone={RESULT_TONE[screen.result]}>{SCREEN_RESULTS[screen.result]}</Pill> : "—"}
            {screen.by && (
              <span className="text-xs text-muted-foreground">
                {screen.by} · {screen.at ? formatMalaysiaShort(screen.at) : ""}
              </span>
            )}
          </dd>
          <Row label="Confirmed salary">{rm(screen.expected_salary, "month")}</Row>
          <Row label="Earliest start date">{screen.start_when}</Row>
          <Row label="Reason for leaving">{screen.reason_leaving}</Row>
          <Row label="Candidate’s questions">{screen.their_questions}</Row>
          <Row label="Summary">{screen.summary}</Row>
        </dl>
      )}
      {!open && !readOnly && (
        <Button size="sm" variant={screen ? "outline" : "default"} onClick={() => setOpen(true)}>
          <PhoneCall /> {screen ? "Edit phone screen" : "Add phone screen"}
        </Button>
      )}

      {open && (
        <form className="space-y-3 rounded-lg border p-3" onSubmit={submit}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Confirmed expected monthly salary ({BRAND.currency})
              <Input name="expected_salary" type="number" min={0} max={100000} inputMode="numeric" defaultValue={screen?.expected_salary ?? ""} />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Earliest start date
              <Input name="start_when" maxLength={60} placeholder="e.g. In one month" defaultValue={screen?.start_when || ""} />
            </label>
          </div>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Reason for leaving
            <Textarea name="reason_leaving" rows={2} maxLength={2000} defaultValue={screen?.reason_leaving || ""} />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            What did the candidate ask?
            <Textarea name="their_questions" rows={2} maxLength={2000} defaultValue={screen?.their_questions || ""} />
          </label>
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">Result</legend>
            <div className="flex flex-wrap gap-3 text-sm">
              {(Object.keys(SCREEN_RESULTS) as (keyof typeof SCREEN_RESULTS)[]).map((k) => (
                <label key={k} className="flex items-center gap-1.5">
                  <input type="radio" name="result" value={k} defaultChecked={screen?.result === k} className="accent-primary" />
                  {SCREEN_RESULTS[k]}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Brief summary
            <Textarea name="summary" rows={2} maxLength={2000} defaultValue={screen?.summary || ""} />
          </label>
          <ErrorText error={error} />
          <div className="flex gap-2">
            <Button size="sm" disabled={busy}>
              Save
            </Button>
            <Button size="sm" type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
