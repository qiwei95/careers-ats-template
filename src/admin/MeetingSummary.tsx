// recording + AI summary block for one Interview (Step 3 on the applicant page).

import { useRef, useState } from "react";
import { ChevronDown, Download, Mic, Sparkles, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { api, authHeaders } from "../api";
import { formatMalaysiaShort } from "../../shared/time";
import { ErrorText, Notice } from "./ui";

interface Point {
  point: string;
  quote: string;
  time: string;
}
export interface RecordingInfo {
  record: boolean;
  declined: boolean;
  status: "waiting" | "uploading" | "processing" | "done" | "no_recording" | "failed" | "off";
  source: string;
  auto_record: string;
  error: string;
  model: string;
  updated_at: number;
  upload: { name: string; size: number; uploaded_at: number; uploaded_by: string } | null;
  summary: { highlights: Point[]; candidate_questions: Point[]; follow_ups: Point[]; dropped: number } | null;
  transcript: { time: string; speaker: string; text: string }[] | string | null;
}

const STATUS_TEXT: Record<RecordingInfo["status"], string> = {
  waiting: "Will look for the Google Meet recording after the interview.",
  uploading: "Sending the recording to Gemini…",
  processing: "Gemini is listening to the recording. This can take a while.",
  done: "",
  no_recording: "No recording was found.",
  failed: "Could not make the summary.",
  off: "Not recorded.",
};
const SOURCE_TEXT: Record<string, string> = {
  paste: "from a pasted transcript",
  meet_transcript: "from the Google Meet transcript",
  upload: "from the uploaded recording",
};

const MAX_UPLOAD = 95 * 1024 * 1024;
const ACCEPT = ".mp3,.m4a,.mp4,.wav,.aac,.ogg,.oga,.flac,.aiff,.aif,.mov";
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

function Points({ title, items }: { title: string; items: Point[] }) {
  if (!items.length) return null;
  return (
    <div>
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      <ul className="space-y-1.5">
        {items.map((p, i) => (
          <li key={i}>
            <span>{p.point}</span>
            <span className="mt-0.5 block rounded bg-muted/70 px-2 py-1 text-xs text-muted-foreground">
              {p.time && <span className="mr-1 font-mono">{p.time}</span>}“{p.quote}”
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function MeetingSummary({ interviewId, mode, rec, canEdit, onChanged }: { interviewId: string; mode: "online" | "onsite"; rec: RecordingInfo | null; canEdit: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [text, setText] = useState("");
  const [showTranscript, setShowTranscript] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const r = rec;
  const withGemini = r?.status === "uploading" || r?.status === "processing";

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      if (ok) toast.success(ok);
      onChanged();
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const setRecording = (record: boolean, declined: boolean) =>
    act(() => api(`/api/admin/interviews/${interviewId}/recording`, { method: "PUT", json: { record, declined } }));

  const upload = (file: File | undefined) => {
    if (fileInput.current) fileInput.current.value = "";
    if (!file) return;
    if (file.size > MAX_UPLOAD) return setError(new Error(`The file is ${mb(file.size)}. The limit is 95 MB: record audio only (not video), or split it.`));
    if (r?.status === "done" && !confirm("Replace the current summary and transcript with new ones made from this recording?")) return;
    act(
      () =>
        api(`/api/admin/interviews/${interviewId}/recording/file`, {
          method: "POST",
          body: file,
          headers: { "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
        }),
      "Uploaded. Gemini will start on it within 10 minutes.",
    );
  };
  const download = async () => {
    setError(null);
    try {
      const res = await fetch(`/api/admin/interviews/${interviewId}/recording/file`, { headers: authHeaders(), credentials: "same-origin" });
      if (!res.ok) throw new Error("Could not download the recording.");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = r?.upload?.name || "recording";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      setError(e as Error);
    }
  };

  return (
    <div className="space-y-2 rounded-md border border-dashed p-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Mic className="size-4 text-muted-foreground" />
        <span className="font-medium">AI meeting summary</span>
        {r?.status === "done" && r.updated_at > 0 && (
          <span className="text-xs text-muted-foreground">
            {formatMalaysiaShort(r.updated_at)} · {SOURCE_TEXT[r.source] || "from the recording"}
          </span>
        )}
      </div>

      {canEdit && mode === "online" && r?.status !== "done" && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          <label className="flex min-h-8 cursor-pointer items-center gap-2">
            <input type="checkbox" className="size-4 accent-primary" checked={Boolean(r?.record)} disabled={busy || withGemini} onChange={(e) => setRecording(e.target.checked, Boolean(r?.declined))} />
            Record and summarise
          </label>
          <label className="flex min-h-8 cursor-pointer items-center gap-2">
            <input type="checkbox" className="size-4 accent-primary" checked={Boolean(r?.declined)} disabled={busy || withGemini} onChange={(e) => setRecording(Boolean(r?.record), e.target.checked)} />
            Candidate does not agree to recording
          </label>
        </div>
      )}
      {canEdit && mode === "onsite" && r?.status !== "done" && (
        <label className="flex min-h-8 cursor-pointer items-center gap-2 text-xs">
          <input type="checkbox" className="size-4 accent-primary" checked={Boolean(r?.declined)} disabled={busy || withGemini} onChange={(e) => setRecording(Boolean(r?.upload), e.target.checked)} />
          Candidate does not agree to recording
        </label>
      )}
      {r && (!r.record || r.declined) && r.auto_record && r.auto_record !== "off" && r.auto_record !== "no Meet link yet" && (
        <Notice tone="warning">
          Could not switch off automatic recording in Google Meet ({r.auto_record}). Make sure the recording is stopped in Meet, and delete it from the HR Drive if one is made.
        </Notice>
      )}
      {r && r.status !== "done" && (
        <p className="text-xs text-muted-foreground">
          {r.declined
            ? "The candidate did not agree: this interview is not recorded."
            : r.upload && r.status === "waiting"
              ? "Recording uploaded. Gemini will start on it within 10 minutes."
              : r.status === "off" && mode === "onsite"
                ? "In-person interview: upload a recording, or paste a transcript."
                : r.status === "waiting" && r.auto_record !== "on"
                  ? "Google Meet will not record this interview by itself: record it yourself (phone or laptop) and upload the file afterwards."
                  : STATUS_TEXT[r.status]}
          {!r.upload && r.record && !r.declined && r.status === "waiting" && r.auto_record === "on" && " Automatic recording is switched on in Google Meet."}
          {r.error && (r.status !== "waiting" || r.upload) && <span className="block text-danger">{r.error}</span>}
        </p>
      )}
      {!r && mode === "onsite" && <p className="text-xs text-muted-foreground">In-person interview: upload a recording, or paste a transcript.</p>}

      {r?.upload && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>
            Recording: {r.upload.name} ({mb(r.upload.size)}) · uploaded {formatMalaysiaShort(r.upload.uploaded_at)}
          </span>
          <button type="button" className="inline-flex items-center gap-1 underline" onClick={download}>
            <Download className="size-3.5" /> Download
          </button>
          {canEdit && !withGemini && (
            <button
              type="button"
              className="inline-flex items-center gap-1 underline"
              disabled={busy}
              onClick={() => confirm("Delete the uploaded recording file? The summary and transcript stay.") && act(() => api(`/api/admin/interviews/${interviewId}/recording/file`, { method: "DELETE" }), "Recording deleted")}
            >
              <Trash2 className="size-3.5" /> Delete file
            </button>
          )}
        </div>
      )}

      {r?.status === "done" && r.summary && (
        <div className="space-y-3">
          <Notice tone="warning">AI-written, may be wrong: check the transcript. Hiring decisions are made by people.</Notice>
          <Points title="Key points" items={r.summary.highlights} />
          <Points title="Questions the candidate asked" items={r.summary.candidate_questions} />
          <Points title="Worth following up" items={r.summary.follow_ups} />
          {r.summary.dropped > 0 && <p className="text-xs text-muted-foreground">{r.summary.dropped} point(s) removed because the quote was not in the transcript.</p>}
          {r.transcript && (
            <div>
              <button type="button" className="flex items-center gap-1 text-xs font-semibold text-muted-foreground" onClick={() => setShowTranscript((v) => !v)}>
                Transcript <ChevronDown className={cn("size-3.5 transition-transform", !showTranscript && "-rotate-90")} />
              </button>
              {showTranscript && (
                <div className="mt-1 max-h-80 overflow-y-auto rounded border bg-muted/30 p-2 text-xs leading-relaxed">
                  {Array.isArray(r.transcript)
                    ? r.transcript.map((l, n) => (
                        <p key={n}>
                          <span className="mr-1 font-mono text-muted-foreground">{l.time}</span>
                          <span className="font-medium">{l.speaker}:</span> {l.text}
                        </p>
                      ))
                    : <p className="whitespace-pre-wrap">{r.transcript}</p>}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {canEdit && (
        <div className="flex flex-wrap gap-1">
          {!r?.declined && !withGemini && (
            <>
              <input ref={fileInput} type="file" accept={ACCEPT} className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => fileInput.current?.click()}>
                <Upload /> {busy ? "Uploading…" : r?.upload ? "Upload a different recording" : "Upload recording"}
              </Button>
            </>
          )}
          {(r?.status === "failed" || r?.status === "no_recording") && r.record && !r.declined && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(() => api(`/api/admin/interviews/${interviewId}/recording/retry`, { method: "POST" }), "Will try again within 10 minutes")}>
              Try again
            </Button>
          )}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPasting((v) => !v)}>
            <Sparkles /> {r?.status === "done" ? "Summarise a pasted transcript instead" : "Paste a transcript"}
          </Button>
          {r?.status === "done" && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => confirm("Delete this summary and transcript? The recording file is not deleted.") && act(() => api(`/api/admin/interviews/${interviewId}/summary`, { method: "DELETE" }), "Deleted")}
            >
              Delete summary
            </Button>
          )}
        </div>
      )}
      {canEdit && !r?.declined && !r?.upload && r?.status !== "done" && (
        <p className="text-xs text-muted-foreground">
          Ask the candidate first. A phone voice memo or a laptop recording is fine (MP3, M4A, WAV and similar, up to 95 MB, about 1.5 hours).
        </p>
      )}
      {pasting && (
        <div className="space-y-2">
          <Textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste the interview transcript (for example from Google Meet, or your own notes typed word for word). At least 200 characters." />
          <Button
            size="sm"
            disabled={busy || text.trim().length < 200}
            onClick={() =>
              act(async () => {
                await api(`/api/admin/interviews/${interviewId}/transcript`, { method: "POST", json: { text } });
                setPasting(false);
                setText("");
              }, "Summary ready")
            }
          >
            {busy ? "Summarising…" : "Summarise"}
          </Button>
        </div>
      )}
      {error && <ErrorText error={error} />}
    </div>
  );
}
