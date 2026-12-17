// API for the "Message flows" page (Settings → Candidate messages). Admin / HR only.

import type { Context, Hono } from "hono";
import { z } from "zod";
import { requireRole } from "./auth";
import { emailSettings, emailTemplates } from "./emails";
import { emailFrom, gmailConnection } from "./gmail";
import { Problem, getSetting, logStatement, now, putSetting } from "./lib";
import {
  currentWaTexts,
  readTemplateStates,
  stateKey,
  templateStates,
  waReady,
  waSettings,
  WaError,
  ycloud,
  type TemplateState,
} from "./whatsapp";
import { messageSettings, saveMessageSettings, saveWaTexts, waHighestVersion, type WaTexts } from "./messages";
import { DEFAULT_EMAILS, EMAIL_KINDS, EMAIL_SWITCHES, type EmailKind, type EmailSwitch } from "../shared/emailTemplates";
import { AUTO_KINDS, waBodyProblems, waTemplateNameV, waToMeta, type Lang } from "../shared/messages";
import { waTemplateDefinition, type WaLang } from "../shared/waTemplates";
import { bookingSettings, workingHoursText } from "./booking";
import type { Env, Staff } from "./types";
import { BRAND } from "../shared/brand";

type App = { Bindings: Env; Variables: { user: Staff } };
type C = Context<App>;
type BodyFn = <T extends z.ZodTypeAny>(c: C, schema: T) => Promise<z.infer<T>>;
const LANGS: Lang[] = ["zh", "en"];
const kindParam = z.enum(EMAIL_KINDS as [EmailKind, ...EmailKind[]]);

/** Meta's review state of each WhatsApp text, and older versions that can be cleaned up. */
function waView(t: WaTexts, st: TemplateState) {
  const state = (kind: EmailKind, v: number, lang: Lang) => {
    const name = waTemplateNameV(kind, v);
    const s = st[stateKey(name, lang)];
    return { name, status: s?.status || "NOT_SUBMITTED", reason: s?.reason || "" };
  };
  const texts = Object.fromEntries(
    EMAIL_KINDS.map((kind) => [
      kind,
      Object.fromEntries(
        LANGS.map((lang) => {
          const s = t[kind][lang];
          return [
            lang,
            {
              live: { ...s.live, ...state(kind, s.live.v, lang) },
              next: s.next ? { ...s.next, ...(s.next.submitted ? state(kind, s.next.v, lang) : { name: waTemplateNameV(kind, s.next.v), status: "DRAFT", reason: "" }) } : null,
            },
          ];
        }),
      ),
    ]),
  );
  // Names at Meta that no language uses any more (live or next): safe to delete.
  const inUse = new Set(EMAIL_KINDS.flatMap((k) => LANGS.flatMap((l) => [waTemplateNameV(k, t[k][l].live.v), ...(t[k][l].next ? [waTemplateNameV(k, t[k][l].next!.v)] : [])])));
  const old = [...new Set(Object.keys(st).map((k) => k.split("|")[0]))]
    .filter((n) => n.startsWith(`${BRAND.waTemplatePrefix}_`) && !inUse.has(n) && Object.entries(st).some(([k, v]) => k.startsWith(`${n}|`) && v.status !== "DELETED"))
    .sort();
  return { texts, old };
}

export async function messagesView(env: Env) {
  const st = await templateStates(env);
  const t = await currentWaTexts(env, st);
  const e = await emailSettings(env);
  const wa = await waSettings(env);
  const gmail = await gmailConnection(env);
  const hours = await bookingSettings(env);
  return {
    email: {
      ready: Boolean(gmail && gmail.email === emailFrom(env)),
      from: emailFrom(env),
      switches: e.switches,
      templates: await emailTemplates(env),
    },
    whatsapp: {
      ready: Boolean(await waReady(env)),
      switches: wa.switches,
      booking_link: wa.booking_link,
      after_hours_reply: wa.after_hours_reply,
      ...waView(t, st),
    },
    settings: await messageSettings(env),
    working_hours: { zh: workingHoursText(hours, "zh"), en: workingHoursText(hours, "en") },
  };
}

