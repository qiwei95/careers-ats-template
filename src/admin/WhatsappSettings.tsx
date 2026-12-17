// Settings → Candidate WhatsApp (YCloud). Pick the WhatsApp account and number, connect the webhook,
// submit the message templates to Meta, and switch each message on.

import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { api } from "../api";
import { EMAIL_LABELS, EMAIL_SWITCHES, SWITCH_LABELS, type EmailKind, type EmailSwitch } from "../../shared/emailTemplates";
import { WA_BODIES } from "../../shared/waTemplates";
import { formatMalaysiaShort } from "../../shared/time";
import { Field, Pill } from "./ui";
import { BRAND } from "../../shared/brand";

export interface WhatsappInfo {
  switches: Record<EmailSwitch, boolean>;
  from: string;
  waba_id: string;
  booking_link: boolean;
  after_hours_reply: boolean;
  api_key: boolean;
  webhook: { connected_at: number } | null;
  templates: { kind: EmailKind; lang: "zh" | "en"; name: string; body: string; status: string; reason?: string; at: number }[];
}

const TONE: Record<string, "green" | "blue" | "grey" | "amber" | "red"> = {
  APPROVED: "green",
  PENDING: "blue",
  IN_APPEAL: "blue",
  NOT_SUBMITTED: "grey",
  SUBMITTED: "blue",
  REJECTED: "red",
  ERROR: "red",
  PAUSED: "amber",
  DISABLED: "red",
};

function Check({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <li className={cn("flex items-center gap-2", ok ? "text-success" : "text-warning")}>
      {ok ? <CheckCircle2 className="size-4" /> : <CircleAlert className="size-4" />}
      <span>{children}</span>
    </li>
  );
}

