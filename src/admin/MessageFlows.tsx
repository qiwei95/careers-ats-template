// Settings → Candidate messages → Message flows: every message the system sends to candidates, grouped by the
// moment it goes out. HR edits the wording here (email, WhatsApp, automatic replies), switches each flow on or
// off, and sends changed WhatsApp texts to Meta for review. The current WhatsApp text keeps sending until Meta
// approves the new one; then the system switches over by itself.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ChevronDown, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { api } from "../api";
import { DEFAULT_EMAILS, EMAIL_LABELS, EMAIL_VARIABLES, type EmailKind, type EmailSwitch, type EmailTemplate } from "../../shared/emailTemplates";
import {
  AUTO_DEFAULTS,
  AUTO_LABELS,
  AUTO_VARIABLES,
  FLOWS,
  FOOTER_DEFAULTS,
  fillText,
  waBodyProblems,
  type AutoKind,
  type EmailBrand,
  type Flow,
  type Lang,
} from "../../shared/messages";
import { WA_BUTTONS, WA_EXAMPLES, WA_PARAMS } from "../../shared/waTemplates";
import { ErrorText, Field, Notice, Pill } from "./ui";
import { BRAND } from "../../shared/brand";

type WaState = { v: number; body: string; name: string; status: string; reason: string; submitted?: boolean };
interface View {
  email: { ready: boolean; from: string; switches: Record<EmailSwitch, boolean>; templates: Record<Lang, Record<EmailKind, EmailTemplate>> };
  whatsapp: {
    ready: boolean;
    switches: Record<EmailSwitch, boolean>;
    booking_link: boolean;
    after_hours_reply: boolean;
    texts: Record<EmailKind, Record<Lang, { live: WaState; next: WaState | null }>>;
    old: string[];
  };
  settings: { footer: Record<Lang, string>; auto: Record<AutoKind, Record<Lang, string>>; brand: EmailBrand; contact_whatsapp: string; reminder_hours: number[] };
  working_hours: Record<Lang, string>;
}

const LANG_LABEL: Record<Lang, string> = { zh: "中文", en: "English" };
const STATUS: Record<string, { text: string; tone: "green" | "blue" | "grey" | "amber" | "red" }> = {
  APPROVED: { text: "Approved by Meta", tone: "green" },
  PENDING: { text: "Meta is reviewing", tone: "blue" },
  SUBMITTED: { text: "Sent to Meta", tone: "blue" },
  IN_APPEAL: { text: "Meta is reviewing", tone: "blue" },
  NOT_SUBMITTED: { text: "Not sent to Meta yet", tone: "grey" },
  DRAFT: { text: "Draft", tone: "amber" },
  REJECTED: { text: "Rejected by Meta", tone: "red" },
  PAUSED: { text: "Paused by Meta", tone: "amber" },
  DISABLED: { text: "Disabled by Meta", tone: "red" },
  ERROR: { text: "Could not send to Meta", tone: "red" },
};

/** Made-up values for previews, in each language. */
function sample(lang: Lang, contact: string, hours: string): Record<string, string> {
  const x = WA_EXAMPLES[lang];
  return {
    ...x,
    duration: "45",
    location_label: lang === "zh" ? "会议链接" : "Meeting link",
    recording_note: "",
    whatsapp_number: contact,
    reschedule_link: x.booking_link,
    working_hours: hours,
  };
}

/** Inserts text at the cursor of a textarea / input and returns the new value. */
function insertAt(el: HTMLTextAreaElement | HTMLInputElement | null, value: string, text: string) {
  if (!el) return value + text;
  const a = el.selectionStart ?? value.length;
  const b = el.selectionEnd ?? value.length;
  requestAnimationFrame(() => {
    el.focus();
    el.setSelectionRange(a + text.length, a + text.length);
  });
  return value.slice(0, a) + text + value.slice(b);
}