export function registerMessageRoutes(app: Hono<App>, body: BodyFn) {
  app.get("/api/admin/messages", async (c) => {
    requireRole(c.get("user"), ["admin"]);
    return c.json(await messagesView(c.env));
  });

  /** One email's wording. Both empty, or equal to the default = back to the default text. */
  app.put("/api/admin/messages/email/:kind", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const kind = kindParam.parse(c.req.param("kind"));
    const data = await body(c, z.object({ lang: z.enum(["zh", "en"]), subject: z.string().max(200), body: z.string().max(5000) }));
    let saved: Record<string, Record<string, { subject: string; body: string }>> = {};
    try {
      saved = JSON.parse((await getSetting(c.env, "email_templates")) || "{}");
    } catch {
      saved = {};
    }
    saved[data.lang] = saved[data.lang] || {};
    const d = DEFAULT_EMAILS[data.lang][kind];
    const subject = data.subject.trim();
    const text = data.body.trim();
    if ((!subject && !text) || (subject === d.subject && text === d.body)) delete saved[data.lang][kind];
    else {
      if (!subject || !text) throw new Problem(400, "VALIDATION", "Fill in both the subject and the message, or empty both to go back to the default.");
      saved[data.lang][kind] = { subject, body: text };
    }
    await putSetting(c.env, "email_templates", JSON.stringify(saved));
    await logStatement(c.env, u.email, "messages.email_saved", kind, null, { lang: data.lang, reset: !saved[data.lang][kind] }).run();
    return c.json(await messagesView(c.env));
  });

  /** Footer, signature, contact number, reminder hours and the WhatsApp auto replies. */
  app.put("/api/admin/messages/settings", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const pair = z.object({ zh: z.string().max(2000), en: z.string().max(2000) });
    const data = await body(
      c,
      z.object({
        footer: pair.optional(),
        auto: z.object(Object.fromEntries(AUTO_KINDS.map((k) => [k, pair])) as Record<(typeof AUTO_KINDS)[number], typeof pair>).optional(),
        brand: z
          .object({
            logo: z.boolean(),
            company: z.string().trim().max(200),
            address: z.string().trim().max(300),
            website: z.string().trim().max(200),
            phone: z.string().trim().max(60),
            extra: z.string().trim().max(200),
          })
          .optional(),
        contact_whatsapp: z.string().trim().max(30).optional(),
        reminder_hours: z.array(z.number().int().min(1).max(168)).min(1).max(3).optional(),
      }),
    );
    if (data.auto)
      for (const l of LANGS)
        if (data.auto.reschedule[l].trim() && !data.auto.reschedule[l].includes("{reschedule_link}"))
          throw new Problem(400, "VALIDATION", "The “Change the time” reply must keep {reschedule_link}: that is the link the candidate uses.");
    await saveMessageSettings(c.env, data);
    await logStatement(c.env, u.email, "messages.settings_saved", "", null, { parts: Object.keys(data) }).run();
    return c.json(await messagesView(c.env));
  });

  /** One on/off switch for a flow. Turning on needs that channel to be set up. */
  app.put("/api/admin/messages/switch", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const data = await body(
      c,
      z.object({ channel: z.enum(["email", "whatsapp"]), key: z.enum(["received", "interview", "reminder", "rejection", "booking_link", "after_hours"]), on: z.boolean() }),
    );
    if (data.channel === "email") {
      if (!(EMAIL_SWITCHES as string[]).includes(data.key)) throw new Problem(400, "VALIDATION", "Unknown email switch.");
      if (data.on) {
        const conn = await gmailConnection(c.env);
        if (!conn || conn.email !== emailFrom(c.env)) throw new Problem(409, "GMAIL_NOT_CONNECTED", `Connect the ${emailFrom(c.env)} mailbox before turning emails on.`);
      }
      const e = await emailSettings(c.env);
      e.switches[data.key as EmailSwitch] = data.on;
      await putSetting(c.env, "email_settings", JSON.stringify(e));
    } else {
      if (data.on && !(await waReady(c.env)))
        throw new Problem(409, "WHATSAPP_NOT_READY", "Set up WhatsApp first (YCloud key, number and account under Candidate WhatsApp).");
      const wa = await waSettings(c.env);
      if (data.key === "booking_link") wa.booking_link = data.on;
      else if (data.key === "after_hours") wa.after_hours_reply = data.on;
      else wa.switches[data.key as EmailSwitch] = data.on;
      await putSetting(c.env, "whatsapp_settings", JSON.stringify(wa));
    }
    await logStatement(c.env, u.email, "messages.switch", data.key, null, data).run();
    return c.json(await messagesView(c.env));
  });

  /** Saves a WhatsApp text as a draft (a new version). The current version keeps sending. */
  app.put("/api/admin/messages/wa/:kind", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const kind = kindParam.parse(c.req.param("kind"));
    const data = await body(c, z.object({ lang: z.enum(["zh", "en"]), body: z.string().max(2000) }));
    const text = data.body.trim();
    const problems = waBodyProblems(kind, text);
    if (problems.length) throw new Problem(400, "VALIDATION", problems.join(" "));
    const st = await templateStates(c.env);
    const t = await currentWaTexts(c.env, st);
    const s = t[kind][data.lang];
    if (text === s.live.body) delete s.next;
    else if (s.next && !s.next.submitted) s.next.body = text;
    else s.next = { v: waHighestVersion(t, kind, Object.keys(st).map((k) => k.split("|")[0])) + 1, body: text, submitted: false };
    await saveWaTexts(c.env, t);
    await logStatement(c.env, u.email, "messages.wa_draft", kind, null, { lang: data.lang, v: s.next?.v || s.live.v }).run();
    return c.json(await messagesView(c.env));
  });

  app.post("/api/admin/messages/wa/:kind/discard", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const kind = kindParam.parse(c.req.param("kind"));
    const { lang } = await body(c, z.object({ lang: z.enum(["zh", "en"]) }));
    const t = await currentWaTexts(c.env);
    delete t[kind][lang].next;
    await saveWaTexts(c.env, t);
    await logStatement(c.env, u.email, "messages.wa_discard", kind, null, { lang }).run();
    return c.json(await messagesView(c.env));
  });

  /** Sends this message's drafts (both languages) to Meta for review. */
  app.post("/api/admin/messages/wa/:kind/submit", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const kind = kindParam.parse(c.req.param("kind"));
    const s = await waSettings(c.env);
    if (!c.env.YCLOUD_API_KEY || !s.waba_id) throw new Problem(409, "WHATSAPP_NOT_READY", "Set up WhatsApp first (YCloud key and account under Candidate WhatsApp).");
    const st = await templateStates(c.env);
    const t = await currentWaTexts(c.env, st);
    const errors: string[] = [];
    let sent = 0;
    const done: { lang: Lang; v: number; key: string }[] = [];
    for (const lang of LANGS) {
      const next = t[kind][lang].next;
      if (!next || next.submitted) continue;
      const name = waTemplateNameV(kind, next.v);
      const meta = waToMeta(next.body);
      try {
        const x = await ycloud(c.env, "/whatsapp/templates", { json: waTemplateDefinition(kind, lang as WaLang, s.waba_id, name, meta.text, meta.params) });
        st[stateKey(name, lang)] = { status: String(x.status || "PENDING"), reason: String(x.reason || ""), at: now() };
        done.push({ lang, v: next.v, key: stateKey(name, lang) });
        sent++;
      } catch (e) {
        if (e instanceof WaError && e.code === "HTTP_409") {
          // Already there (an earlier click that finished late).
          st[stateKey(name, lang)] = { status: "SUBMITTED", at: now() };
          done.push({ lang, v: next.v, key: stateKey(name, lang) });
          sent++;
        } else errors.push(`${lang === "zh" ? "Chinese" : "English"}: ${e instanceof Error ? e.message : "error"}`);
      }
    }
    // The YCloud calls take a while: a review result may have arrived meanwhile. Merge into fresh copies,
    // changing only what this request did.
    const freshSt = await templateStates(c.env);
    for (const d of done) freshSt[d.key] = st[d.key];
    await readTemplateStates(c.env, freshSt).catch(() => undefined);
    await putSetting(c.env, "whatsapp_templates", JSON.stringify(freshSt));
    const freshT = await currentWaTexts(c.env, freshSt);
    for (const d of done) {
      const n = freshT[kind][d.lang].next;
      if (n && n.v === d.v) n.submitted = true;
    }
    await saveWaTexts(c.env, freshT);
    await currentWaTexts(c.env, freshSt);
    await logStatement(c.env, u.email, "messages.wa_submit", kind, null, { sent, errors: errors.length }).run();
    if (!sent && errors.length) throw new Problem(502, "YCLOUD_ERROR", errors.join(" · "));
    return c.json({ ...(await messagesView(c.env)), errors });
  });

  /** Deletes an old version at Meta that no language uses any more. */
  app.post("/api/admin/messages/wa/cleanup", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const { name } = await body(c, z.object({ name: z.string().regex(new RegExp(`^${BRAND.waTemplatePrefix}_[a-z_]+_v\\d+$`)) }));
    const st = await templateStates(c.env);
    const t = await currentWaTexts(c.env, st);
    if (!waView(t, st).old.includes(name)) throw new Problem(409, "IN_USE", "This version is still in use, or already gone.");
    const s = await waSettings(c.env);
    try {
      await ycloud(c.env, `/whatsapp/templates/${encodeURIComponent(s.waba_id)}/${encodeURIComponent(name)}`, { method: "DELETE" });
    } catch (e) {
      // Already gone at Meta: just forget it here too.
      if (!(e instanceof WaError && e.code === "HTTP_404")) throw new Problem(502, e instanceof WaError ? e.code : "YCLOUD_ERROR", e instanceof Error ? e.message : "YCloud error");
    }
    // Keep the names (marked DELETED): Meta does not allow a deleted name again, so its number is never reused.
    const fresh = await templateStates(c.env);
    for (const k of Object.keys(fresh)) if (k.startsWith(`${name}|`)) fresh[k] = { status: "DELETED", at: now() };
    await putSetting(c.env, "whatsapp_templates", JSON.stringify(fresh));
    await logStatement(c.env, u.email, "messages.wa_cleanup", name, null).run();
    return c.json(await messagesView(c.env));
  });
}
