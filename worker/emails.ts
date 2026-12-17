// automatic candidate emails.
// Events (application received, Interview booked / changed / cancelled, status → Rejected) put a row in
// "messages" with a send time. A sender (right away, and every 10 minutes from cron) sends what is due from
// the HR Gmail. The subject and body are filled in at send time, so they use the latest Interview details,
// and every rule is checked again then (switch still on, candidate not opted out, Interview not cancelled,
// still Rejected, ...). Each switch is off until Admin turns it on in Settings.

import { greetingName } from "../shared/form";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { requireRole } from "./auth";
import { MailError, emailFrom, gmailAuthUrl, gmailConnection, sendGmail } from "./gmail";
import { Problem, getSetting, logStatement, now, putSetting, sha256, uid } from "./lib";
import {
  RECORDING_NOTE,
  DEFAULT_EMAILS,
  EMAIL_KINDS,
  EMAIL_SWITCHES,
  SWITCH_OF,
  type EmailKind,
  type EmailSwitch,
  type EmailTemplate,
} from "../shared/emailTemplates";
import { messageValues, renderTemplate } from "../shared/whatsapp";
import { bookingUrl } from "./booking";
import { composeEmail } from "./emailHtml";
import { fillText, messageSettings } from "./messages";
import { WA_TRANSIENT, WaError, e164, sendWaTemplate, waReady, waRendered, waTemplateApproved } from "./whatsapp";
import type { Env, Interview, Staff } from "./types";
import { BRAND } from "../shared/brand";

type App = { Bindings: Env; Variables: { user: Staff } };
type C = Context<App>;
type BodyFn = <T extends z.ZodTypeAny>(c: C, schema: T) => Promise<z.infer<T>>;
type Lang = "en" | "zh";

export const DEFAULT_REJECTION_DAYS = 3;

const MAX_ATTEMPTS = 3;

// ---------------------------------------------------------------- settings

export async function emailSettings(env: Env) {
  const raw = await getSetting(env, "email_settings");
  let x: { switches?: Partial<Record<EmailSwitch, boolean>>; rejection_days?: number } = {};
  try {
    x = raw ? JSON.parse(raw) : {};
  } catch {
    x = {};
  }
  const switches = Object.fromEntries(EMAIL_SWITCHES.map((k) => [k, Boolean(x.switches?.[k])])) as Record<EmailSwitch, boolean>;
  return { switches, rejection_days: Number.isInteger(x.rejection_days) ? (x.rejection_days as number) : DEFAULT_REJECTION_DAYS };
}

export async function emailTemplates(env: Env): Promise<Record<Lang, Record<EmailKind, EmailTemplate>>> {
  const raw = await getSetting(env, "email_templates");
  let saved: Partial<Record<Lang, Partial<Record<EmailKind, Partial<EmailTemplate>>>>> = {};
  try {
    saved = raw ? JSON.parse(raw) : {};
  } catch {
    saved = {};
  }
  const out = { en: {}, zh: {} } as Record<Lang, Record<EmailKind, EmailTemplate>>;
  for (const lang of ["en", "zh"] as Lang[])
    for (const k of EMAIL_KINDS)
      out[lang][k] = {
        subject: saved[lang]?.[k]?.subject?.trim() || DEFAULT_EMAILS[lang][k].subject,
        body: saved[lang]?.[k]?.body?.trim() || DEFAULT_EMAILS[lang][k].body,
      };
  return out;
}

async function switchOn(env: Env, kind: EmailKind) {
  return (await emailSettings(env)).switches[SWITCH_OF[kind]];
}

// ---------------------------------------------------------------- queue