function Chips({ names, onPick }: { names: readonly string[]; onPick: (n: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {names.map((n) => (
        <button key={n} type="button" onClick={() => onPick(`{${n}}`)} className="rounded border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-muted">
          {`{${n}}`}
        </button>
      ))}
    </div>
  );
}

function Preview({ text }: { text: string }) {
  return <p className="whitespace-pre-line rounded-lg border border-dashed bg-muted/30 px-3 py-2 text-xs leading-relaxed">{text || "—"}</p>;
}

function LangTabs({ lang, setLang }: { lang: Lang; setLang: (l: Lang) => void }) {
  return (
    <div className="flex gap-1 rounded-lg bg-muted p-0.5">
      {(["zh", "en"] as Lang[]).map((l) => (
        <button key={l} type="button" onClick={() => setLang(l)} className={cn("rounded-md px-3 py-1 text-xs font-medium", lang === l ? "bg-background shadow-sm" : "text-muted-foreground")}>
          {LANG_LABEL[l]}
        </button>
      ))}
    </div>
  );
}

function Toggle({ label, on, disabled, hint, onChange }: { label: string; on: boolean; disabled?: boolean; hint?: string; onChange: (v: boolean) => void }) {
  return (
    <label className={cn("flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm", disabled && !on && "opacity-60")} title={hint}>
      <input type="checkbox" className="size-4" checked={on} disabled={disabled && !on} onChange={(e) => onChange(e.target.checked)} />
      <span className="font-medium">{label}</span>
      <span className={cn("text-xs", on ? "text-success" : "text-muted-foreground")}>{on ? "On" : "Off"}</span>
    </label>
  );
}

// ---------------------------------------------------------------- one email

function EmailEditor({ kind, lang, view, onView }: { kind: EmailKind; lang: Lang; view: View; onView: (v: View) => void }) {
  const saved = view.email.templates[lang][kind];
  const [subject, setSubject] = useState(saved.subject);
  const [body, setBody] = useState(saved.body);
  const [busy, setBusy] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    setSubject(saved.subject);
    setBody(saved.body);
  }, [saved.subject, saved.body]);
  const d = DEFAULT_EMAILS[lang][kind];
  const dirty = subject !== saved.subject || body !== saved.body;
  const isDefault = saved.subject === d.subject && saved.body === d.body;
  const values = sample(lang, view.settings.contact_whatsapp, view.working_hours[lang]);
  const save = async (s: string, b: string, msg: string) => {
    setBusy(true);
    try {
      onView(await api<View>(`/api/admin/messages/email/${kind}`, { method: "PUT", json: { lang, subject: s, body: b } }));
      toast.success(msg);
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
      toast.success(`Test email sent to ${r.to} (saved wording).`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <Field label="Subject">
        <Input value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} lang={lang === "zh" ? "zh-Hans" : "en"} />
      </Field>
      <Field label="Message">
        <Textarea ref={bodyRef} rows={9} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} lang={lang === "zh" ? "zh-Hans" : "en"} />
      </Field>
      <Chips names={EMAIL_VARIABLES.filter((v) => v !== "recording_note")} onPick={(t) => setBody((b) => insertAt(bodyRef.current, b, t))} />
      <details className="text-xs">
        <summary className="cursor-pointer text-muted-foreground">Preview with made-up details (footer and signature are added below every email)</summary>
        <div className="mt-1 space-y-1">
          <p className="font-medium">{fillText(subject, values)}</p>
          <Preview text={fillText(body, values)} />
          {!view.settings.contact_whatsapp && body.includes("{whatsapp_number}") && (
            <p className="text-muted-foreground">No contact WhatsApp number is set (Common settings), so lines with {"{whatsapp_number}"} are left out.</p>
          )}
        </div>
      </details>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy || !dirty} onClick={() => save(subject, body, "Email saved")}>
          Save email
        </Button>
        {dirty && (
          <Button size="sm" variant="ghost" onClick={() => (setSubject(saved.subject), setBody(saved.body))}>
            Undo changes
          </Button>
        )}
        {!isDefault && !dirty && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => confirm("Go back to the original wording for this email?") && save("", "", "Back to the original wording")}>
            <RotateCcw className="size-3.5" /> Original wording
          </Button>
        )}
        <Button size="sm" variant="outline" className="ml-auto" disabled={busy || !view.email.ready} onClick={test} title={view.email.ready ? "" : "Connect the HR mailbox first"}>
          Send me a test
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- one WhatsApp template

