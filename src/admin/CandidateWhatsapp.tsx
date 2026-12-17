// WhatsApp conversation for one application: candidate replies and button presses, the system's own replies
// (e.g. the reschedule link), replies HR typed here, and what HR sent from the WhatsApp Business app on the phone.

import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { api } from "../api";
import { formatMalaysiaShort } from "../../shared/time";

/** When HR may type a reply: WhatsApp allows free text only within 24 hours of the candidate's last message. */
export interface WaReplyWindow {
  open_until: number | null;
  reason: string;
}

export interface WaLine {
  id: string;
  direction: "in" | "out" | "app";
  type: string;
  text: string;
  handled: number;
  handled_by: string;
  created_at: number;
}

const WHO: Record<WaLine["direction"], string> = { in: "Candidate", out: "System", app: "HR (phone)" };
const who = (l: WaLine) =>
  l.direction === "out" && l.type === "hr"
    ? `HR${l.handled_by ? ` (${l.handled_by.split("@")[0]})` : ""}`
    : l.direction === "out" && l.type === "auto"
      ? "System (after hours)"
      : WHO[l.direction];

export function CandidateWhatsapp({
  applicationId,
  lines,
  canEdit,
  reply,
  onChanged,
}: {
  applicationId: string;
  lines: WaLine[];
  canEdit: boolean;
  reply?: WaReplyWindow;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  // A ref, not state: blocks a second send even before React re-renders.
  const inFlight = useRef(false);
  if (!lines.length && !reply?.open_until) return null;
  const send = async () => {
    const t = text.trim();
    if (!t || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    try {
      await api(`/api/admin/applications/${applicationId}/whatsapp/reply`, { method: "POST", json: { text: t } });
      setText("");
      toast.success("Sent on WhatsApp");
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
      onChanged();
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };
  const done = async (id: string) => {
    setBusy(id);
    try {
      await api(`/api/admin/whatsapp/inbox/${id}/handled`, { method: "POST" });
      toast.success("Marked as handled");
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  // Oldest first reads like a chat.
  const ordered = [...lines].reverse();
  return (
    <div className="space-y-1.5 text-sm">
      {!lines.length && <p className="text-xs text-muted-foreground">The candidate wrote to us under another of their applications. You can still reply here.</p>}
      {ordered.map((l) => (
        <div key={l.id} className={cn("flex", l.direction === "in" ? "justify-start" : "justify-end")}>
          <div className={cn("max-w-[85%] rounded-lg px-3 py-1.5", l.direction === "in" ? "bg-muted" : "bg-success-soft")}>
            <p className="text-xs text-muted-foreground">
              {who(l)} · {formatMalaysiaShort(l.created_at)}
              {l.type === "button" && " · pressed a button"}
            </p>
            <p className="whitespace-pre-line break-words">{l.text}</p>
            {l.direction === "in" && !l.handled && canEdit && (
              <Button size="sm" variant="ghost" className="mt-1 h-7 px-2 text-xs" disabled={busy === l.id} onClick={() => done(l.id)}>
                Mark as handled
              </Button>
            )}
          </div>
        </div>
      ))}
      {canEdit && reply && (
        <div className="space-y-1.5 border-t pt-3">
          {reply.open_until ? (
            <>
              <Textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  // Ctrl/Cmd + Enter sends; plain Enter makes a new line.
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    send();
                  }
                }}
                rows={3}
                maxLength={4000}
                placeholder="Reply to the candidate on WhatsApp"
                aria-label="Reply on WhatsApp"
                disabled={sending}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  You can reply until {formatMalaysiaShort(reply.open_until)} (24 hours after the candidate's last message). Sent from the system's WhatsApp number.
                </p>
                <Button size="sm" onClick={send} disabled={sending || !text.trim()} title="Send (Ctrl/⌘ + Enter)">
                  {sending ? "Sending…" : "Send"}
                </Button>
              </div>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">Can't reply on WhatsApp now: {reply.reason}</p>
          )}
        </div>
      )}
    </div>
  );
}