/** WhatsApp only to candidates who agreed to WhatsApp contact and did not ask us to stop. */
async function waAllowed(env: Env, applicationId: string) {
  const c = await env.DB.prepare(
    "SELECT c.whatsapp_consent, c.whatsapp_opt_out, COALESCE(a.applicant_phone, c.phone) AS phone FROM applications a JOIN candidates c ON c.id=a.candidate_id WHERE a.id=?",
  )
    .bind(applicationId)
    .first<{ whatsapp_consent: number; whatsapp_opt_out: number; phone: string }>();
  return Boolean(c && c.whatsapp_consent && !c.whatsapp_opt_out && e164(c.phone));
}

type Channel = "email" | "whatsapp";
const CHANNELS: Channel[] = ["email", "whatsapp"];

/** Queues the email and, when switched on, the same notice on WhatsApp (or only the channels given). */
async function enqueue(env: Env, kind: EmailKind, applicationId: string, sendAt: number, interviewId: string | null = null, by = "system", only: Channel[] = CHANNELS) {
  let queued = false;
  if (only.includes("email") && (await switchOn(env, kind)) && (await gmailConnection(env))) {
    await env.DB.prepare("INSERT INTO messages(id,application_id,interview_id,kind,send_at,created_by,created_at) VALUES (?,?,?,?,?,?,?)")
      .bind(uid(), applicationId, interviewId, kind, sendAt, by, now())
      .run();
    queued = true;
  }
  const wa = await waReady(env);
  if (only.includes("whatsapp") && wa?.switches[SWITCH_OF[kind]] && (await waAllowed(env, applicationId))) {
    await env.DB.prepare("INSERT INTO messages(id,application_id,interview_id,kind,channel,send_at,created_by,created_at) VALUES (?,?,?,?,'whatsapp',?,?,?)")
      .bind(uid(), applicationId, interviewId, kind, sendAt, by, now())
      .run();
    queued = true;
  }
  return queued;
}

async function cancelQueued(env: Env, where: string, ...args: unknown[]) {
  await env.DB.prepare(`UPDATE messages SET status='cancelled', error='Superseded' WHERE status='queued' AND ${where}`)
    .bind(...args)
    .run();
}

/** HR ticked "Email the link to the candidate": sent even if the Interview emails switch is off. */
export async function enqueueBookingEmail(env: Env, applicationId: string, bookingId: string, by: string) {
  await env.DB.prepare("INSERT INTO messages(id,application_id,booking_id,kind,send_at,created_by,created_at) VALUES (?,?,?,'booking_link',?,?,?)")
    .bind(uid(), applicationId, bookingId, now(), by, now())
    .run();
}

/** The booking link on WhatsApp too, when Settings say so and the candidate agreed to WhatsApp. */
export async function enqueueBookingWhatsapp(env: Env, applicationId: string, bookingId: string, by: string) {
  const wa = await waReady(env);
  if (!wa?.booking_link || !(await waAllowed(env, applicationId))) return false;
  await env.DB.prepare("INSERT INTO messages(id,application_id,booking_id,kind,channel,send_at,created_by,created_at) VALUES (?,?,?,'booking_link','whatsapp',?,?,?)")
    .bind(uid(), applicationId, bookingId, now(), by, now())
    .run();
  return true;
}

export async function onApplicationReceived(env: Env, applicationId: string) {
  return enqueue(env, "received", applicationId, now());
}

/** Reminder times still worth sending: one that would go out within ~30 minutes of the invitation is skipped. */
/** Reminder times still worth sending (hours set on the Message flows page, default 24 and 2 before). */
async function reminderTimes(env: Env, i: Pick<Interview, "start_at">) {
  const { reminder_hours } = await messageSettings(env);
  return reminder_hours.map((h) => i.start_at - h * 3600000).filter((at) => at > now() + 1800000);
}

async function queueReminders(env: Env, i: Interview, by: string) {
  for (const at of await reminderTimes(env, i)) await enqueue(env, "reminder", i.application_id, at, i.id, by);
}

export async function onInterviewScheduled(env: Env, i: Interview, by: string) {
  await enqueue(env, "interview_invite", i.application_id, now(), i.id, by);
  await queueReminders(env, i, by);
}

