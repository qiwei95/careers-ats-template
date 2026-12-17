import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CheckCircle2, CircleAlert, CircleX } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePath } from "../router";
import { api } from "../api";
import { TEMPLATE_KEYS, TEMPLATE_LABELS, TEMPLATE_VARIABLES, type TemplateKey } from "../../shared/whatsapp";
import { EMAIL_KINDS, EMAIL_SWITCHES, SWITCH_OF } from "../../shared/emailTemplates";
import { formatMalaysiaShort } from "../../shared/time";
import { DevNote, ErrorText, Field, Notice, PageHeader, useLoad } from "./ui";
import { EmailSettingsCard, type EmailInfo } from "./EmailSettings";
import { MessageFlows } from "./MessageFlows";
import { WhatsappSettingsCard, type WhatsappInfo } from "./WhatsappSettings";
import { BookingSettingsCard, type BookingInfo } from "./Booking";

type Lang = "zh" | "en";

interface Settings {
  templates: Record<Lang, Record<TemplateKey, string>>;
  default_templates: Record<Lang, Record<TemplateKey, string>>;
  careers: { departments: string[]; defaultBenefits: Record<Lang, string[]> };
  google: {
    configured: boolean;
    connected_at: number | null;
    email: string;
    calendar_id: string;
  };
  backup: {
    ok: boolean;
    finished_at: number;
    rows?: number;
    resumesTotal?: number;
    resumesCopied?: number;
    recordingsTotal?: number;
    recordingsCopied?: number;
    missingFiles?: number;
    error?: string;
  } | null;
  sheet_sync: SheetSync;
  ai: AiInfo;
  emails: EmailInfo;
  whatsapp: WhatsappInfo;
  booking: BookingInfo;
  recordings: { gemini: boolean; model: string; google_ready: boolean };
  readiness: Record<string, boolean>;
  origins: { public: string; admin: string };
  phone_script: string;
}

interface AiInfo {
  configured: boolean;
  provider: "openai" | "openrouter";
  model: string;
  used: number;
  limit: number;
}

interface SheetSync {
  configured: boolean;
  has_key: boolean;
  key_valid: boolean;
  service_account: string;
  spreadsheet_id: string;
  last: {
    ok: boolean;
    finished_at: number;
    rows?: number;
    tabs?: number;
    error?: string;
  } | null;
}

const READY_LABELS: Record<string, string> = {
  access: "Admin sign-in (Cloudflare Access)",
  turnstile: "Bot protection for applications (Turnstile)",
  encryption: "Encryption key",
  google_configured: "Google Calendar setup",
  google_connected: "Google Calendar connection",
};

const TABS = [
  {
    id: "overview",
    label: "Overview",
    intro: "What is working and what needs attention. Click a row to open its settings.",
  },
  {
    id: "messages",
    label: "Candidate messages",
    intro: "Automatic emails and WhatsApp to candidates, plus the text HR sends by hand from the phone.",
  },
  {
    id: "interviews",
    label: "Interviews",
    intro: "How candidates book interviews, the AI summary of recordings and the phone screen script.",
  },
  {
    id: "careers",
    label: "Careers site",
    intro: "Departments and company benefits used on the public job pages.",
  },
  {
    id: "system",
    label: "Connections & system",
    intro: "Google accounts, the Google Sheet copy, AI help and the daily backup.",
  },
] as const;
type TabId = (typeof TABS)[number]["id"];

