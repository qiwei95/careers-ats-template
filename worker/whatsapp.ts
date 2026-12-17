// WhatsApp candidate notifications through YCloud (Meta WhatsApp Cloud API, coexistence with the HR phone app).
//  - Sending: the email queue ("messages") also holds WhatsApp rows (channel='whatsapp'). emails.ts decides what and
//    when; this file sends an approved template (worker → YCloud → Meta → candidate).
//  - Templates: shared/waTemplates.ts. Admin submits them to Meta from Settings; status comes back by webhook.
//  - Webhook (/api/public/whatsapp/webhook, signed by YCloud): delivery status, candidate replies and button
//    presses ("I'll be there" → Interview confirmed; "Change the time" → reply with their own reschedule link),
//    and messages HR sends from the phone app (echoes). Replies show on the applicant page and the Today page.
// Secrets: YCLOUD_API_KEY (Worker secret). The webhook signing secret is created by YCloud when Admin sets up the
// webhook and kept encrypted in "integrations".

import type { Context, Hono } from "hono";
import { z } from "zod";
import { requireRole } from "./auth";
import { bookingSettings, isWorkingTime, workingHoursText } from "./booking";
import { Problem, decrypt, encrypt, getSetting, logStatement, now, putSetting, uid } from "./lib";
import { EMAIL_KINDS, EMAIL_SWITCHES, type EmailKind, type EmailSwitch } from "../shared/emailTemplates";
import { WA_BUTTON_KINDS, WA_LANG_CODE, waParam, waTemplateDefinition, type WaLang } from "../shared/waTemplates";
import { waToMeta, waTemplateNameV } from "../shared/messages";
import { fillText, messageSettings, promoteApproved, saveWaTexts, waLiveName, waTexts, type WaTexts } from "./messages";
import { waNumber } from "../shared/whatsapp";
import type { Env, Interview, Staff } from "./types";
import { BRAND } from "../shared/brand";

type App = { Bindings: Env; Variables: { user: Staff } };
type C = Context<App>;
type BodyFn = <T extends z.ZodTypeAny>(c: C, schema: T) => Promise<z.infer<T>>;

const API = "https://api.ycloud.com/v2";

export class WaError extends Error {
  constructor(public code: string, message = code) {
    super(message);
  }
}

// ---------------------------------------------------------------- settings

export interface WaSettings {
  switches: Record<EmailSwitch, boolean>;
  /** The business number messages are sent from, E.164 (+60…). */
  from: string;
  waba_id: string;
  /** Also send the "pick your time" link by WhatsApp when HR creates a booking link. */
  booking_link: boolean;
  /** Outside working hours, answer a candidate's typed message once a day with "received, HR replies in working hours". */
  after_hours_reply: boolean;
}

export async function waSettings(env: Env): Promise<WaSettings> {
  let x: Partial<WaSettings> = {};
  try {
    x = JSON.parse((await getSetting(env, "whatsapp_settings")) || "{}");
  } catch {
    x = {};
  }
  return {
    switches: Object.fromEntries(EMAIL_SWITCHES.map((k) => [k, Boolean(x.switches?.[k])])) as Record<EmailSwitch, boolean>,
    from: String(x.from || ""),
    waba_id: String(x.waba_id || ""),
    booking_link: Boolean(x.booking_link),
    after_hours_reply: Boolean(x.after_hours_reply),
  };
}

export async function waReady(env: Env) {
  const s = await waSettings(env);
  return Boolean(env.YCLOUD_API_KEY && s.from && s.waba_id) ? s : null;
}

/** E.164 for WhatsApp: "+" and digits. Local numbers (0…) get the default country code from shared/brand.ts. */
export function e164(phone: string) {
  const d = waNumber(phone || "");
  return d.length >= 8 ? `+${d}` : "";
}

export type TemplateState = Record<string, { status: string; reason?: string; at: number }>;
export const stateKey = (name: string, lang: WaLang) => `${name}|${WA_LANG_CODE[lang]}`;

export async function templateStates(env: Env): Promise<TemplateState> {
  try {
    return JSON.parse((await getSetting(env, "whatsapp_templates")) || "{}");
  } catch {
    return {};
  }
}

/** The texts with any newly approved version switched to live (saved when that happens). */
export async function currentWaTexts(env: Env, st?: TemplateState): Promise<WaTexts> {
  const states = st || (await templateStates(env));
  const t = await waTexts(env);
  if (promoteApproved(t, (name, lang) => states[stateKey(name, lang)]?.status || "")) await saveWaTexts(env, t);
  return t;
}

export async function waTemplateApproved(env: Env, kind: EmailKind, lang: WaLang) {
  const st = await templateStates(env);
  const t = await currentWaTexts(env, st);
  return st[stateKey(waLiveName(t, kind, lang), lang)]?.status === "APPROVED";
}