/** Was the candidate told about this Interview on this channel (email and WhatsApp are separate)? */
async function toldOn(env: Env, interviewId: string, channel: Channel) {
  return Boolean(
    await env.DB.prepare(
      "SELECT 1 FROM messages WHERE interview_id=? AND channel=? AND kind IN ('interview_invite','interview_reschedule') AND status IN ('sent','sending') LIMIT 1",
    )
      .bind(interviewId, channel)
      .first(),
  );
}

/** changed: the candidate-facing details (time, length, format, address) changed. */
export async function onInterviewUpdated(env: Env, i: Interview, changed: boolean, by: string) {
  if (!changed) return;
  const told = { email: await toldOn(env, i.id, "email"), whatsapp: await toldOn(env, i.id, "whatsapp") };
  // Not told yet: just replace the pending invitation with one that has the new details.
  await cancelQueued(env, "interview_id=? AND kind IN ('interview_invite','interview_reschedule','reminder')", i.id);
  for (const ch of CHANNELS) await enqueue(env, told[ch] ? "interview_reschedule" : "interview_invite", i.application_id, now(), i.id, by, [ch]);
  await queueReminders(env, i, by);
}

export async function onInterviewCancelled(env: Env, i: Interview, by: string) {
  const told = { email: await toldOn(env, i.id, "email"), whatsapp: await toldOn(env, i.id, "whatsapp") };
  await cancelQueued(env, "interview_id=?", i.id);
  // Only write "cancelled" on a channel where the candidate was told about the Interview.
  for (const ch of CHANNELS) if (told[ch]) await enqueue(env, "interview_cancel", i.application_id, now(), i.id, by, [ch]);
}

async function hadInterview(env: Env, applicationId: string) {
  return Boolean(
    await env.DB.prepare(
      `SELECT 1 FROM interviews i WHERE i.application_id=? AND (i.status='completed'
         OR EXISTS (SELECT 1 FROM interview_feedback f WHERE f.interview_id=i.id)) LIMIT 1`,
    )
      .bind(applicationId)
      .first(),
  );
}

export async function onStatusChanged(env: Env, applicationId: string, from: string, to: string, by: string) {
  if (from === "rejected" && to !== "rejected") await cancelQueued(env, "application_id=? AND kind='rejection'", applicationId);
  // Rejected or withdrawn: no more Interview invitations or reminders.
  if (to === "rejected" || to === "withdrawn")
    await cancelQueued(env, "application_id=? AND kind IN ('interview_invite','interview_reschedule','reminder')", applicationId);
  // The not-selected message is never automatic any more (2026-12-02): HR sends it from the applicant page.
}

/** Can HR send the not-selected message now? Only after an Interview, only while Rejected, once per channel. */
export async function rejectionState(env: Env, applicationId: string) {
  const a = await env.DB.prepare("SELECT status FROM applications WHERE id=?").bind(applicationId).first<{ status: string }>();
  const { results } = await env.DB.prepare(
    "SELECT channel, status FROM messages WHERE application_id=? AND kind='rejection' AND status IN ('queued','sending','sent')",
  )
    .bind(applicationId)
    .all<{ channel: string; status: string }>();
  const done = results.map((r) => r.channel || "email");
  if (!a || a.status !== "rejected") return { can_send: false, reason: "The status is not Rejected.", sent: done };
  if (!(await hadInterview(env, applicationId)))
    return { can_send: false, reason: "The message thanks them for the interview, so it is only for candidates who had one.", sent: done };
  // Once it went out on any channel, it counts as told (HR can still write to them by hand).
  if (done.length) return { can_send: false, reason: "Already sent.", sent: done };
  return { can_send: true, reason: "", sent: done };
}

