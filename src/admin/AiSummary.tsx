// the "AI summary" block on the applicant page. Admin / HR presses the button; everyone who can
// see the application can read the result. Each point shows the exact source text. No scores.

import { useState } from "react";
import { ChevronDown, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { api } from "../api";
import { formatMalaysiaShort } from "../../shared/time";
import { ErrorText, Notice } from "./ui";

interface Quote {
  source: "resume" | "form";
  quote: string;
}
interface Point extends Quote {
  point: string;
}
export interface AiSummaryData {
  highlights: Point[];
  requirements: { requirement: string; mentioned: boolean; quotes: Quote[] }[];
  follow_ups: Point[];
  model: string;
  dropped: number;
  resume_read: boolean;
}

const SOURCE = { resume: "Resume", form: "Form answers" } as const;

function Source({ q }: { q: Quote }) {
  return (
    <span className="mt-0.5 block rounded bg-muted/70 px-2 py-1 text-xs text-muted-foreground">
      <span className="font-medium">{SOURCE[q.source]}:</span> “{q.quote}”
    </span>
  );
}

function PointList({ items }: { items: Point[] }) {
  return (
    <ul className="space-y-2">
      {items.map((p, i) => (
        <li key={i}>
          <span>{p.point}</span>
          <Source q={p} />
        </li>
      ))}
    </ul>
  );
}

export function AiSummary({
  appId,
  status,
  summary,
  updatedAt,
  enabled,
  canRun,
  onDone,
}: {
  appId: string;
  status: string | null;
  summary: AiSummaryData | null;
  updatedAt: number | null;
  enabled: boolean;
  canRun: boolean;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [showReqs, setShowReqs] = useState(true);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/admin/applications/${appId}/ai-summary`, { method: "POST" });
      onDone();
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  };

  const button = canRun && enabled && (
    <Button size="sm" variant={summary ? "ghost" : "default"} onClick={run} disabled={busy}>
      <Sparkles /> {busy ? "Summarising… (up to 2 minutes)" : summary ? "Summarise again" : "Summarise resume"}
    </Button>
  );

  if (!summary)
    return (
      <div className="space-y-2">
        <p className="rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">
          {!enabled
            ? "AI is not set up yet (Settings → AI help)."
            : status === "drive_link"
              ? "The resume is a Google Drive link, which the tracker cannot read."
              : status === "no_text"
                ? "No text could be read from this resume (it may be a scanned image)."
                : canRun
                  ? "Key points from the resume and form answers, each with the original text. No scores."
                  : "No summary yet. Admin / HR can create one."}
        </p>
        {button}
        {error && <ErrorText error={error} />}
      </div>
    );

  const mentioned = summary.requirements.filter((r) => r.mentioned).length;
  return (
    <div className="space-y-4 text-sm">
      <Notice tone="warning">
        AI-written, may be wrong: check the original text. Hiring decisions are made by people.
        {!summary.resume_read && " The resume could not be read, so this uses the form answers only."}
      </Notice>

      {summary.highlights.length > 0 && (
        <div>
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Key points</p>
          <PointList items={summary.highlights} />
        </div>
      )}

      {summary.requirements.length > 0 && (
        <div>
          <button type="button" className="mb-1.5 flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground" onClick={() => setShowReqs((v) => !v)}>
            Job requirements · {mentioned} of {summary.requirements.length} mentioned
            <ChevronDown className={cn("size-3.5 transition-transform", !showReqs && "-rotate-90")} />
          </button>
          {showReqs && (
            <ul className="space-y-2">
              {summary.requirements.map((r, i) => (
                <li key={i}>
                  <span className={cn("mr-1.5 inline-block rounded px-1.5 text-xs", r.mentioned ? "bg-success-soft text-success" : "bg-muted text-muted-foreground")}>
                    {r.mentioned ? "Mentioned" : "Not found"}
                  </span>
                  {r.requirement}
                  {r.quotes.map((q, j) => (
                    <Source key={j} q={q} />
                  ))}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-1 text-xs text-muted-foreground">“Not found” means the resume and form don’t mention it, not that the candidate lacks it.</p>
        </div>
      )}

      {summary.follow_ups.length > 0 && (
        <div>
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Worth asking about</p>
          <PointList items={summary.follow_ups} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>
          {updatedAt ? formatMalaysiaShort(updatedAt) : ""} · {summary.model}
          {summary.dropped > 0 && ` · ${summary.dropped} point${summary.dropped > 1 ? "s" : ""} removed because the quote could not be found`}
        </span>
        <span className="ml-auto">{button}</span>
      </div>
      {error && <ErrorText error={error} />}
    </div>
  );
}