/** The text as the candidate will see it (for the message log). */
export async function waRendered(env: Env, kind: EmailKind, lang: WaLang, values: Record<string, string>) {
  const t = await waTexts(env);
  const named: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) named[k] = waParam(v || "");
  return fillText(t[kind][lang].live.body, named);
}

// ---------------------------------------------------------------- YCloud API

export async function ycloud(env: Env, path: string, init: { method?: string; json?: unknown } = {}) {
  if (!env.YCLOUD_API_KEY) throw new WaError("NOT_CONFIGURED", "WhatsApp is not set up (secret YCLOUD_API_KEY).");
  let r: Response;
  try {
    r = await fetch(`${API}${path}`, {
      method: init.method || (init.json ? "POST" : "GET"),
      headers: { "X-API-Key": env.YCLOUD_API_KEY, "Content-Type": "application/json", Accept: "application/json" },
      body: init.json ? JSON.stringify(init.json) : undefined,
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new WaError("TIMEOUT", "YCloud did not respond in time.");
  }
  const x = (await r.json().catch(() => ({}))) as any;
  if (!r.ok) {
    const msg = String(x?.error?.message || x?.message || x?.error?.whatsappApiError?.message || "").slice(0, 300);
    throw new WaError(`HTTP_${r.status}`, `YCloud error (HTTP ${r.status})${msg ? `: ${msg}` : ""}`);
  }
  return x;
}

export const WA_TRANSIENT = /^(HTTP_429|HTTP_5\d\d)$/;

/** Sends one approved template. Returns YCloud's message id. */
export async function sendWaTemplate(
  env: Env,
  m: { id: string; kind: EmailKind; interview_id: string | null },
  to: string,
  lang: WaLang,
  values: Record<string, string>,
) {
  const s = await waReady(env);
  if (!s) throw new WaError("NOT_CONFIGURED", "WhatsApp is not set up.");
  const t = await currentWaTexts(env);
  const live = t[m.kind][lang].live;
  const { params } = waToMeta(live.body);
  const components: unknown[] = params.length ? [{ type: "body", parameters: params.map((k) => ({ type: "text", text: waParam(values[k] || "") })) }] : [];
  if (WA_BUTTON_KINDS.includes(m.kind) && m.interview_id)
    for (const [index, action] of (["confirm", "reschedule"] as const).entries())
      components.push({ type: "button", sub_type: "quick_reply", index, parameters: [{ type: "payload", payload: `${action}:${m.interview_id}` }] });
  const x = await ycloud(env, "/whatsapp/messages", {
    json: {
      from: s.from,
      to,
      type: "template",
      template: { name: waTemplateNameV(m.kind, live.v), language: { code: WA_LANG_CODE[lang], policy: "deterministic" }, components },
      externalId: m.id,
    },
  });
  return String(x.id || "");
}

/**
 * A free text message (only inside the 24 hours after the candidate wrote).
 * type "text" = the system's own reply (e.g. the reschedule link); "hr" = typed by HR in the admin, `by` = their email.
 */
async function sendWaText(env: Env, to: string, text: string, applicationId: string | null, type: "text" | "hr" | "auto" = "text", by = "") {
  const s = await waReady(env);
  if (!s) throw new WaError("NOT_CONFIGURED", "WhatsApp is not set up.");
  const x = await ycloud(env, "/whatsapp/messages", { json: { from: s.from, to, type: "text", text: { body: text } } });
  try {
    await env.DB.prepare("INSERT INTO whatsapp_inbox(id,application_id,phone,direction,type,text,wamid,handled,handled_by,created_at) VALUES (?,?,?,'out',?,?,?,1,?,?)")
      .bind(uid(), applicationId, to, type, text, String(x.wamid || x.id || ""), by, now())
      .run();
  } catch (e) {
    // It was sent: never let a failed copy look like a failed send (that would invite a second send).
    console.error("WhatsApp sent but not saved", e instanceof Error ? e.message : String(e));
  }
}

/**
 * Outside working hours (Settings → Interviews), answer a typed message with a short "received" note,
 * at most once per 24 hours per number. The message stays "not handled" for HR.
 */
async function afterHoursReply(env: Env, app: { id: string; lang: string }, phone: string, at = now()) {
  const s = await waReady(env);
  if (!s?.after_hours_reply) return;
  const hours = await bookingSettings(env);
  if (isWorkingTime(hours, at)) return;
  const c = await env.DB.prepare(
    "SELECT c.whatsapp_consent, c.whatsapp_opt_out FROM applications a JOIN candidates c ON c.id=a.candidate_id WHERE a.id=?",
  )
    .bind(app.id)
    .first<{ whatsapp_consent: number; whatsapp_opt_out: number }>();
  if (!c?.whatsapp_consent || c.whatsapp_opt_out) return;
  const recent = await env.DB.prepare("SELECT 1 FROM whatsapp_inbox WHERE phone=? AND direction='out' AND type='auto' AND created_at>? LIMIT 1")
    .bind(phone, at - WA_REPLY_WINDOW)
    .first();
  if (recent) return;
  const lang = app.lang === "zh" ? "zh" : "en";
  const texts = await messageSettings(env);
  await sendWaText(env, phone, fillText(texts.auto.after_hours[lang], { working_hours: workingHoursText(hours, lang) }), app.id, "auto");
}

/** WhatsApp lets a business send free text only within 24 hours of the candidate's last message. */
export const WA_REPLY_WINDOW = 24 * 3600000;

/**
 * Can HR type a reply to this application's candidate right now, and until when?
 * `reason` says why not, in words HR can act on.
 */
export async function waReplyWindow(env: Env, applicationId: string, at = now()): Promise<{ open_until: number | null; reason: string }> {
  const a = await env.DB.prepare(
    `SELECT c.whatsapp_consent, c.whatsapp_opt_out, COALESCE(a.applicant_phone, c.phone) AS phone
     FROM applications a JOIN candidates c ON c.id=a.candidate_id WHERE a.id=?`,
  )
    .bind(applicationId)
    .first<{ whatsapp_consent: number; whatsapp_opt_out: number; phone: string }>();
  if (!a) return { open_until: null, reason: "Application not found." };
  if (!(await waReady(env))) return { open_until: null, reason: "WhatsApp is not set up in Settings yet." };
  if (!a.whatsapp_consent || a.whatsapp_opt_out) return { open_until: null, reason: "The candidate did not agree to WhatsApp, or asked us to stop." };
  const phone = e164(a.phone);
  if (!phone) return { open_until: null, reason: "No valid phone number." };
  // Any message from this number counts (the candidate may have written about another application).
  const last = await env.DB.prepare("SELECT MAX(created_at) AS t FROM whatsapp_inbox WHERE direction='in' AND phone=?").bind(phone).first<{ t: number | null }>();
  if (!last?.t) return { open_until: null, reason: "The candidate has not written to us on WhatsApp yet." };
  const until = last.t + WA_REPLY_WINDOW;
  if (until <= at)
    return { open_until: null, reason: "The candidate last wrote more than 24 hours ago. WhatsApp only allows approved templates now: use email or call them." };
  return { open_until: until, reason: "" };
}

// ---------------------------------------------------------------- webhook

async function hmacHex(secret: string, data: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** YCloud-Signature: t=<unix seconds>,s=<hex HMAC-SHA256 of "t.body">. */
export async function verifyYcloudSignature(secret: string, header: string, raw: string, at = now()) {
  const parts = Object.fromEntries(header.split(",").map((p) => p.trim().split("=") as [string, string]));
  const t = Number(parts.t);
  if (!t || !parts.s || Math.abs(at / 1000 - t) > 300) return false;
  return sameText(await hmacHex(secret, `${parts.t}.${raw}`), parts.s.toLowerCase());
}

const RANK: Record<string, number> = { accepted: 1, sent: 2, delivered: 3, read: 4 };

/** Finds the application a WhatsApp number belongs to (latest application of that candidate). */
async function applicationForPhone(env: Env, phone: string) {
  const digits = waNumber(phone);
  if (digits.length < 8) return null;
  const tail = `%${digits.slice(-8)}`;
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.lang, COALESCE(a.applicant_phone, c.phone) AS phone FROM applications a JOIN candidates c ON c.id=a.candidate_id
     WHERE COALESCE(a.applicant_phone, c.phone) LIKE ? ORDER BY a.submitted_at DESC LIMIT 20`,
  )
    .bind(tail)
    .all<{ id: string; lang: string; phone: string }>();
  return results.find((r) => waNumber(r.phone) === digits) || null;
}


export interface WaDeps {
  loadInterview: (env: Env, id: string) => Promise<Interview>;
  rescheduleLink: (env: Env, i: Interview) => Promise<string | null>;
}

async function handleButton(env: Env, deps: WaDeps, inboxId: string, payload: string, phone: string) {
  const m = /^(confirm|reschedule):([\w-]{8,64})$/.exec(payload);
  if (!m) return;
  // The Interview named in the button, and only if it belongs to this phone number (any of their applications).
  const i = await env.DB.prepare("SELECT * FROM interviews WHERE id=?").bind(m[2]).first<Interview>();
  if (!i) return;
  const app = await env.DB.prepare(
    `SELECT a.id, a.lang, a.status, c.whatsapp_opt_out, COALESCE(a.applicant_phone, c.phone) AS phone
     FROM applications a JOIN candidates c ON c.id=a.candidate_id WHERE a.id=?`,
  )
    .bind(i.application_id)
    .first<{ id: string; lang: string; status: string; whatsapp_opt_out: number; phone: string }>();
  if (!app || waNumber(app.phone) !== waNumber(phone)) return;
  await env.DB.prepare("UPDATE whatsapp_inbox SET application_id=? WHERE id=?").bind(app.id, inboxId).run();
  if (["cancelled", "completed", "no_show"].includes(i.status) || ["rejected", "withdrawn", "hired"].includes(app.status)) return;
  const lang: WaLang = app.lang === "en" ? "en" : "zh";
  // Asked us to stop WhatsApp: still record the answer, but send nothing back.
  const reply = (text: string) => (app.whatsapp_opt_out ? Promise.resolve() : sendWaText(env, phone, text, app.id));
  const auto = (await messageSettings(env)).auto;
  if (m[1] === "confirm") {
    await env.DB.batch([
      env.DB.prepare("UPDATE interviews SET status='confirmed' WHERE id=? AND status IN ('scheduled','reschedule_requested')").bind(i.id),
      env.DB.prepare("UPDATE whatsapp_inbox SET handled=1, handled_by='system' WHERE id=?").bind(inboxId),
      logStatement(env, "candidate", "interview.confirmed_whatsapp", i.id, app.id),
    ]);
    await reply(fillText(auto.confirmed[lang], {})).catch(() => undefined);
    return;
  }
  const url = app.whatsapp_opt_out ? null : await deps.rescheduleLink(env, i);
  // Could not send the link: HR follows up (the reply stays on the Today page).
  const sent = url ? await reply(fillText(auto.reschedule[lang], { reschedule_link: url })).then(() => true, () => false) : false;
  if (url && sent) {
    await env.DB.batch([
      env.DB.prepare("UPDATE whatsapp_inbox SET handled=1, handled_by='system' WHERE id=?").bind(inboxId),
      logStatement(env, "candidate", "interview.reschedule_link_whatsapp", i.id, app.id),
    ]);
  } else {
    // Can't change it online: HR has to step in (the reply stays "not handled" on the Today page).
    await env.DB.batch([
      env.DB.prepare("UPDATE interviews SET status='reschedule_requested' WHERE id=? AND status IN ('scheduled','confirmed')").bind(i.id),
      logStatement(env, "candidate", "interview.reschedule_requested_whatsapp", i.id, app.id),
    ]);
    if (!url) await reply(fillText(auto.no_reschedule[lang], {})).catch(() => undefined);
  }
}

async function handleEvent(env: Env, deps: WaDeps, ev: any) {
  const type = String(ev?.type || "");
  if (type === "whatsapp.message.updated") {
    const w = ev.whatsappMessage || {};
    const status = String(w.status || "");
    const row = await env.DB.prepare("SELECT id, delivery FROM messages WHERE channel='whatsapp' AND (provider_id=? OR id=?) LIMIT 1")
      .bind(String(w.id || "-"), String(w.externalId || "-"))
      .first<{ id: string; delivery: string }>();
    if (!row) return;
    // Events can arrive out of order: never step back (but "failed" before any delivery is kept).
    if (status === "failed") {
      if ((RANK[row.delivery] || 0) >= RANK.delivered) return;
      const reason = String(w.whatsappApiError?.message || w.errorMessage || w.errorCode || "WhatsApp could not deliver it.").slice(0, 300);
      await env.DB.prepare("UPDATE messages SET delivery='failed', delivery_at=?, error=? WHERE id=?").bind(now(), reason, row.id).run();
    } else if (RANK[status] && RANK[status] > (RANK[row.delivery] || 0)) {
      await env.DB.prepare("UPDATE messages SET delivery=?, delivery_at=? WHERE id=?").bind(status, now(), row.id).run();
    }
    return;
  }
  if (type === "whatsapp.inbound_message.received") {
    const w = ev.whatsappInboundMessage || {};
    const phone = e164(String(w.from || ""));
    if (!phone) return;
    const app = await applicationForPhone(env, phone);
    // The number may also serve other teams (e.g. student enquiries): keep only candidates' messages.
    if (!app) return;
    let text = "";
    let payload = "";
    const kind = String(w.type || "text");
    if (kind === "text") text = String(w.text?.body || "");
    else if (kind === "button") {
      text = String(w.button?.text || "");
      payload = String(w.button?.payload || "");
    } else if (kind === "interactive") {
      const r = w.interactive?.button_reply || w.interactive?.list_reply || {};
      text = String(r.title || "");
      payload = String(r.id || "");
    } else text = `[${kind}]`;
    const id = uid();
    const ins = await env.DB.prepare(
      "INSERT INTO whatsapp_inbox(id,application_id,phone,direction,type,text,payload,wamid,created_at) VALUES (?,?,?,'in',?,?,?,?,?) ON CONFLICT DO NOTHING",
    )
      .bind(id, app.id, phone, kind, text.slice(0, 4000), payload.slice(0, 200), String(w.wamid || ""), now())
      .run();
    if (!payload) {
      // A typed message (not a button). Only the first delivery may trigger the after-hours note.
      if (ins.meta.changes) await afterHoursReply(env, app, phone).catch((e) => console.error("After-hours reply failed", e instanceof Error ? e.message : String(e)));
      return;
    }
    // A repeat of the same message finds the row stored the first time. The button is acted on once,
    // marked done only after it worked, so a retry after a failure half-way still gets handled.
    let rowId: string = id;
    if (!ins.meta.changes) {
      const first = w.wamid
        ? await env.DB.prepare("SELECT id FROM whatsapp_inbox WHERE wamid=? AND direction='in'").bind(String(w.wamid)).first<{ id: string }>()
        : null;
      if (!first) return;
      rowId = first.id;
    }
    const doneKey = `wabutton:${rowId}`;
    if (await env.DB.prepare("SELECT 1 FROM webhook_events WHERE id=?").bind(doneKey).first()) return;
    await handleButton(env, deps, rowId, payload, phone);
    await env.DB.prepare("INSERT INTO webhook_events(id,created_at) VALUES (?,?) ON CONFLICT(id) DO NOTHING").bind(doneKey, now()).run();
    return;
  }
  if (type === "whatsapp.smb.message.echoes" || type === "whatsapp.smb.message.created") {
    const w = ev.whatsappMessage || {};
    const phone = e164(String(w.to || ""));
    if (!phone) return;
    const app = await applicationForPhone(env, phone);
    if (!app) return; // not a candidate
    const kind = String(w.type || "text");
    await env.DB.prepare("INSERT INTO whatsapp_inbox(id,application_id,phone,direction,type,text,wamid,handled,created_at) VALUES (?,?,?,'app',?,?,?,1,?) ON CONFLICT DO NOTHING")
      .bind(uid(), app.id, phone, kind, (kind === "text" ? String(w.text?.body || "") : `[${kind}]`).slice(0, 4000), String(w.wamid || ""), now())
      .run();
    // HR answered on the phone: earlier messages from this candidate count as handled.
    await env.DB.prepare("UPDATE whatsapp_inbox SET handled=1, handled_by='phone' WHERE application_id=? AND direction='in' AND handled=0").bind(app.id).run();
    return;
  }
  if (type === "whatsapp.template.reviewed") {
    const w = ev.whatsappTemplate || ev.template || {};
    const name = String(w.name || "");
    const lang = String(w.language || "");
    if (!name.startsWith(`${BRAND.waTemplatePrefix}_`)) return;
    const st = await templateStates(env);
    st[`${name}|${lang}`] = { status: String(w.status || ""), reason: String(w.reason || w.rejectedReason || ""), at: now() };
    await putSetting(env, "whatsapp_templates", JSON.stringify(st));
    // An approved new version takes over from now on.
    await currentWaTexts(env, st);
  }
}

/** Updates our copy of the template statuses from YCloud. */
export async function readTemplateStates(env: Env, st: TemplateState) {
  const s = await waSettings(env);
  const x = await ycloud(env, `/whatsapp/templates?filter.wabaId=${encodeURIComponent(s.waba_id)}&limit=100`);
  for (const t of x.items || [])
    if (String(t.name || "").startsWith(`${BRAND.waTemplatePrefix}_`))
      st[`${t.name}|${t.language}`] = { status: String(t.status || ""), reason: String(t.reason || t.rejectedReason || ""), at: now() };
}

// ---------------------------------------------------------------- status for Settings / applicant page

export async function waStatus(env: Env) {
  const s = await waSettings(env);
  const st = await templateStates(env);
  const secret = await env.DB.prepare("SELECT updated_at FROM integrations WHERE key='ycloud_webhook_secret'").first<{ updated_at: number }>();
  return {
    ...s,
    api_key: Boolean(env.YCLOUD_API_KEY),
    webhook: secret ? { connected_at: secret.updated_at } : null,
    templates: await (async () => {
      const t = await currentWaTexts(env, st);
      return EMAIL_KINDS.flatMap((kind) =>
        (["zh", "en"] as WaLang[]).map((lang) => {
          const name = waLiveName(t, kind, lang);
          return { kind, lang, name, body: t[kind][lang].live.body, ...(st[stateKey(name, lang)] || { status: "NOT_SUBMITTED", at: 0 }) };
        }),
      );
    })(),
  };
}

export async function applicationWhatsapp(env: Env, applicationId: string) {
  const { results } = await env.DB.prepare(
    "SELECT id, direction, type, text, handled, handled_by, created_at FROM whatsapp_inbox WHERE application_id=? ORDER BY created_at DESC LIMIT 100",
  )
    .bind(applicationId)
    .all();
  return results;
}

/** Candidate replies HR has not dealt with yet (Today page). */
export async function openWhatsappReplies(env: Env) {
  const { results } = await env.DB.prepare(
    `SELECT w.id, w.application_id, w.text, w.created_at, COALESCE(a.applicant_name, c.name) AS name, j.title AS job_title
     FROM whatsapp_inbox w LEFT JOIN applications a ON a.id=w.application_id LEFT JOIN candidates c ON c.id=a.candidate_id LEFT JOIN jobs j ON j.id=a.job_id
     WHERE w.direction='in' AND w.handled=0 AND w.application_id IS NOT NULL ORDER BY w.created_at DESC LIMIT 30`,
  ).all();
  return results;
}

// ---------------------------------------------------------------- routes

export function registerWhatsappRoutes(app: Hono<App>, body: BodyFn, deps: WaDeps) {
  /** YCloud → us. Public, but every request must carry a valid signature. */
  app.post("/api/public/whatsapp/webhook", async (c) => {
    const raw = await c.req.text();
    const row = await c.env.DB.prepare("SELECT encrypted_value FROM integrations WHERE key='ycloud_webhook_secret'").first<{ encrypted_value: string }>();
    if (!row) return c.json({ error: "not set up" }, 503);
    const ok = await verifyYcloudSignature(await decrypt(c.env, row.encrypted_value), c.req.header("YCloud-Signature") || "", raw);
    if (!ok) return c.json({ error: "bad signature" }, 401);
    let ev: any;
    try {
      ev = JSON.parse(raw);
    } catch {
      return c.json({ error: "bad json" }, 400);
    }
    const eventId = String(ev?.id || "");
    if (eventId) {
      const fresh = await c.env.DB.prepare("INSERT INTO webhook_events(id,created_at) VALUES (?,?) ON CONFLICT(id) DO NOTHING").bind(`ycloud:${eventId}`, now()).run();
      if (!fresh.meta.changes) return c.body(null, 204);
    }
    try {
      await handleEvent(c.env, deps, ev);
    } catch (e) {
      // Let YCloud retry, and allow the retry through the duplicate check.
      if (eventId) await c.env.DB.prepare("DELETE FROM webhook_events WHERE id=?").bind(`ycloud:${eventId}`).run();
      console.error("WhatsApp webhook failed", e instanceof Error ? e.message : String(e));
      return c.json({ error: "try again" }, 503);
    }
    return c.body(null, 204);
  });

  app.put("/api/admin/settings/whatsapp", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const data = await body(
      c,
      z.object({
        switches: z.object(Object.fromEntries(EMAIL_SWITCHES.map((k) => [k, z.boolean()])) as Record<EmailSwitch, z.ZodBoolean>),
        from: z.string().trim().max(30),
        waba_id: z.string().trim().max(40),
        booking_link: z.boolean(),
        after_hours_reply: z.boolean().default(false),
      }),
    );
    const from = data.from ? e164(data.from) : "";
    if (data.from && !from) throw new Problem(400, "VALIDATION", "Enter the WhatsApp number with country code, like +60 11-2345 6789.");
    const turningOn = Object.values(data.switches).some(Boolean) || data.booking_link || data.after_hours_reply;
    if (turningOn && !(c.env.YCLOUD_API_KEY && from && data.waba_id))
      throw new Problem(409, "WHATSAPP_NOT_READY", "Set the YCloud API key, the WhatsApp number and the account ID before turning messages on.");
    const before = await waSettings(c.env);
    await putSetting(c.env, "whatsapp_settings", JSON.stringify({ ...data, from }));
    // Templates belong to a WhatsApp account: on a different account nothing is approved yet. Forget the old
    // review results and make the newest wording (drafts included) the text to submit there.
    if (before.waba_id && data.waba_id && before.waba_id !== data.waba_id) {
      await putSetting(c.env, "whatsapp_templates", "{}");
      const t = await waTexts(c.env);
      for (const kind of EMAIL_KINDS)
        for (const lang of ["zh", "en"] as WaLang[]) {
          const n = t[kind][lang].next;
          if (n) t[kind][lang] = { live: { v: n.v, body: n.body } };
        }
      await saveWaTexts(c.env, t);
      await logStatement(c.env, u.email, "whatsapp.account_changed", "", null, { from: before.waba_id, to: data.waba_id }).run();
    }
    await logStatement(c.env, u.email, "settings.whatsapp", "", null, { switches: data.switches, from, booking_link: data.booking_link, after_hours_reply: data.after_hours_reply }).run();
    return c.json({ whatsapp: await waStatus(c.env) });
  });

  /** The WhatsApp Business Accounts YCloud can see (to pick the account ID). */
  app.get("/api/admin/whatsapp/accounts", async (c) => {
    requireRole(c.get("user"), ["admin"]);
    try {
      const x = await ycloud(c.env, "/whatsapp/businessAccounts?limit=50");
      return c.json({ accounts: (x.items || []).map((a: any) => ({ id: String(a.id), name: String(a.name || ""), review: String(a.accountReviewStatus || ""), payment: Boolean(a.paymentMethodAttached) })) });
    } catch (e) {
      throw new Problem(502, e instanceof WaError ? e.code : "YCLOUD_ERROR", e instanceof Error ? e.message : "YCloud error");
    }
  });

  /** Creates the YCloud webhook pointing here and keeps its signing secret. */
  app.post("/api/admin/whatsapp/webhook/setup", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const url = `${c.env.ADMIN_ORIGIN.replace(/\/$/, "")}/api/public/whatsapp/webhook`;
    let x: any;
    try {
      x = await ycloud(c.env, "/webhookEndpoints", {
        json: {
          url,
          description: `${BRAND.name} ${BRAND.systemName}`,
          enabledEvents: ["whatsapp.message.updated", "whatsapp.inbound_message.received", "whatsapp.smb.message.echoes", "whatsapp.template.reviewed"],
        },
      });
    } catch (e) {
      throw new Problem(502, e instanceof WaError ? e.code : "YCLOUD_ERROR", e instanceof Error ? e.message : "YCloud error");
    }
    if (!x.secret) throw new Problem(502, "NO_SECRET", "YCloud did not return a signing secret.");
    await c.env.DB.batch([
      c.env.DB.prepare(
        "INSERT INTO integrations(key,encrypted_value,updated_at) VALUES ('ycloud_webhook_secret',?,?) ON CONFLICT(key) DO UPDATE SET encrypted_value=excluded.encrypted_value, updated_at=excluded.updated_at",
      ).bind(await encrypt(c.env, String(x.secret)), now()),
      c.env.DB.prepare("INSERT INTO settings(key,value) VALUES ('ycloud_webhook_id',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(String(x.id || "")),
      logStatement(c.env, u.email, "whatsapp.webhook_setup", "", null, { url }),
    ]);
    return c.json({ whatsapp: await waStatus(c.env) });
  });

  /** Submits every template that is not approved or waiting yet. */
  app.post("/api/admin/whatsapp/templates/submit", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const s = await waSettings(c.env);
    if (!s.waba_id) throw new Problem(409, "WHATSAPP_NOT_READY", "Choose the WhatsApp account first.");
    const st = await templateStates(c.env);
    const texts = await currentWaTexts(c.env, st);
    const results: { name: string; lang: string; status: string; error?: string }[] = [];
    for (const kind of EMAIL_KINDS)
      for (const lang of ["zh", "en"] as WaLang[]) {
        const name = waLiveName(texts, kind, lang);
        const key = stateKey(name, lang);
        if (["APPROVED", "PENDING", "IN_APPEAL"].includes(st[key]?.status || "")) continue;
        try {
          const meta = waToMeta(texts[kind][lang].live.body);
          const x = await ycloud(c.env, "/whatsapp/templates", { json: waTemplateDefinition(kind, lang, s.waba_id, name, meta.text, meta.params) });
          st[key] = { status: String(x.status || "PENDING"), reason: String(x.reason || ""), at: now() };
        } catch (e) {
          // Already there (e.g. an earlier click that finished late): its real status is read back below.
          st[key] =
            e instanceof WaError && e.code === "HTTP_409" ? { status: "SUBMITTED", at: now() } : { status: "ERROR", reason: e instanceof Error ? e.message : "error", at: now() };
        }
        results.push({ name, lang, status: st[key].status, error: st[key].status === "ERROR" ? st[key].reason : undefined });
      }
    await readTemplateStates(c.env, st).catch(() => undefined);
    await putSetting(c.env, "whatsapp_templates", JSON.stringify(st));
    await currentWaTexts(c.env, st);
    await logStatement(c.env, u.email, "whatsapp.templates_submitted", "", null, { count: results.length }).run();
    return c.json({ results, whatsapp: await waStatus(c.env) });
  });

  /** Reads template statuses back from YCloud (in case a webhook was missed). */
  app.post("/api/admin/whatsapp/templates/refresh", async (c) => {
    requireRole(c.get("user"), ["admin"]);
    const st = await templateStates(c.env);
    try {
      await readTemplateStates(c.env, st);
    } catch (e) {
      throw new Problem(502, e instanceof WaError ? e.code : "YCLOUD_ERROR", e instanceof Error ? e.message : "YCloud error");
    }
    await putSetting(c.env, "whatsapp_templates", JSON.stringify(st));
    await currentWaTexts(c.env, st);
    return c.json({ whatsapp: await waStatus(c.env) });
  });

  /** Sends one approved template with sample details to a number Admin gives (no candidate needed). */
  app.post("/api/admin/whatsapp/test", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const data = await body(c, z.object({ to: z.string().trim().max(30), kind: z.enum(EMAIL_KINDS as [EmailKind, ...EmailKind[]]), lang: z.enum(["zh", "en"]) }));
    const to = e164(data.to);
    if (!to) throw new Problem(400, "VALIDATION", "Enter the number with country code, like +60 12-345 6789.");
    if (!(await waTemplateApproved(c.env, data.kind, data.lang))) throw new Problem(409, "NOT_APPROVED", "Meta has not approved this template yet.");
    const zh = data.lang === "zh";
    const sample: Record<string, string> = {
      candidate_name: zh ? "陈小明（测试）" : "Alex Tan (test)",
      job_title: zh ? "学生顾问（测试）" : "Student Consultant (test)",
      booking_link: `${c.env.PUBLIC_ORIGIN.replace(/\/$/, "")}${zh ? "" : "/en"}/book/EXAMPLE`,
      link_expires: zh ? "2026年12月7日（周一）上午10:00" : "Mon, 7 Dec 2026, 10:00 AM",
      date_time: zh ? "2026年12月7日（周一）上午10:00" : "Mon, 7 Dec 2026, 10:00 AM",
      format: zh ? "线上（Google Meet）" : "Online via Google Meet",
      location: "https://meet.google.com/abc-defg-hij",
    };
    try {
      // interview_id null: test buttons carry no Interview, so pressing them does nothing.
      const id = await sendWaTemplate(c.env, { id: `test-${uid()}`, kind: data.kind, interview_id: null }, to, data.lang, sample);
      await logStatement(c.env, u.email, "whatsapp.test", "", null, { kind: data.kind, lang: data.lang }).run();
      return c.json({ ok: true, id, to });
    } catch (e) {
      throw new Problem(502, e instanceof WaError ? e.code : "YCLOUD_ERROR", e instanceof Error ? e.message : "YCloud error");
    }
  });

  /** HR types a reply in the admin (inside WhatsApp's 24-hour window). */
  app.post("/api/admin/applications/:id/whatsapp/reply", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const id = c.req.param("id");
    const data = await body(c, z.object({ text: z.string().trim().min(1).max(4000) }));
    const win = await waReplyWindow(c.env, id);
    if (!win.open_until) throw new Problem(409, "WHATSAPP_WINDOW_CLOSED", win.reason);
    const row = await c.env.DB.prepare("SELECT COALESCE(a.applicant_phone, c.phone) AS phone FROM applications a JOIN candidates c ON c.id=a.candidate_id WHERE a.id=?")
      .bind(id)
      .first<{ phone: string }>();
    const phone = e164(row!.phone);
    try {
      await sendWaText(c.env, phone, data.text, id, "hr", u.email);
    } catch (e) {
      // A timeout may still have gone out: never send it again automatically.
      if (e instanceof WaError && e.code === "TIMEOUT")
        throw new Problem(504, "WHATSAPP_MAYBE_SENT", "YCloud did not answer in time. The message may have been sent: check the conversation in a minute before sending it again.");
      throw new Problem(502, e instanceof WaError ? e.code : "YCLOUD_ERROR", e instanceof Error ? e.message : "YCloud error");
    }
    await c.env.DB.batch([
      // HR answered: the candidate's earlier messages count as handled (also those filed under their other applications).
      c.env.DB.prepare("UPDATE whatsapp_inbox SET handled=1, handled_by=? WHERE direction='in' AND handled=0 AND (application_id=? OR phone=?)").bind(u.email, id, phone),
      // No message text in the activity log.
      logStatement(c.env, u.email, "whatsapp.reply", id, id),
    ]);
    return c.json({ whatsapp: await applicationWhatsapp(c.env, id), whatsapp_reply: await waReplyWindow(c.env, id) });
  });

  app.post("/api/admin/whatsapp/inbox/:id/handled", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const r = await c.env.DB.prepare("SELECT application_id FROM whatsapp_inbox WHERE id=?").bind(c.req.param("id")).first<{ application_id: string | null }>();
    if (!r) throw new Problem(404, "NOT_FOUND", "Message not found.");
    await c.env.DB.prepare("UPDATE whatsapp_inbox SET handled=1, handled_by=? WHERE id=?").bind(u.email, c.req.param("id")).run();
    return c.json({ whatsapp: r.application_id ? await applicationWhatsapp(c.env, r.application_id) : [] });
  });
}