/** HR pressed "Send not-selected message": queue it now on every channel that is switched on and not sent yet. */
export async function sendRejection(env: Env, applicationId: string, by: string) {
  const st = await rejectionState(env, applicationId);
  if (!st.can_send) throw new Problem(409, "REJECTION_NOT_ALLOWED", st.reason);
  const channels = CHANNELS.filter((ch) => !st.sent.includes(ch));
  let queued = false;
  for (const ch of channels) if (await enqueue(env, "rejection", applicationId, now(), null, by, [ch])) queued = true;
  if (!queued)
    throw new Problem(409, "REJECTION_NOT_SENT", "Nothing was sent: the “Not selected” switch is off (Settings → Candidate messages), or the candidate asked us to stop emails and WhatsApp.");
}

// ---------------------------------------------------------------- sending

interface Rendered {
  to: string;
  bcc: string[];
  subject: string;
  body: string;
  html?: string;
  lang: Lang;
}

/** Fills in the email, or returns the reason it should not be sent / should wait. */
export interface WaRendered {
  wa: true;
  to: string;
  lang: Lang;
  values: Record<string, string>;
  preview: string;
}

export async function renderMessage(
  env: Env,
  m: { kind: EmailKind; application_id: string; interview_id: string | null; booking_id?: string | null; created_at: number; channel?: string },
): Promise<Rendered | WaRendered | { skip: string } | { wait: true }> {
  const wa = m.channel === "whatsapp";
  const a = await env.DB.prepare(
    `SELECT a.id, a.status, a.lang, COALESCE(a.applicant_name, c.name) AS name, a.details_json, c.email, c.email_opt_out,
            c.whatsapp_consent, c.whatsapp_opt_out, COALESCE(a.applicant_phone, c.phone) AS phone,
            j.title, j.title_en, j.kind AS job_kind, j.hod_staff_id
     FROM applications a JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id WHERE a.id=?`,
  )
    .bind(m.application_id)
    .first<Record<string, any>>();
  if (!a) return { skip: "Application deleted" };
  if (wa) {
    if (!a.whatsapp_consent || a.whatsapp_opt_out) return { skip: "Candidate did not agree to WhatsApp, or asked us to stop" };
    if (!e164(a.phone)) return { skip: "No valid phone number" };
    const s = await waReady(env);
    if (!s) return { skip: "WhatsApp is not set up" };
    if (m.kind === "booking_link" ? !s.booking_link : !s.switches[SWITCH_OF[m.kind]]) return { skip: "This WhatsApp message is switched off" };
    if (!(await waTemplateApproved(env, m.kind, a.lang === "zh" ? "zh" : "en"))) return { skip: "The WhatsApp template is not approved by Meta yet" };
  } else {
    if (a.email_opt_out) return { skip: "Candidate asked not to receive emails" };
    if (m.kind !== "booking_link" && !(await switchOn(env, m.kind))) return { skip: "This email type is switched off" };
  }
  const lang: Lang = a.lang === "zh" ? "zh" : "en";
  const jobTitle = lang === "en" ? a.title_en || a.title : a.title;
  const name = greetingName(a.name, a.details_json);
  let values: Record<string, string> = { candidate_name: name, job_title: jobTitle };

  if (m.kind === "rejection" && a.status !== "rejected") return { skip: "Status is no longer Rejected" };
  if (m.kind === "booking_link") {
    const link = await env.DB.prepare("SELECT * FROM booking_links WHERE id=?").bind(m.booking_id || "").first<Record<string, any>>();
    if (!link || link.status !== "open" || link.expires_at <= now()) return { skip: "The booking link is no longer open" };
    const v = messageValues(
      { candidate_name: name, hr_name: "", job_title: jobTitle, start_at: link.expires_at, duration_min: link.duration_min, mode: link.mode, meet_link: "", location: link.location },
      lang,
    );
    values = { ...v, booking_link: await bookingUrl(env, link as { token_enc: string }, lang), link_expires: v.date_time };
  }
  if (m.kind !== "rejection" && m.kind !== "interview_cancel" && m.kind !== "received" && ["rejected", "withdrawn"].includes(a.status))
    return { skip: `Application is ${a.status}` };
  if (m.interview_id) {
    const i = await env.DB.prepare("SELECT * FROM interviews WHERE id=?").bind(m.interview_id).first<Interview>();
    if (!i) return { skip: "Interview deleted" };
    if (m.kind !== "interview_cancel" && i.status === "cancelled") return { skip: "Interview cancelled" };
    if (m.kind === "reminder" && (["completed", "no_show"].includes(i.status) || i.start_at <= now())) return { skip: "Interview already started" };
    // Online: wait up to an hour for the Meet link, then send with "link to follow".
    if (m.kind !== "interview_cancel" && i.mode === "online" && !i.meet_link && now() - m.created_at < 3600000) return { wait: true };
    const rec = await env.DB.prepare("SELECT record, declined FROM interview_recordings WHERE interview_id=?").bind(i.id).first<{ record: number; declined: number }>();
    const recorded = i.mode === "online" && Boolean(rec?.record) && !rec?.declined;
    values = {
      ...messageValues(
        { candidate_name: name, hr_name: "", job_title: jobTitle, start_at: i.start_at, duration_min: i.duration_min, mode: i.mode, meet_link: i.meet_link, location: i.location },
        lang,
      ),
      recording_note: recorded ? RECORDING_NOTE[lang] : "",
    };
  }
  if (wa) return { wa: true, to: e164(a.phone), lang, values, preview: await waRendered(env, m.kind, lang, values) };
  values.whatsapp_number = (await messageSettings(env)).contact_whatsapp;
  const t = (await emailTemplates(env))[lang][m.kind];
  const bcc = new Set<string>();
  if (env.EMAIL_BCC) for (const x of env.EMAIL_BCC.split(",")) if (x.trim()) bcc.add(x.trim().toLowerCase());
  if (a.hod_staff_id) {
    const hod = await env.DB.prepare("SELECT email FROM staff WHERE id=? AND active=1 AND role IN ('hod','admin')").bind(a.hod_staff_id).first<{ email: string }>();
    if (hod) bcc.add(hod.email.toLowerCase());
  }
  const to = String(a.email || "").trim();
  bcc.delete(to.toLowerCase());
  bcc.delete(emailFrom(env));
  return {
    to,
    bcc: [...bcc],
    subject: fillText(t.subject, values).replace(/[\r\n]+/g, " ").slice(0, 200),
    ...(await composeEmail(env, lang, fillText(t.body, values), values).then((x) => ({ body: x.text, html: x.html }))),
    lang,
  };
}