function WhatsappEditor({ kind, lang, view, onView }: { kind: EmailKind; lang: Lang; view: View; onView: (v: View) => void }) {
  const s = view.whatsapp.texts[kind][lang];
  const start = s.next?.body ?? s.live.body;
  const [body, setBody] = useState(start);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setBody(start), [start]);
  const problems = body.trim() === start.trim() ? [] : waBodyProblems(kind, body);
  const dirty = body.trim() !== start.trim();
  const values = sample(lang, view.settings.contact_whatsapp, view.working_hours[lang]);
  const call = async (path: string, init: Parameters<typeof api>[1], msg: string) => {
    setBusy(true);
    try {
      const r = await api<View & { errors?: string[] }>(path, init);
      onView(r);
      if (r.errors?.length) toast.error(r.errors.join(" · "));
      else toast.success(msg);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const live = STATUS[s.live.status] || { text: s.live.status, tone: "grey" as const };
  const next = s.next ? STATUS[s.next.status] || { text: s.next.status, tone: "grey" as const } : null;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted-foreground">Sending now:</span>
        <code className="rounded bg-muted px-1">{s.live.name}</code>
        <Pill tone={live.tone}>{live.text}</Pill>
        {s.next && next && (
          <>
            <span className="text-muted-foreground">· New text:</span>
            <code className="rounded bg-muted px-1">{s.next.name}</code>
            <Pill tone={next.tone}>{next.text}</Pill>
          </>
        )}
      </div>
      {s.live.status === "REJECTED" && s.live.reason && <ErrorText error={`Meta: ${s.live.reason}`} />}
      {s.next?.status === "REJECTED" && <ErrorText error={`Meta rejected the new text${s.next.reason ? `: ${s.next.reason}` : ""}. Change it and send again.`} />}
      {s.next && s.next.status !== "DRAFT" && s.next.status !== "REJECTED" && (
        <Notice tone="info">Meta is reviewing the new text (usually minutes to a few hours). The current text keeps sending until it is approved; then the system switches by itself.</Notice>
      )}
      <Textarea ref={ref} rows={5} maxLength={1000} value={body} onChange={(e) => setBody(e.target.value)} lang={lang === "zh" ? "zh-Hans" : "en"} />
      <Chips names={WA_PARAMS[kind]} onPick={(t) => setBody((b) => insertAt(ref.current, b, t))} />
      {problems.length > 0 && <ErrorText error={problems.join(" ")} />}
      <details className="text-xs">
        <summary className="cursor-pointer text-muted-foreground">Preview</summary>
        <div className="mt-1 space-y-1">
          <Preview text={fillText(body, values)} />
          {["interview_invite", "interview_reschedule", "reminder"].includes(kind) && (
            <p className="text-muted-foreground">
              Buttons: 「{WA_BUTTONS[lang][0]}」「{WA_BUTTONS[lang][1]}」
            </p>
          )}
        </div>
      </details>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy || !dirty || problems.length > 0} onClick={() => call(`/api/admin/messages/wa/${kind}`, { method: "PUT", json: { lang, body } }, "Saved as a draft. Send it to Meta when both languages are ready.")}>
          Save draft
        </Button>
        {s.next && !s.next.submitted && !dirty && (
          <>
            <Button size="sm" variant="outline" disabled={busy || !view.whatsapp.ready} onClick={() => call(`/api/admin/messages/wa/${kind}/submit`, { method: "POST" }, "Sent to Meta for review")} title={view.whatsapp.ready ? "Sends this message's drafts (both languages)" : "Set up WhatsApp first"}>
              Send to Meta for review
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => confirm("Throw away this draft and keep the current text?") && call(`/api/admin/messages/wa/${kind}/discard`, { method: "POST", json: { lang } }, "Draft removed")}>
              Discard draft
            </Button>
          </>
        )}
        {dirty && (
          <Button size="sm" variant="ghost" onClick={() => setBody(start)}>
            Undo changes
          </Button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- automatic replies

function AutoEditor({ kind, view, onView }: { kind: AutoKind; view: View; onView: (v: View) => void }) {
  const [lang, setLang] = useState<Lang>("zh");
  const saved = view.settings.auto[kind];
  const [texts, setTexts] = useState(saved);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setTexts(saved), [saved]);
  const dirty = texts.zh !== saved.zh || texts.en !== saved.en;
  const isDefault = saved.zh === AUTO_DEFAULTS[kind].zh && saved.en === AUTO_DEFAULTS[kind].en;
  const save = async (next: Record<Lang, string>, msg: string) => {
    setBusy(true);
    try {
      onView(await api<View>("/api/admin/messages/settings", { method: "PUT", json: { auto: { ...view.settings.auto, [kind]: next } } }));
      toast.success(msg);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const vars = AUTO_VARIABLES[kind];
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{AUTO_LABELS[kind]}</span>
        <span className="text-xs text-muted-foreground">WhatsApp reply · no Meta review needed</span>
        <div className="ml-auto">
          <LangTabs lang={lang} setLang={setLang} />
        </div>
      </div>
      <Textarea ref={ref} rows={3} maxLength={2000} value={texts[lang]} onChange={(e) => setTexts((t) => ({ ...t, [lang]: e.target.value }))} lang={lang === "zh" ? "zh-Hans" : "en"} />
      {vars.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Chips names={vars.map((v) => v.name)} onPick={(t) => setTexts((x) => ({ ...x, [lang]: insertAt(ref.current, x[lang], t) }))} />
          {vars.some((v) => v.required) && <span>Must stay in the text.</span>}
        </div>
      )}
      <Preview text={fillText(texts[lang], sample(lang, view.settings.contact_whatsapp, view.working_hours[lang]))} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || !dirty} onClick={() => save(texts, "Reply saved")}>
          Save reply
        </Button>
        {dirty && (
          <Button size="sm" variant="ghost" onClick={() => setTexts(saved)}>
            Undo changes
          </Button>
        )}
        {!isDefault && !dirty && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => confirm("Go back to the original wording?") && save({ ...AUTO_DEFAULTS[kind] }, "Back to the original wording")}>
            <RotateCcw className="size-3.5" /> Original wording
          </Button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- one flow

function MessageBlock({ kind, view, onView }: { kind: EmailKind; view: View; onView: (v: View) => void }) {
  const [lang, setLang] = useState<Lang>("zh");
  const [channel, setChannel] = useState<"email" | "whatsapp">("email");
  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">{EMAIL_LABELS[kind]}</span>
        <div className="flex gap-1 rounded-lg bg-muted p-0.5">
          {(["email", "whatsapp"] as const).map((c) => (
            <button key={c} type="button" onClick={() => setChannel(c)} className={cn("rounded-md px-3 py-1 text-xs font-medium", channel === c ? "bg-background shadow-sm" : "text-muted-foreground")}>
              {c === "email" ? "Email" : "WhatsApp"}
            </button>
          ))}
        </div>
        <div className="ml-auto">
          <LangTabs lang={lang} setLang={setLang} />
        </div>
      </div>
      {channel === "email" ? (
        <EmailEditor key={`e-${kind}-${lang}`} kind={kind} lang={lang} view={view} onView={onView} />
      ) : (
        <WhatsappEditor key={`w-${kind}-${lang}`} kind={kind} lang={lang} view={view} onView={onView} />
      )}
    </div>
  );
}

function FlowCard({ flow, view, onView, open, onToggle }: { flow: Flow; view: View; onView: (v: View) => void; open: boolean; onToggle: () => void }) {
  const [busy, setBusy] = useState(false);
  const flip = async (channel: "email" | "whatsapp", key: string, on: boolean) => {
    setBusy(true);
    try {
      onView(await api<View>("/api/admin/messages/switch", { method: "PUT", json: { channel, key, on } }));
      toast.success(on ? "Switched on" : "Switched off");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const waOn =
    flow.waSwitch === "booking_link" ? view.whatsapp.booking_link : flow.waSwitch === "after_hours" ? view.whatsapp.after_hours_reply : flow.waSwitch ? view.whatsapp.switches[flow.waSwitch] : false;
  return (
    <section className="rounded-xl border bg-background">
      <button type="button" onClick={onToggle} className="flex w-full items-start gap-3 px-4 py-3 text-left" aria-expanded={open}>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{flow.title}</p>
          <p className="text-xs text-muted-foreground">{flow.when}</p>
        </div>
        <span className="flex shrink-0 gap-1 pt-0.5">
          {flow.emailSwitch && <Pill tone={view.email.switches[flow.emailSwitch] ? "green" : "grey"}>Email {view.email.switches[flow.emailSwitch] ? "on" : "off"}</Pill>}
          {flow.waSwitch && <Pill tone={waOn ? "green" : "grey"}>WhatsApp {waOn ? "on" : "off"}</Pill>}
        </span>
        <ChevronDown className={cn("mt-1 size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="space-y-3 border-t px-4 py-3">
          {(flow.emailSwitch || flow.waSwitch) && (
            <div className="flex flex-wrap gap-2">
              {flow.emailSwitch && (
                <Toggle label="Email" on={view.email.switches[flow.emailSwitch]} disabled={busy || !view.email.ready} hint={view.email.ready ? "" : "Connect the HR mailbox first"} onChange={(v) => flip("email", flow.emailSwitch!, v)} />
              )}
              {flow.waSwitch && <Toggle label="WhatsApp" on={waOn} disabled={busy || !view.whatsapp.ready} hint={view.whatsapp.ready ? "" : "Set up WhatsApp first"} onChange={(v) => flip("whatsapp", flow.waSwitch!, v)} />}
            </div>
          )}
          {flow.note && <p className="text-xs text-muted-foreground">{flow.note}</p>}
          {flow.kinds.map((k) => (
            <MessageBlock key={k} kind={k} view={view} onView={onView} />
          ))}
          {flow.auto.map((k) => (
            <AutoEditor key={k} kind={k} view={view} onView={onView} />
          ))}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- common settings

function CommonCard({ view, onView }: { view: View; onView: (v: View) => void }) {
  const s = view.settings;
  const [contact, setContact] = useState(s.contact_whatsapp);
  const [hours, setHours] = useState(s.reminder_hours.join(", "));
  const [footer, setFooter] = useState(s.footer);
  const [brand, setBrand] = useState(s.brand);
  const [lang, setLang] = useState<Lang>("zh");
  const [busy, setBusy] = useState(false);
  const parsedHours = hours
    .split(/[,，\s]+/)
    .filter(Boolean)
    .map(Number);
  const hoursOk = parsedHours.length >= 1 && parsedHours.length <= 3 && parsedHours.every((h) => Number.isInteger(h) && h >= 1 && h <= 168);
  const save = async () => {
    setBusy(true);
    try {
      onView(await api<View>("/api/admin/messages/settings", { method: "PUT", json: { contact_whatsapp: contact, reminder_hours: parsedHours, footer, brand } }));
      toast.success("Saved");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const field = (k: keyof EmailBrand, label: string, placeholder: string) => (
    <Field label={label}>
      <Input value={String(brand[k] ?? "")} placeholder={placeholder} maxLength={300} onChange={(e) => setBrand((b) => ({ ...b, [k]: e.target.value }))} />
    </Field>
  );
  return (
    <section className="space-y-3 rounded-xl border bg-background px-4 py-3">
      <div>
        <p className="font-semibold">Common to all messages</p>
        <p className="text-xs text-muted-foreground">The WhatsApp number shown in emails, reminder times, the footer and the company signature under every email.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Contact WhatsApp number shown in emails" hint="Fills {whatsapp_number}. Leave empty until the HR WhatsApp number is ready: lines that use it are left out.">
          <Input value={contact} placeholder="+60 11-xxxx xxxx" maxLength={30} onChange={(e) => setContact(e.target.value)} />
        </Field>
        <Field label="Reminders: hours before the interview" hint="Up to 3, e.g. 24, 2">
          <Input value={hours} onChange={(e) => setHours(e.target.value)} className={cn(!hoursOk && "border-destructive")} />
        </Field>
      </div>
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">Email footer</span>
          <div className="ml-auto">
            <LangTabs lang={lang} setLang={setLang} />
          </div>
        </div>
        <Textarea rows={4} maxLength={2000} value={footer[lang]} onChange={(e) => setFooter((f) => ({ ...f, [lang]: e.target.value }))} lang={lang === "zh" ? "zh-Hans" : "en"} />
        {footer[lang] !== FOOTER_DEFAULTS[lang] && (
          <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setFooter((f) => ({ ...f, [lang]: FOOTER_DEFAULTS[lang] }))}>
            Original footer
          </button>
        )}
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">Company signature (under every email)</p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={brand.logo} onChange={(e) => setBrand((b) => ({ ...b, logo: e.target.checked }))} />
          Show the {BRAND.name} logo at the top of emails
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          {field("company", "Company name", `${BRAND.name} …`)}
          {field("address", "Address", "…, Kota Damansara, 47810 Petaling Jaya")}
          {field("website", "Website", "https://…")}
          {field("phone", "Phone", "+60 …")}
          {field("extra", "Another line (optional)", "e.g. registration number")}
        </div>
        <p className="text-xs text-muted-foreground">Empty lines are left out.</p>
      </div>
      <Button size="sm" disabled={busy || !hoursOk} onClick={save}>
        Save common settings
      </Button>
    </section>
  );
}

// ---------------------------------------------------------------- page

export function MessageFlows() {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const load = () =>
    api<View>("/api/admin/messages")
      .then(setView)
      .catch((e) => setError((e as Error).message));
  useEffect(() => {
    load();
  }, []);
  if (error) return <ErrorText error={error} />;
  if (!view) return <p className="text-sm text-muted-foreground">Loading message flows…</p>;
  const cleanup = async (name: string) => {
    if (!confirm(`Delete ${name} at Meta? It is no longer used by any language.`)) return;
    try {
      setView(await api<View>("/api/admin/messages/wa/cleanup", { method: "POST", json: { name } }));
      toast.success("Old version deleted");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const header: ReactNode = (
    <div>
      <h2 className="text-base font-semibold">Message flows</h2>
      <p className="text-sm text-muted-foreground">
        Everything candidates receive, by the moment it goes out. Each message goes in the language the candidate applied in. Email changes and automatic
        replies take effect at once; a changed WhatsApp text goes to Meta for review first.
      </p>
    </div>
  );
  return (
    <div className="space-y-3">
      {header}
      {!view.email.ready && <Notice tone="warning">The HR mailbox is not connected: emails cannot be switched on (see Candidate emails below).</Notice>}
      {!view.whatsapp.ready && <Notice tone="info">WhatsApp is not set up yet: you can edit the texts now; switching on and sending to Meta need the setup below.</Notice>}
      <CommonCard view={view} onView={setView} />
      {FLOWS.map((f) => (
        <FlowCard key={f.id} flow={f} view={view} onView={setView} open={open === f.id} onToggle={() => setOpen(open === f.id ? null : f.id)} />
      ))}
      {view.whatsapp.old.length > 0 && (
        <section className="space-y-2 rounded-xl border px-4 py-3 text-sm">
          <p className="font-semibold">Old WhatsApp versions at Meta</p>
          <p className="text-xs text-muted-foreground">No language uses these any more. Deleting them keeps the Meta account tidy.</p>
          <ul className="space-y-1">
            {view.whatsapp.old.map((n) => (
              <li key={n} className="flex items-center gap-2">
                <code className="rounded bg-muted px-1 text-xs">{n}</code>
                <Button size="sm" variant="ghost" onClick={() => cleanup(n)}>
                  Delete at Meta
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
