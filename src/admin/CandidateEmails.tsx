// automatic emails for one application (applicant page).

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "../api";
import { EMAIL_LABELS, type EmailKind } from "../../shared/emailTemplates";
import { formatMalaysiaShort } from "../../shared/time";
import { Notice, Pill } from "./ui";

export interface MessageRow {
  id: string;
  kind: EmailKind;
  channel: "email" | "whatsapp";
  delivery: "" | "accepted" | "sent" | "delivered" | "read" | "failed";
  body: string;
  status: "queued" | "sending" | "sent" | "failed" | "cancelled" | "skipped";
  send_at: number;
  sent_at: number | null;
  to_addr: string;
  subject: string;
  error: string;
  created_by: string;
}

const STATUS: Record<MessageRow["status"], { text: string; tone: "green" | "blue" | "grey" | "amber" | "red" }> = {
  queued: { text: "Waiting", tone: "blue" },
  sending: { text: "Sending", tone: "blue" },
  sent: { text: "Sent", tone: "green" },
  failed: { text: "Failed", tone: "red" },
  cancelled: { text: "Cancelled", tone: "grey" },
  skipped: { text: "Not sent", tone: "grey" },
};

const DELIVERY: Record<string, { text: string; tone: "green" | "blue" | "grey" | "amber" | "red" }> = {
  accepted: { text: "Sending", tone: "blue" },
  sent: { text: "On its way", tone: "blue" },
  delivered: { text: "Delivered", tone: "green" },
  read: { text: "Read", tone: "green" },
  failed: { text: "Not delivered", tone: "red" },
};

/** Whether HR can send the not-selected message (never automatic). */
export interface RejectionState {
  can_send: boolean;
  reason: string;
  sent: string[];
}

export function CandidateEmails({
  applicationId,
  messages,
  optedOut,
  canEdit,
  rejection,
  onChanged,
}: {
  applicationId: string;
  messages: MessageRow[];
  optedOut: boolean;
  canEdit: boolean;
  rejection?: RejectionState;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const sendRejection = async () => {
    if (rejecting) return;
    if (!confirm("Send the not-selected message to this candidate now (email and WhatsApp, where switched on)?\n\nThis cannot be taken back once it is sent.")) return;
    setRejecting(true);
    try {
      await api(`/api/admin/applications/${applicationId}/rejection/send`, { method: "POST" });
      toast.success("Not-selected message is being sent");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setRejecting(false);
      onChanged();
    }
  };
  const rejectionBox =
    canEdit && rejection?.can_send ? (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
        <span className="text-xs text-muted-foreground">The candidate has not been told they were not selected. Nothing is sent automatically.</span>
        <Button size="sm" variant="outline" onClick={sendRejection} disabled={rejecting}>
          {rejecting ? "Sending…" : "Send not-selected message"}
        </Button>
      </div>
    ) : null;
  const act = async (id: string, what: "cancel" | "send-now") => {
    setBusy(id);
    try {
      await api(`/api/admin/messages/${id}/${what}`, { method: "POST" });
      toast.success(what === "cancel" ? "Email cancelled" : "Sending…");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
      onChanged();
    }
  };
  if (!messages.length && !optedOut)
    return (
      <div className="space-y-2 text-sm">
        {rejectionBox}
        <p className="text-sm text-muted-foreground">No automatic emails or WhatsApp messages for this application.</p>
      </div>
    );
  return (
    <div className="space-y-2 text-sm">
      {rejectionBox}
      {optedOut && <Notice tone="warning">The candidate asked not to receive emails. Automatic emails are not sent.</Notice>}
      <ul className="space-y-2">
        {messages.map((m) => (
          <li key={m.id} className="rounded-lg border px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className={m.channel === "whatsapp" ? "rounded bg-success-soft px-1.5 text-xs font-medium text-success-ink" : "rounded bg-info-soft px-1.5 text-xs font-medium text-info"}>
                {m.channel === "whatsapp" ? "WhatsApp" : "Email"}
              </span>
              <span className="font-medium">{EMAIL_LABELS[m.kind] || m.kind}</span>
              {m.channel === "whatsapp" && m.status === "sent" && DELIVERY[m.delivery] ? (
                <Pill tone={DELIVERY[m.delivery].tone}>{DELIVERY[m.delivery].text}</Pill>
              ) : (
                <Pill tone={STATUS[m.status].tone}>{STATUS[m.status].text}</Pill>
              )}
              <span className="text-xs text-muted-foreground">
                {m.status === "sent" && m.sent_at ? `Sent ${formatMalaysiaShort(m.sent_at)}` : m.status === "queued" ? `Scheduled ${formatMalaysiaShort(m.send_at)}` : formatMalaysiaShort(m.send_at)}
              </span>
              {canEdit && (m.status === "queued" || m.status === "failed") && (
                <span className="ml-auto flex gap-1">
                  {m.status === "queued" && (
                    <Button size="sm" variant="ghost" disabled={busy === m.id} onClick={() => act(m.id, "cancel")}>
                      Cancel
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" disabled={busy === m.id} onClick={() => act(m.id, "send-now")}>
                    {m.status === "failed" ? "Retry" : "Send now"}
                  </Button>
                </span>
              )}
            </div>
            {m.channel === "whatsapp" ? (
              m.body && <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-xs text-muted-foreground">{m.body}</p>
            ) : (
              m.subject && <p className="mt-0.5 text-xs text-muted-foreground">{m.subject}</p>
            )}
            {m.error && (m.status !== "sent" || m.delivery === "failed") && <p className="mt-0.5 text-xs text-muted-foreground">{m.error}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}