const TRANSIENT = /^(GMAIL_TIMEOUT|GMAIL_LIMIT|GMAIL_HTTP_5\d\d)$/;

/** Sends due emails (a few per run). Safe to call from several places: each row is claimed first. */
export async function processDueEmails(env: Env, limit = 20) {
  const t = now();
  // Webhook repeats only come within days.
  await env.DB.prepare("DELETE FROM webhook_events WHERE created_at<?").bind(t - 30 * 86400000).run();
  // A send that never finished (Worker stopped mid-way): don't risk sending twice, ask HR to check.
  await env.DB.prepare("UPDATE messages SET status='failed', error='Interrupted while sending. Check the HR Sent folder, then retry if needed.' WHERE status='sending' AND send_at<?")
    .bind(t - 15 * 60000)
    .run();
  const { results } = await env.DB.prepare("SELECT * FROM messages WHERE status='queued' AND send_at<=? ORDER BY send_at LIMIT ?")
    .bind(t, limit)
    .all<{ id: string; kind: EmailKind; application_id: string; interview_id: string | null; booking_id: string | null; created_at: number; attempts: number; channel: string }>();
  let sent = 0;
  for (const m of results) {
    const claim = await env.DB.prepare("UPDATE messages SET status='sending', attempts=attempts+1, send_at=? WHERE id=? AND status='queued'").bind(now(), m.id).run();
    if (!claim.meta.changes) continue;
    let r: Awaited<ReturnType<typeof renderMessage>>;
    try {
      r = await renderMessage(env, m);
    } catch (e) {
      await env.DB.prepare("UPDATE messages SET status='failed', error=? WHERE id=?").bind(`Could not prepare: ${e instanceof Error ? e.message : "error"}`.slice(0, 300), m.id).run();
      continue;
    }
    if ("wait" in r) {
      await env.DB.prepare("UPDATE messages SET status='queued', attempts=attempts-1, send_at=? WHERE id=?").bind(now() + 10 * 60000, m.id).run();
      continue;
    }
    if ("skip" in r) {
      await env.DB.prepare("UPDATE messages SET status='skipped', error=? WHERE id=?").bind(r.skip, m.id).run();
      continue;
    }
    if ("wa" in r) {
      try {
        const providerId = await sendWaTemplate(env, m, r.to, r.lang, r.values);
        await env.DB.batch([
          env.DB.prepare("UPDATE messages SET status='sent', to_addr=?, lang=?, body=?, provider_id=?, delivery=CASE WHEN delivery='' THEN 'accepted' ELSE delivery END, error='', sent_at=? WHERE id=?").bind(
            r.to, r.lang, r.preview, providerId, now(), m.id,
          ),
          logStatement(env, "system", "whatsapp.sent", m.id, m.application_id, { kind: m.kind }),
        ]);
        sent++;
      } catch (e) {
        const code = e instanceof WaError ? e.code : "SEND_FAILED";
        if (!(e instanceof WaError)) console.error("WhatsApp send failed", e instanceof Error ? e.message : String(e));
        // A timeout may still have been sent: never retry it by itself (HR checks, then "Retry").
        const retry = WA_TRANSIENT.test(code) && m.attempts + 1 < MAX_ATTEMPTS;
        const why = code === "TIMEOUT" ? "YCloud did not answer in time. It may have been sent: check the WhatsApp conversation before pressing Retry." : e instanceof Error ? e.message : "Sending failed.";
        await env.DB.prepare("UPDATE messages SET status=?, to_addr=?, error=?, send_at=? WHERE id=?")
          .bind(retry ? "queued" : "failed", r.to, why.slice(0, 300), retry ? now() + 15 * 60000 : now(), m.id)
          .run();
      }
      continue;
    }
    try {
      const providerId = await sendGmail(env, r);
      await env.DB.batch([
        env.DB.prepare("UPDATE messages SET status='sent', to_addr=?, bcc=?, lang=?, subject=?, body=?, provider_id=?, error='', sent_at=? WHERE id=?").bind(
          r.to, r.bcc.join(", "), r.lang, r.subject, r.body, providerId, now(), m.id,
        ),
        logStatement(env, "system", "email.sent", m.id, m.application_id, { kind: m.kind }),
      ]);
      sent++;
    } catch (e) {
      const code = e instanceof MailError ? e.code : "SEND_FAILED";
      const message = e instanceof MailError ? e.message : "Sending failed.";
      if (!(e instanceof MailError)) console.error("Email send failed", e instanceof Error ? e.message : String(e));
      const retry = TRANSIENT.test(code) && m.attempts + 1 < MAX_ATTEMPTS;
      await env.DB.prepare("UPDATE messages SET status=?, error=?, send_at=? WHERE id=?")
        .bind(retry ? "queued" : "failed", message.slice(0, 300), retry ? now() + 15 * 60000 : now(), m.id)
        .run();
    }
  }
  return sent;
}