function Card({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border p-5">
      <h2 className="font-semibold">{title}</h2>
      {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      <div className="mt-4 space-y-3 text-sm">{children}</div>
    </section>
  );
}

const card = (p: { title: string; description?: ReactNode; children: ReactNode }) => <Card {...p} />;

const isTab = (t: string | null): t is TabId => TABS.some((x) => x.id === t);

/**
 * A Google / Gmail sign-in returns with ?google=… or ?gmail=…. Read that once, open the right tab,
 * and clean the address so the message does not follow the user around.
 */
let takenOAuth: { search: string; result: { google: string | null; gmail: string | null; reason: string | null; as: string | null } } | null = null;

function takeOAuthResult() {
  // React's StrictMode runs this twice in development; the second run sees the cleaned address.
  if (takenOAuth && takenOAuth.search === location.search) return takenOAuth.result;
  const params = new URLSearchParams(location.search);
  const result = { google: params.get("google"), gmail: params.get("gmail"), reason: params.get("reason"), as: params.get("as") };
  if (!result.google && !result.gmail) return null;
  const tab: TabId = isTab(params.get("tab")) ? (params.get("tab") as TabId) : result.gmail ? "messages" : "system";
  history.replaceState(null, "", `${location.pathname}?tab=${tab}`);
  takenOAuth = { search: location.search, result };
  return result;
}

export type OAuthResult = NonNullable<ReturnType<typeof takeOAuthResult>>;

export function SettingsPage() {
  const { data, error, reload } = useLoad<Settings>("/api/admin/settings");
  const [oauth] = useState(takeOAuthResult);
  useEffect(() => {
    takenOAuth = null;
  }, []);
  // The tab lives in the address (?tab=), so Back, refresh and the Settings menu link all agree with what is shown.
  const path = usePath();
  const wanted = new URLSearchParams(path.split("?")[1] || "").get("tab");
  const tab: TabId = isTab(wanted) ? wanted : "overview";
  const listRef = useRef<HTMLDivElement>(null);
  const setTab = (t: string) => {
    if (!isTab(t) || t === tab) return;
    history.replaceState(null, "", `${location.pathname}?tab=${t}`);
    window.dispatchEvent(new Event("app:navigate"));
  };
  // Keep the chosen tab visible on narrow screens.
  useEffect(() => {
    const list = listRef.current;
    const el = list?.querySelector<HTMLElement>(`[data-tab="${tab}"]`);
    if (!list || !el) return;
    // Scroll only the tab strip sideways (scrollIntoView would also move the page).
    const l = list.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.left < l.left) list.scrollLeft -= l.left - r.left;
    else if (r.right > l.right) list.scrollLeft += r.right - l.right;
  }, [tab, data]);
  const openFromOverview = (t: TabId) => {
    setTab(t);
    window.scrollTo({ top: 0 });
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-tab="${t}"]`)?.focus({ preventScroll: true }));
  };
  if (error) return <ErrorText error={error} />;
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const current = TABS.find((x) => x.id === tab)!;

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Settings" />
      <Tabs value={tab} onValueChange={setTab} className="gap-0">
        <TabsList ref={listRef} aria-label="Settings sections" className="mb-5 flex h-auto w-full justify-start gap-1 overflow-x-auto rounded-none border-b bg-transparent p-0">
          {TABS.map((t) => (
            <TabsTrigger
              key={t.id}
              value={t.id}
              data-tab={t.id}
              className={cn(
                "-mb-px h-auto flex-none shrink-0 rounded-none border-0 border-b-2 border-transparent px-3 py-2 text-muted-foreground shadow-none after:hidden",
                "data-[state=active]:border-brand data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none",
              )}
            >
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
        <p className="mb-4 text-sm text-muted-foreground">{current.intro}</p>

        {/* Every tab stays mounted (only hidden), so unsaved edits survive switching tabs. */}
        <TabsContent value="overview" forceMount className={panel}>
          <Overview data={data} onOpen={openFromOverview} />
        </TabsContent>

        <TabsContent value="messages" forceMount className={panel}>
          <MessageFlows />
          <EmailSettingsCard key={data.emails.connected?.connected_at ?? 0} info={data.emails} oauth={oauth} onChanged={reload} card={card} />
          <WhatsappSettingsCard key={JSON.stringify([data.whatsapp.from, data.whatsapp.waba_id])} info={data.whatsapp} onChanged={reload} card={card} />
          <ManualWhatsappCard data={data} onSaved={reload} />
        </TabsContent>

        <TabsContent value="interviews" forceMount className={panel}>
          <BookingSettingsCard info={data.booking} onChanged={reload} card={card} />
          <RecordingsCard rec={data.recordings} />
          <PhoneScriptCard initial={data.phone_script} onSaved={reload} />
        </TabsContent>

        <TabsContent value="careers" forceMount className={panel}>
          <CareersCard initial={data.careers} onSaved={reload} />
        </TabsContent>

        <TabsContent value="system" forceMount className={panel}>
          {oauth?.google === "connected" && <Notice tone="success" size="sm">Google Calendar connected.</Notice>}
          {oauth?.google === "failed" && <ErrorText error={`Could not connect to Google (${oauth.reason || "cancelled"}). Please try again.`} />}
          <GoogleCard google={data.google} onChanged={reload} />
          <SheetSyncCard sync={data.sheet_sync} onChanged={reload} />
          <AiCard ai={data.ai} onChanged={reload} />
          <BackupCard backup={data.backup} onChanged={reload} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

const panel = "space-y-5 data-[state=inactive]:hidden";

type Health = "ok" | "warn" | "bad";

function StatusIcon({ health }: { health: Health }) {
  if (health === "ok") return <CheckCircle2 className="size-4 shrink-0 text-success" />;
  if (health === "bad") return <CircleX className="size-4 shrink-0 text-danger" />;
  return <CircleAlert className="size-4 shrink-0 text-warning" />;
}

function Overview({ data, onOpen }: { data: Settings; onOpen: (t: TabId) => void }) {
  const onCount = (s: Record<string, boolean>) => EMAIL_SWITCHES.filter((k) => s[k]).length;
  const emailOn = onCount(data.emails.switches);
  const waOn = onCount(data.whatsapp.switches) + (data.whatsapp.booking_link ? 1 : 0);
  // A WhatsApp message only goes out when its switch is on AND Meta approved its template (in both languages).
  const waOnKinds = EMAIL_KINDS.filter((k) => (k === "booking_link" ? data.whatsapp.booking_link : data.whatsapp.switches[SWITCH_OF[k]]));
  const waWaiting = waOnKinds.filter((k) => data.whatsapp.templates.some((t) => t.kind === k && t.status !== "APPROVED")).length;
  const waReady = data.whatsapp.api_key && Boolean(data.whatsapp.from && data.whatsapp.waba_id) && Boolean(data.whatsapp.webhook);
  const mailboxOk = Boolean(data.emails.connected?.ok);
  const sheet = data.sheet_sync;

  const rows: { label: string; health: Health; detail: string; tab: TabId }[] = [
    {
      label: "Candidate emails",
      tab: "messages",
      health: !mailboxOk ? "bad" : emailOn ? "ok" : "warn",
      detail: !mailboxOk ? "Mailbox not connected" : `${data.emails.from} · ${emailOn} of ${EMAIL_SWITCHES.length} emails switched on`,
    },
    {
      label: "Candidate WhatsApp",
      tab: "messages",
      health: !waReady || !waOn || waWaiting ? "warn" : "ok",
      detail: !waReady
        ? "Setup not finished"
        : `${waOn} of ${EMAIL_SWITCHES.length + 1} messages switched on${waWaiting ? ` · ${waWaiting} still waiting for Meta approval` : ""}`,
    },
    {
      label: "Interview booking",
      tab: "interviews",
      health: data.booking.calendar_ready ? "ok" : "bad",
      detail: data.booking.calendar_ready
        ? `${data.booking.start}–${data.booking.end} · ${data.booking.days.length} days a week`
        : "Reconnect Google Calendar once",
    },
    {
      label: "Recording summaries (Gemini)",
      tab: "interviews",
      health: data.recordings.gemini ? "ok" : "warn",
      detail: data.recordings.gemini ? "Ready" : "Not set up yet",
    },
    {
      label: "Google Calendar",
      tab: "system",
      health: data.google.connected_at ? "ok" : "bad",
      detail: data.google.connected_at ? `Connected ${formatMalaysiaShort(data.google.connected_at)}` : "Not connected",
    },
    {
      label: "Google Sheet sync",
      tab: "system",
      health: !sheet.configured || !sheet.last ? "warn" : sheet.last.ok ? "ok" : "bad",
      detail: !sheet.configured
        ? "Not set up"
        : sheet.last
          ? sheet.last.ok
            ? `Last sync ${formatMalaysiaShort(sheet.last.finished_at)}`
            : `Last sync failed ${formatMalaysiaShort(sheet.last.finished_at)}`
          : "Not synced yet",
    },
    {
      label: "AI help",
      tab: "system",
      health: !data.ai.configured ? "warn" : data.ai.used >= data.ai.limit ? "warn" : "ok",
      detail: data.ai.configured ? `${data.ai.used} of ${data.ai.limit} uses this month` : "Not set up yet",
    },
    {
      label: "Daily backup",
      tab: "system",
      health: !data.backup ? "warn" : !data.backup.ok ? "bad" : data.backup.missingFiles ? "warn" : "ok",
      detail: !data.backup
        ? "No backups yet"
        : data.backup.ok
          ? `Last backup ${formatMalaysiaShort(data.backup.finished_at)}${data.backup.missingFiles ? ` · ${data.backup.missingFiles} files missing` : ""}`
          : `Last backup failed ${formatMalaysiaShort(data.backup.finished_at)}`,
    },
  ];
  const launchOk = Object.values(data.readiness).every(Boolean);

  return (
    <>
      <section className="rounded-xl border">
        <ul className="divide-y text-sm">
          {rows.map((r) => (
            <li key={r.label}>
              <button type="button" onClick={() => onOpen(r.tab)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50">
                <StatusIcon health={r.health} />
                <span className="w-48 shrink-0 font-medium max-sm:w-auto">{r.label}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground max-sm:hidden">{r.detail}</span>
                <span className="text-xs text-muted-foreground max-sm:ml-auto">Open ›</span>
              </button>
              <p className="-mt-2 px-11 pb-3 text-xs text-muted-foreground sm:hidden">{r.detail}</p>
            </li>
          ))}
        </ul>
      </section>

      <Card
        title="Launch checks"
        description={data.origins.public === data.origins.admin ? `Careers site and admin: ${data.origins.public}` : `Careers site: ${data.origins.public} · Admin: ${data.origins.admin}`}
      >
        {launchOk && <p className="text-success">All {Object.keys(data.readiness).length} checks passed.</p>}
        <ul className="space-y-1.5">
          {Object.entries(data.readiness).map(([k, ok]) => (
            <li key={k} className={cn("flex items-center gap-2", ok ? "text-muted-foreground" : "text-danger")}>
              <StatusIcon health={ok ? "ok" : "bad"} />
              {READY_LABELS[k] || k}: {ok ? "Ready" : "Incomplete"}
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

function GoogleCard({ google, onChanged }: { google: Settings["google"]; onChanged: () => void }) {
  const disconnect = async () => {
    if (!confirm("Disconnect Google Calendar? You will need to reconnect it to create calendar events.")) return;
    await api("/api/admin/google/disconnect", { method: "POST" });
    onChanged();
  };
  return (
    <Card title="Google Calendar" description="Creates the interview events and checks when interviewers are free.">
      {google.connected_at ? (
        <p>
          Connected
          {google.email ? (
            <>
              {" "}
              as <b>{google.email}</b>
            </>
          ) : (
            ""
          )}{" "}
          ({formatMalaysiaShort(google.connected_at)})
          <button className="ml-2 text-muted-foreground underline" onClick={disconnect}>
            Disconnect
          </button>
        </p>
      ) : (
        <p className="text-muted-foreground">Connect the company’s hiring Google account.</p>
      )}
      <p className="truncate text-xs text-muted-foreground" title={google.calendar_id}>
        Hiring calendar: {google.calendar_id || "Not set"}
      </p>
      {google.configured ? (
        <Button asChild variant={google.connected_at ? "outline" : "default"}>
          <a href="/api/admin/google/connect">{google.connected_at ? "Reconnect" : "Connect Google Calendar"}</a>
        </Button>
      ) : (
        <>
          <ErrorText error="Google sign-in is not finished, so Calendar cannot be connected yet. Ask your developer to finish the setup." />
          <DevNote>Set the GOOGLE_CLIENT_SECRET and TOKEN_ENCRYPTION_KEY secrets.</DevNote>
        </>
      )}
    </Card>
  );
}

function BackupCard({ backup, onChanged }: { backup: Settings["backup"]; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const runBackup = async () => {
    setBusy(true);
    try {
      await api("/api/admin/backup/run", { method: "POST" });
      toast.success("Backup complete");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  return (
    <Card title="Daily backup" description={"Database and resumes are copied to the backup bucket every day at 2 am. Database copies are kept for 30 days."}>
      {backup ? (
        backup.ok ? (
          <p>
            Last backup: {formatMalaysiaShort(backup.finished_at)} · {backup.rows} rows · {backup.resumesTotal} resumes ({backup.resumesCopied} new)
            {backup.recordingsTotal !== undefined && ` · ${backup.recordingsTotal} recordings (${backup.recordingsCopied} new)`}
          </p>
        ) : (
          <ErrorText error={`Last backup failed (${formatMalaysiaShort(backup.finished_at)}): ${backup.error}`} />
        )
      ) : (
        <p className="text-muted-foreground">No backups yet.</p>
      )}
      <Button variant="outline" disabled={busy} onClick={runBackup}>
        {busy ? "Backing up…" : "Back up now"}
      </Button>
    </Card>
  );
}

function RecordingsCard({ rec }: { rec: Settings["recordings"] }) {
  return (
    <Card title="Interview recordings (AI summary)" description="Upload a recording on the interview card. Gemini writes a transcript and a summary.">
      <ul className="space-y-1.5">
        <li className="flex items-center gap-2">
          <StatusIcon health={rec.gemini ? "ok" : "warn"} />
          AI transcripts: {rec.gemini ? "Ready" : "not set up yet"}
        </li>
        <li className="flex items-center gap-2">
          <StatusIcon health={rec.google_ready ? "ok" : "warn"} />
          Google Meet recordings (optional): {rec.google_ready ? "Ready" : "not used (reconnect Google Calendar to allow it)"}
        </li>
      </ul>
      {rec.gemini && <GeminiTest />}
      {!rec.gemini && <p className="text-xs text-muted-foreground">Until this is set up, the summary uses Google Meet’s own transcript.</p>}
      <DevNote>
        {rec.gemini ? `Gemini model: ${rec.model}` : `Add the GEMINI_API_KEY secret (a billed Gemini key). Current model: ${rec.model}`}
      </DevNote>
      <p className="text-xs text-muted-foreground">
        Meet recordings need the connected Google account’s plan to allow recording. HR can always paste a transcript on the interview card instead.
      </p>
    </Card>
  );
}

function ManualWhatsappCard({ data, onSaved }: { data: Settings; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [tplLang, setTplLang] = useState<Lang>("zh");
  const saveTemplates = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    try {
      const f = new FormData(e.currentTarget);
      const pick = (lang: Lang) => Object.fromEntries(TEMPLATE_KEYS.map((k) => [k, String(f.get(`${lang}:${k}`) ?? "")]));
      await api("/api/admin/settings/templates", {
        method: "PUT",
        json: { zh: pick("zh"), en: pick("en") },
      });
      toast.success("Manual WhatsApp text saved");
      onSaved();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const changed = TEMPLATE_KEYS.filter((k) => (["zh", "en"] as Lang[]).some((l) => data.templates[l][k] !== data.default_templates[l][k])).length;
  return (
    <Card
      title="Manual WhatsApp (HR sends from the phone)"
      description="Not automatic. When HR presses a WhatsApp button on an interview card, this text opens in HR’s own WhatsApp to check and send."
    >
      <details className="group rounded-lg border">
        <summary className="cursor-pointer px-3 py-2 font-medium">
          Edit the text{" "}
          <span className="font-normal text-muted-foreground">
            ({changed ? `${changed} of ${TEMPLATE_KEYS.length} changed from the default` : "using the default text"})
          </span>
        </summary>
        <div className="space-y-4 border-t p-3">
          <p className="text-xs text-muted-foreground">
            The language matches the application. Fields: {TEMPLATE_VARIABLES.map((v) => `{${v}}`).join("  ")}. {"{hr_name}"} is the person sending. Leave blank
            to use the default.
          </p>
          <div role="tablist" className="flex w-fit gap-1 rounded-lg bg-muted p-0.5">
            {(["zh", "en"] as Lang[]).map((l) => (
              <button
                key={l}
                type="button"
                role="tab"
                aria-selected={tplLang === l}
                onClick={() => setTplLang(l)}
                className={cn("rounded-md px-3 py-1 text-xs font-medium", tplLang === l ? "bg-background shadow-sm" : "text-muted-foreground")}
              >
                {l === "zh" ? "Chinese" : "English"}
              </button>
            ))}
          </div>
          <form className="space-y-4" onSubmit={saveTemplates}>
            {(["zh", "en"] as Lang[]).map((l) => (
              <div key={l} className={cn("space-y-4", tplLang !== l && "hidden")}>
                {TEMPLATE_KEYS.map((k) => (
                  <Field key={k} label={TEMPLATE_LABELS[k]}>
                    <Textarea
                      name={`${l}:${k}`}
                      rows={7}
                      maxLength={2000}
                      lang={l === "en" ? "en" : "zh-Hans"}
                      className="font-mono text-xs"
                      defaultValue={data.templates[l][k] === data.default_templates[l][k] ? "" : data.templates[l][k]}
                      placeholder={data.default_templates[l][k]}
                    />
                  </Field>
                ))}
              </div>
            ))}
            <Button disabled={busy}>Save (both languages)</Button>
          </form>
        </div>
      </details>
    </Card>
  );
}

function AiCard({ ai, onChanged }: { ai: AiInfo; onChanged: () => void }) {
  const [limit, setLimit] = useState(String(ai.limit));
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/api/admin/settings/ai", {
        method: "PUT",
        json: { monthly_limit: Number(limit) },
      });
      toast.success("AI limit saved");
      onChanged();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card
      title="AI help"
      description={`Drafts job descriptions and summarises resumes (through ${ai.provider === "openrouter" ? "OpenRouter" : "OpenAI"}). The tracker tries to hide email, phone and IC numbers in resumes first; text you paste into the job editor is sent as it is.`}
    >
      {ai.configured ? (
        <p>
          Ready · this month: {ai.used} of {ai.limit} uses
        </p>
      ) : (
        <ErrorText error="AI help is not set up yet. Ask your developer to add the AI key." />
      )}
      <DevNote>
        {ai.provider === "openrouter" ? "OpenRouter (testing)" : "OpenAI"} · model {ai.model}
        {!ai.configured && ` · add the ${ai.provider === "openrouter" ? "OPENROUTER_API_KEY" : "OPENAI_API_KEY"} secret`}
      </DevNote>
      <form onSubmit={save} className="flex flex-wrap items-end gap-2">
        <Field label="Monthly limit (uses)" hint="When reached, AI help stops until next month. 0 turns it off.">
          <Input type="number" min={0} max={100000} value={limit} onChange={(e) => setLimit(e.target.value)} className="w-32" />
        </Field>
        <Button type="submit" variant="outline" disabled={busy || !/^\d+$/.test(limit)}>
          Save
        </Button>
      </form>
    </Card>
  );
}

function SheetSyncCard({ sync, onChanged }: { sync: SheetSync; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const url = sync.spreadsheet_id ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sync.spreadsheet_id)}/edit` : "";
  const run = async () => {
    setBusy(true);
    try {
      const r = await api<{ sheet_sync: SheetSync }>("/api/admin/sheet-sync/run", { method: "POST" });
      if (r.sheet_sync.last?.ok) toast.success(`Synced ${r.sheet_sync.last.rows} applications`);
      else toast.error(r.sheet_sync.last?.error || "Sync failed");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  return (
    <Card
      title="Google Sheet sync"
      description={
        <>
          Copies every application to the “All candidates” tab of the Google Sheet about every 10 minutes. Edits in that tab are overwritten;
          the other tabs in the sheet are left alone.
        </>
      }
    >
      {url && (
        <p>
          <a href={url} target="_blank" rel="noopener noreferrer" className="underline">
            Open the Google Sheet
          </a>
        </p>
      )}
      {!sync.configured ? (
        <>
          <ErrorText
            error={
              sync.has_key && !sync.key_valid
                ? "The Sheet sync key is broken, so nothing is copied to the Sheet. Ask your developer to set it again."
                : "Sheet sync is not set up yet. Ask your developer to add the Sheet sync key."
            }
          />
          <DevNote>
            {sync.has_key && !sync.key_valid
              ? "GOOGLE_SHEETS_SA_KEY is not a valid service account JSON key file."
              : "Add the Google service account JSON key as the GOOGLE_SHEETS_SA_KEY secret, then share the spreadsheet with the service account email as an Editor."}
          </DevNote>
        </>
      ) : (
        <>
          <p className="text-muted-foreground">
            Share the Google Sheet with this email as an Editor, or sync cannot write to it: <span className="font-mono text-xs break-all">{sync.service_account}</span>
          </p>
          {sync.last ? (
            sync.last.ok ? (
              <p>
                Last sync: {formatMalaysiaShort(sync.last.finished_at)} · {sync.last.rows} applications
                {sync.last.tabs ? ` · ${sync.last.tabs} tabs` : ""}
              </p>
            ) : (
              <ErrorText error={`Last sync failed (${formatMalaysiaShort(sync.last.finished_at)}): ${sync.last.error}`} />
            )
          ) : (
            <p className="text-muted-foreground">Not synced yet.</p>
          )}
          <Button variant="outline" disabled={busy} onClick={run}>
            {busy ? "Syncing…" : "Sync now"}
          </Button>
        </>
      )}
    </Card>
  );
}

function PhoneScriptCard({ initial, onSaved }: { initial: string; onSaved: () => void }) {
  const [script, setScript] = useState(initial);
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/api/admin/settings/phone-script", {
        method: "PUT",
        json: { script },
      });
      toast.success("Phone screen script saved");
      onSaved();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Phone screen script" description="HR can open this during a phone screen on the candidate’s page. Leave blank to hide it.">
      <form onSubmit={save} className="space-y-3">
        <Textarea
          rows={10}
          maxLength={30000}
          value={script}
          onChange={(e) => setScript(e.target.value)}
          placeholder="e.g. How to start the call, questions to ask and what to look for in each role"
        />
        <Button size="sm" disabled={busy}>
          Save script
        </Button>
      </form>
    </Card>
  );
}