export function WhatsappSettingsCard({ info, card, onChanged }: { info: WhatsappInfo; card: (p: { title: string; description?: ReactNode; children: ReactNode }) => ReactNode; onChanged: () => void }) {
  const [switches, setSwitches] = useState(info.switches);
  const [from, setFrom] = useState(info.from);
  const [waba, setWaba] = useState(info.waba_id);
  const [bookingLink, setBookingLink] = useState(info.booking_link);
  const [afterHours, setAfterHours] = useState(info.after_hours_reply);
  const [accounts, setAccounts] = useState<{ id: string; name: string; payment: boolean }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [testTo, setTestTo] = useState("");
  const [testKind, setTestKind] = useState<EmailKind>("received");
  const [testLang, setTestLang] = useState<"zh" | "en">("zh");

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const loadAccounts = async () => {
    setBusy(true);
    try {
      const r = await api<{ accounts: { id: string; name: string; payment: boolean }[] }>("/api/admin/whatsapp/accounts");
      setAccounts(r.accounts);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const approved = info.templates.filter((t) => t.status === "APPROVED").length;
  const ready = info.api_key && Boolean(info.from && info.waba_id) && Boolean(info.webhook);
  // Starts open while setup is unfinished; after that the user decides (it does not snap shut mid-setup).
  const [setupOpen, setSetupOpen] = useState(!ready);

  return card({
    title: "Candidate WhatsApp",
    description: (
      <>
        Sent automatically through YCloud from the HR number, together with the emails, only to candidates who agreed to WhatsApp. Interview messages have
        “I’ll be there” and “Change the time” buttons.
      </>
    ),
    children: (
      <>
        <ul className="space-y-1.5">
          <Check ok={info.api_key}>WhatsApp service (YCloud) {info.api_key ? "connected" : "not set up yet: ask your developer to add the YCLOUD_API_KEY secret"}</Check>
          <Check ok={Boolean(info.from && info.waba_id)}>{info.from ? `Number ${info.from}` : "Number and account not chosen"}</Check>
          <Check ok={Boolean(info.webhook)}>
            Replies and delivery updates{info.webhook ? `: on since ${formatMalaysiaShort(info.webhook.connected_at)}` : ": not on yet"}
          </Check>
          <Check ok={approved === info.templates.length}>
            Templates approved by Meta: {approved} of {info.templates.length}
          </Check>
        </ul>

        <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">
          <Field label="WhatsApp number" hint="The HR number connected in YCloud, with country code.">
            <Input value={from} placeholder={`+${BRAND.phoneCountryCode} …`} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="WhatsApp Business Account ID" hint="From YCloud. Load the list to pick it.">
            {accounts ? (
              <select className="w-full rounded-md border px-2 py-2 text-sm" value={waba} onChange={(e) => setWaba(e.target.value)}>
                <option value="">Choose…</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.id}){a.payment ? "" : " · no payment method"}
                  </option>
                ))}
              </select>
            ) : (
              <div className="flex gap-2">
                <Input value={waba} onChange={(e) => setWaba(e.target.value)} />
                <Button variant="outline" disabled={busy || !info.api_key} onClick={loadAccounts}>
                  Load
                </Button>
              </div>
            )}
          </Field>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t pt-3">
          <Button
            disabled={busy}
            onClick={() =>
              run(
                () =>
                  api("/api/admin/settings/whatsapp", {
                    method: "PUT",
                    json: { switches: info.switches, from, waba_id: waba, booking_link: info.booking_link, after_hours_reply: info.after_hours_reply },
                  }),
                "WhatsApp number and account saved",
              )
            }
          >
            Save number and account
          </Button>
          <span className="text-xs text-muted-foreground">Switch messages on or off and change their wording under Message flows above.</span>
        </div>

        <details className="rounded-lg border" open={setupOpen} onToggle={(e) => setSetupOpen(e.currentTarget.open)}>
          <summary className="cursor-pointer px-3 py-2 font-medium">
            Setup, Meta templates and test{" "}
            <span className="font-normal text-muted-foreground">
              ({approved} of {info.templates.length} approved)
            </span>
          </summary>
          <div className="space-y-2 border-t p-3">
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={busy || !info.api_key} onClick={() => run(() => api("/api/admin/whatsapp/webhook/setup", { method: "POST" }), "Replies and delivery updates are on")}>
                  {info.webhook ? "Reconnect replies and updates" : "Turn on replies and updates"}
                </Button>
                <Button
                  variant="outline"
                  disabled={busy || !info.api_key || !info.waba_id}
                  onClick={() => run(() => api("/api/admin/whatsapp/templates/submit", { method: "POST" }), "Templates sent to Meta for review")}
                >
                  {busy ? "Working… (up to a minute)" : "Submit templates to Meta"}
                </Button>
                <Button variant="ghost" disabled={busy || !info.api_key || !info.waba_id} onClick={() => run(() => api("/api/admin/whatsapp/templates/refresh", { method: "POST" }), "Status updated")}>
                  Refresh status
                </Button>
              </div>
              <ul className="divide-y rounded-lg border text-sm">
                {info.templates.map((t) => (
                  <li key={t.name + t.lang} className="px-3 py-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{EMAIL_LABELS[t.kind]}</span>
                      <span className="text-xs text-muted-foreground">{t.lang === "zh" ? "Chinese" : "English"}</span>
                      <Pill tone={TONE[t.status] || "grey"}>{t.status.replace(/_/g, " ").toLowerCase()}</Pill>
                      <button type="button" className="ml-auto text-xs text-muted-foreground underline" onClick={() => setPreview(preview === t.name + t.lang ? null : t.name + t.lang)}>
                        {preview === t.name + t.lang ? "Hide" : "Show text"}
                      </button>
                    </div>
                    {t.reason && t.status !== "APPROVED" && <p className="text-xs text-danger">{t.reason}</p>}
                    {preview === t.name + t.lang && <p className="mt-1 whitespace-pre-line rounded bg-muted/60 px-2 py-1 text-xs">{t.body}</p>}
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-end gap-2 rounded-lg bg-muted/40 p-2">
                <Field label="Send a test to">
                  <Input value={testTo} placeholder="+60 12-345 6789" onChange={(e) => setTestTo(e.target.value)} className="w-44" />
                </Field>
                <select className="rounded-md border px-2 py-2 text-sm" value={testKind} onChange={(e) => setTestKind(e.target.value as EmailKind)}>
                  {info.templates
                    .filter((t) => t.lang === "zh")
                    .map((t) => (
                      <option key={t.kind} value={t.kind}>
                        {EMAIL_LABELS[t.kind]}
                      </option>
                    ))}
                </select>
                <select className="rounded-md border px-2 py-2 text-sm" value={testLang} onChange={(e) => setTestLang(e.target.value as "zh" | "en")}>
                  <option value="zh">Chinese</option>
                  <option value="en">English</option>
                </select>
                <Button
                  variant="outline"
                  disabled={busy || !testTo.trim()}
                  onClick={() => run(() => api("/api/admin/whatsapp/test", { method: "POST", json: { to: testTo, kind: testKind, lang: testLang } }), "Test WhatsApp sent")}
                >
                  Send test
                </Button>
                <span className="basis-full text-xs text-muted-foreground">Uses made-up details. Only works for approved templates.</span>
              </div>
          </div>
        </details>
        {!ready && <p className="text-xs text-muted-foreground">Nothing is sent on WhatsApp until the number, reply updates and message templates are ready and a message is switched on.</p>}
      </>
    ),
  });
}