/** Sends right away without holding up the request when possible. */
export function kick(c: C) {
  let ctx: { waitUntil(p: Promise<unknown>): void };
  try {
    ctx = c.executionCtx;
  } catch {
    return; // tests: no execution context; the cron sends later
  }
  ctx.waitUntil(processDueEmails(c.env).catch((e) => console.error("Email sender failed", String(e))));
}

// ---------------------------------------------------------------- routes

export async function emailStatus(env: Env) {
  const conn = await gmailConnection(env);
  return {
    from: emailFrom(env),
    from_name: env.EMAIL_FROM_NAME || `${BRAND.name} HR`,
    bcc: (env.EMAIL_BCC || "").split(",").map((x) => x.trim()).filter(Boolean),
    connected: conn ? { email: conn.email, connected_at: conn.connected_at, ok: conn.email === emailFrom(env) } : null,
    google_configured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.TOKEN_ENCRYPTION_KEY),
    ...(await emailSettings(env)),
    templates: await emailTemplates(env),
    defaults: DEFAULT_EMAILS,
  };
}

export async function applicationMessages(env: Env, applicationId: string) {
  const { results } = await env.DB.prepare(
    "SELECT id, kind, channel, status, delivery, send_at, sent_at, to_addr, subject, body, error, created_by FROM messages WHERE application_id=? ORDER BY created_at DESC LIMIT 50",
  )
    .bind(applicationId)
    .all();
  return results;
}