function linesOf(v: string) {
  return v
    .split(/\r?\n/)
    .map((x) => x.replace(/^\s*(?:[-–—•·*]|\d{1,2}[.)、])\s*/, "").trim())
    .filter(Boolean);
}

function CareersCard({ initial, onSaved }: { initial: Settings["careers"]; onSaved: () => void }) {
  const [departments, setDepartments] = useState(initial.departments.join("\n"));
  const [zh, setZh] = useState(initial.defaultBenefits.zh.join("\n"));
  const [en, setEn] = useState(initial.defaultBenefits.en.join("\n"));
  const [busy, setBusy] = useState(false);
  const [newDep, setNewDep] = useState("");
  const addDep = () => {
    if (!newDep.trim()) return;
    setDepartments((d) => [d.trim(), newDep.trim()].filter(Boolean).join("\n"));
    setNewDep("");
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/api/admin/settings/careers", {
        method: "PUT",
        json: {
          departments: linesOf(departments),
          default_benefits: { zh: linesOf(zh), en: linesOf(en) },
        },
      });
      toast.success("Careers site settings saved");
      onSaved();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Careers site" description="Departments show in the job editor and the talent pool. Company benefits can be added to any job.">
      <form className="space-y-4" onSubmit={save}>
        <Field label="Department" hint="Enter one per line. Existing jobs keep their department names.">
          <Textarea rows={6} value={departments} onChange={(e) => setDepartments(e.target.value)} />
        </Field>
        <div className="flex gap-2">
          <Input
            value={newDep}
            onChange={(e) => setNewDep(e.target.value)}
            onKeyDown={(e) => {
              // Enter adds the department instead of saving the whole form.
              if (e.key !== "Enter") return;
              e.preventDefault();
              addDep();
            }}
            placeholder="Add a department"
            className="h-8"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!newDep.trim()}
            onClick={addDep}
          >
            Add
          </Button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Company benefits (Chinese)" hint="One item per line">
            <Textarea rows={8} value={zh} onChange={(e) => setZh(e.target.value)} />
          </Field>
          <Field label="Company benefits (English)" hint="One per line. Empty = show Chinese.">
            <Textarea rows={8} lang="en" value={en} onChange={(e) => setEn(e.target.value)} />
          </Field>
        </div>
        <Button disabled={busy}>Save</Button>
      </form>
    </Card>
  );
}

function GeminiTest() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string>("");
  const [error, setError] = useState<Error | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    setResult("");
    try {
      const r = await api<{ model: string; audio: boolean; ms: number }>("/api/admin/settings/recordings/test", { method: "POST" });
      setResult(
        `Gemini answered (${r.model}, ${(r.ms / 1000).toFixed(1)} s)${r.audio ? ", and it received the test audio." : ", but it did not say it received the test audio."}`,
      );
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-1">
      <Button variant="outline" size="sm" disabled={busy} onClick={run}>
        {busy ? "Testing…" : "Test Gemini"}
      </Button>
      {result && <p className="text-xs text-success">{result}</p>}
      {error && <ErrorText error={error} />}
    </div>
  );
}
