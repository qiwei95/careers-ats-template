// Settings → Candidate emails. Connect the HR mailbox, switch each email on, edit the wording,
// send yourself a test.

import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { api } from "../api";
import { EMAIL_KINDS, EMAIL_LABELS, EMAIL_SWITCHES, EMAIL_VARIABLES, SWITCH_LABELS, type EmailKind, type EmailSwitch, type EmailTemplate } from "../../shared/emailTemplates";
import { formatMalaysiaShort } from "../../shared/time";
import { ErrorText, Field, Notice } from "./ui";

type Lang = "zh" | "en";
export interface EmailInfo {
  from: string;
  from_name: string;
  bcc: string[];
  connected: { email: string; connected_at: number; ok: boolean } | null;
  google_configured: boolean;
  switches: Record<EmailSwitch, boolean>;
  rejection_days: number;
  templates: Record<Lang, Record<EmailKind, EmailTemplate>>;
  defaults: Record<Lang, Record<EmailKind, EmailTemplate>>;
}

export function EmailSettingsCard({ info, card, onChanged, oauth }: { info: EmailInfo; oauth?: { gmail: string | null; reason: string | null; as: string | null } | null; card: (p: { title: string; description?: ReactNode; children: ReactNode }) => ReactNode; onChanged: () => void }) {
  const [switches, setSwitches] = useState(info.switches);
  const [days, setDays] = useState(String(info.rejection_days));
  const [templates, setTemplates] = useState(info.templates);
  const [lang, setLang] = useState<Lang>("zh");
  const [kind, setKind] = useState<EmailKind>("received");
  const [busy, setBusy] = useState(false);
  const ok = Boolean(info.connected?.ok);

  const save = async () => {
    setBusy(true);
    try {
      await api("/api/admin/settings/emails", { method: "PUT", json: { switches, rejection_days: Number(days), templates } });
      toast.success("Email settings saved");
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    setBusy(true);
    try {
      const r = await api<{ to: string }>("/api/admin/settings/emails/test", { method: "POST", json: { kind, lang } });
      toast.success(`Test email sent to ${r.to}. Saved wording is used: save first if you changed it.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const disconnect = async () => {
    if (!confirm("Disconnect the HR mailbox? Automatic emails will stop until it is connected again.")) return;
    await api("/api/admin/google/gmail/disconnect", { method: "POST" });
    onChanged();
  };
  const t = templates[lang][kind];
  const setT = (patch: Partial<EmailTemplate>) => setTemplates((all) => ({ ...all, [lang]: { ...all[lang], [kind]: { ...all[lang][kind], ...patch } } }));
  const isDefault = t.subject === info.defaults[lang][kind].subject && t.body === info.defaults[lang][kind].body;

  return card({
    title: "Candidate emails",
    description: (
      <>
        Sent from <span className="font-medium">{info.from}</span> (Gmail). Replies go to that inbox. Hidden copy (BCC) to {info.bcc.join(", ") || "nobody"} and the
        job’s HOD.
      </>
    ),
    children: (
      <>
        {oauth?.gmail === "connected" && <Notice tone="success" size="sm">HR mailbox connected.</Notice>}
        {oauth?.gmail === "wrong" && <ErrorText error={`You signed in as ${oauth.as}. Sign in as ${info.from} instead.`} />}
        {oauth?.gmail === "failed" && <ErrorText error={`Could not connect the mailbox (${oauth.reason || "cancelled"}). Please try again.`} />}

        {info.connected ? (
          <p className={cn(!ok && "text-danger")}>
            Mailbox: {info.connected.email} (connected {formatMalaysiaShort(info.connected.connected_at)})
            {!ok && ` — must be ${info.from}`}
            <button className="ml-2 text-muted-foreground underline" onClick={disconnect}>
              Disconnect
            </button>
          </p>
        ) : (
          <p className="text-muted-foreground">Sign in as {info.from} to let the tracker send emails from that mailbox. It can send, but cannot read the mailbox.</p>
        )}
        {info.google_configured && (
          <Button asChild variant={info.connected ? "outline" : "default"}>
            <a href="/api/admin/google/gmail/connect">{info.connected ? "Reconnect mailbox" : `Connect ${info.from}`}</a>
          </Button>
        )}

        <p className="border-t pt-3 text-xs text-muted-foreground">Switch emails on or off, change their wording and send yourself a test under Message flows above.</p>
      </>
    ),
  });
}