const tplSchema = z.object({ subject: z.string().max(200), body: z.string().max(5000) });
const langTemplates = z.object(Object.fromEntries(EMAIL_KINDS.map((k) => [k, tplSchema])) as Record<EmailKind, typeof tplSchema>);

export function registerEmailRoutes(app: Hono<App>, body: BodyFn) {
  app.get("/api/admin/google/gmail/connect", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    if (!(c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET && c.env.TOKEN_ENCRYPTION_KEY))
      throw new Problem(503, "GOOGLE_NOT_CONFIGURED", "Google setup is incomplete.");
    // The "gmail:" prefix tells the shared Google callback which connection this is.
    const state = `gmail:${uid()}`;
    await c.env.DB.prepare("INSERT INTO oauth_states(hash,actor,expires_at) VALUES (?,?,?)").bind(await sha256(state), u.email, now() + 600000).run();
    return c.redirect(gmailAuthUrl(c.env, state));
  });

  app.post("/api/admin/google/gmail/disconnect", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM integrations WHERE key='gmail_refresh_token'"),
      c.env.DB.prepare("DELETE FROM settings WHERE key='gmail_email'"),
      logStatement(c.env, u.email, "gmail.disconnected", "", null),
    ]);
    return c.json({ emails: await emailStatus(c.env) });
  });

  app.put("/api/admin/settings/emails", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const data = await body(
      c,
      z.object({
        switches: z.object(Object.fromEntries(EMAIL_SWITCHES.map((k) => [k, z.boolean()])) as Record<EmailSwitch, z.ZodBoolean>),
        rejection_days: z.number().int().min(0).max(30),
        templates: z.object({ en: langTemplates, zh: langTemplates }),
      }),
    );
    // Turning an email ON needs the mailbox; turning things off or editing wording never does.
    const before = (await emailSettings(c.env)).switches;
    if (EMAIL_SWITCHES.some((k) => data.switches[k] && !before[k])) {
      const conn = await gmailConnection(c.env);
      if (!conn || conn.email !== emailFrom(c.env))
        throw new Problem(409, "GMAIL_NOT_CONNECTED", `Connect the ${emailFrom(c.env)} mailbox before turning emails on.`);
    }
    // Only keep wording that differs from the default, so improved defaults reach unchanged templates.
    const custom: Record<string, Record<string, EmailTemplate>> = { en: {}, zh: {} };
    for (const lang of ["en", "zh"] as Lang[])
      for (const k of EMAIL_KINDS) {
        const t = data.templates[lang][k];
        const d = DEFAULT_EMAILS[lang][k];
        if (t.subject.trim() !== d.subject || t.body.trim() !== d.body) custom[lang][k] = { subject: t.subject.trim(), body: t.body.trim() };
      }
    await putSetting(c.env, "email_settings", JSON.stringify({ switches: data.switches, rejection_days: data.rejection_days }));
    await putSetting(c.env, "email_templates", JSON.stringify(custom));
    await logStatement(c.env, u.email, "settings.emails", "", null, { switches: data.switches, rejection_days: data.rejection_days }).run();
    return c.json({ emails: await emailStatus(c.env) });
  });

  /** Sends a sample of one email (with made-up Interview details) to the signed-in admin. */
  app.post("/api/admin/settings/emails/test", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const { kind, lang } = await body(c, z.object({ kind: z.enum(EMAIL_KINDS as [EmailKind, ...EmailKind[]]), lang: z.enum(["en", "zh"]) }));
    const t = (await emailTemplates(c.env))[lang][kind];
    const values = messageValues(
      { candidate_name: lang === "zh" ? "陈小明" : "Alex Tan", hr_name: "", job_title: lang === "zh" ? "学生顾问（测试）" : "Student Consultant (test)", start_at: now() + 2 * 86400000, duration_min: 45, mode: "online", meet_link: "https://meet.google.com/abc-defg-hij", location: "" },
      lang,
    );
    Object.assign(values, {
      booking_link: `${(c.env.PUBLIC_ORIGIN || "https://careers.example.com").replace(/\/$/, "")}/book/EXAMPLE`,
      link_expires: values.date_time,
      whatsapp_number: (await messageSettings(c.env)).contact_whatsapp,
      recording_note: "",
    });
    try {
      const mail = await composeEmail(c.env, lang, fillText(t.body, values), values);
      const id = await sendGmail(c.env, {
        to: u.email,
        bcc: [],
        subject: `[TEST] ${fillText(t.subject, values)}`,
        body: mail.text,
        html: mail.html,
      });
      await logStatement(c.env, u.email, "email.test", "", null, { kind, lang }).run();
      return c.json({ ok: true, id, to: u.email });
    } catch (e) {
      if (e instanceof MailError) throw new Problem(502, e.code, e.message);
      throw e;
    }
  });

  app.post("/api/admin/messages/:id/cancel", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const m = await c.env.DB.prepare("SELECT application_id FROM messages WHERE id=?").bind(c.req.param("id")).first<{ application_id: string }>();
    if (!m) throw new Problem(404, "NOT_FOUND", "Email not found.");
    const r = await c.env.DB.prepare("UPDATE messages SET status='cancelled', error=? WHERE id=? AND status='queued'").bind(`Cancelled by ${u.name}`, c.req.param("id")).run();
    if (!r.meta.changes) throw new Problem(409, "NOT_QUEUED", "This email is no longer waiting to be sent.");
    await logStatement(c.env, u.email, "email.cancelled", c.req.param("id"), m.application_id).run();
    return c.json({ messages: await applicationMessages(c.env, m.application_id) });
  });

  /** HR sends the not-selected message (never automatic). */
  app.post("/api/admin/applications/:id/rejection/send", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const id = c.req.param("id");
    await sendRejection(c.env, id, u.email);
    await logStatement(c.env, u.email, "rejection.sent", id, id).run();
    kick(c);
    return c.json({ messages: await applicationMessages(c.env, id), rejection: await rejectionState(c.env, id) });
  });

  /** Retry a failed email, or send a waiting one now. */
  app.post("/api/admin/messages/:id/send-now", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const m = await c.env.DB.prepare("SELECT application_id FROM messages WHERE id=?").bind(c.req.param("id")).first<{ application_id: string }>();
    if (!m) throw new Problem(404, "NOT_FOUND", "Email not found.");
    const r = await c.env.DB.prepare("UPDATE messages SET status='queued', attempts=0, error='', send_at=? WHERE id=? AND status IN ('queued','failed')")
      .bind(now(), c.req.param("id"))
      .run();
    if (!r.meta.changes) throw new Problem(409, "NOT_SENDABLE", "This email was already sent or cancelled.");
    await logStatement(c.env, u.email, "email.send_now", c.req.param("id"), m.application_id).run();
    await processDueEmails(c.env);
    return c.json({ messages: await applicationMessages(c.env, m.application_id) });
  });
}
