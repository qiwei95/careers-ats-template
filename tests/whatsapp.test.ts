import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applicationForm, fakeGoogle, harness } from "./harness";
import { encrypt } from "../worker/lib";
import { processDueEmails } from "../worker/emails";
import { verifyYcloudSignature } from "../worker/whatsapp";
import { EMAIL_KINDS } from "../shared/emailTemplates";
import { WA_BODIES, waTemplateName } from "../shared/waTemplates";
import { BRAND, TZ_OFFSET_MS } from "../shared/brand";

const HR = "hr@example.test";
const SECRET = "whsec_test";

let h: ReturnType<typeof harness>;
let g: ReturnType<typeof fakeGoogle>;
let yc: { url: string; body: any }[];
let ycFail: number[];

beforeEach(async () => {
  h = harness({ YCLOUD_API_KEY: "yc-test" });
  g = fakeGoogle();
  yc = [];
  ycFail = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (url.startsWith("https://api.ycloud.com/v2/")) {
      expect(new Headers(init.headers).get("X-API-Key")).toBe("yc-test");
      const body = init.body ? JSON.parse(String(init.body)) : null;
      yc.push({ url: url.replace("https://api.ycloud.com/v2", ""), body });
      const fail = ycFail.shift();
      if (fail) return Response.json({ error: { message: "boom" } }, { status: fail });
      if (url.endsWith("/webhookEndpoints")) return Response.json({ id: "we_1", url: body.url, secret: SECRET, status: "active" });
      if (url.endsWith("/whatsapp/templates")) return Response.json({ ...body, status: "PENDING" });
      if (url.endsWith("/whatsapp/messages")) return Response.json({ id: `ycm_${yc.length}`, status: "accepted" });
      if (url.includes("/whatsapp/businessAccounts")) return Response.json({ items: [{ id: "waba_1", name: `${BRAND.name} - YCloud`, paymentMethodAttached: true }] });
      if (url.includes("/whatsapp/templates?")) return Response.json({ items: [{ name: waTemplateName("received"), language: "zh_CN", status: "APPROVED" }] });
      return Response.json({});
    }
    return g.fetchMock(input, init);
  });
  await h.connectGoogle();
});
afterEach(() => {
  vi.unstubAllGlobals();
  h.close();
});

function waOn(on: Partial<Record<"received" | "interview" | "reminder" | "rejection", boolean>> = {}, bookingLink = false) {
  h.sql
    .prepare("INSERT INTO settings(key,value) VALUES ('whatsapp_settings',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run(JSON.stringify({ switches: { received: false, interview: false, reminder: false, rejection: false, ...on }, from: "+60111111111", waba_id: "waba_1", booking_link: bookingLink }));
}
function approveAll() {
  const st: Record<string, any> = {};
  for (const k of EMAIL_KINDS) for (const l of ["zh_CN", "en"]) st[`${waTemplateName(k)}|${l}`] = { status: "APPROVED", at: 1 };
  h.sql.prepare("INSERT INTO settings(key,value) VALUES ('whatsapp_templates',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(st));
}
const appIdOf = () => (h.sql.prepare("SELECT id FROM applications ORDER BY submitted_at DESC, rowid DESC LIMIT 1").get() as any).id as string;
async function webhookSecret() {
  h.insert("integrations", { key: "ycloud_webhook_secret", encrypted_value: await encrypt(h.env, SECRET), updated_at: Date.now() });
}
async function hook(event: unknown, secret = SECRET, t = Math.floor(Date.now() / 1000)) {
  const raw = JSON.stringify(event);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${raw}`)))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return h.call("/api/public/whatsapp/webhook", { method: "POST", body: raw, headers: { "Content-Type": "application/json", "YCloud-Signature": `t=${t},s=${sig}` } });
}
const appId = () => (h.sql.prepare("SELECT id FROM applications ORDER BY submitted_at DESC LIMIT 1").get() as any).id as string;
const waRows = () => h.sql.prepare("SELECT * FROM messages WHERE channel='whatsapp' ORDER BY created_at, rowid").all() as any[];
const sends = () => yc.filter((r) => r.url === "/whatsapp/messages");
const apply = (o: Record<string, string | File | null> = {}) => h.call("/api/public/applications", { method: "POST", body: applicationForm(o) });
async function schedule() {
  const r = await h.call(`/api/admin/applications/${appId()}/interviews`, {
    method: "POST",
    user: HR,
    json: { start_at: Date.now() + 3 * 86400000, duration_min: 45, mode: "online", interviewer_ids: ["s-int"] },
  });
  expect(r.status).toBe(201);
  return r.data.interview;
}

describe("WhatsApp settings and templates", () => {
  it("needs the key, number and account before switching on; submits 14 templates once", async () => {
    const bad = await h.call("/api/admin/settings/whatsapp", {
      method: "PUT",
      user: HR,
      json: { switches: { received: true, interview: false, reminder: false, rejection: false }, from: "", waba_id: "", booking_link: false },
    });
    expect(bad.status).toBe(409);
    const ok = await h.call("/api/admin/settings/whatsapp", {
      method: "PUT",
      user: HR,
      json: { switches: { received: true, interview: true, reminder: false, rejection: false }, from: "011-111 1111", waba_id: "waba_1", booking_link: true },
    });
    expect(ok.status).toBe(200);
    expect(ok.data.whatsapp).toMatchObject({ from: "+60111111111", waba_id: "waba_1", api_key: true, webhook: null });
    expect((await h.call("/api/admin/settings/whatsapp", { method: "PUT", user: "hod@example.test", json: {} })).status).toBe(403);

    const sub = await h.call("/api/admin/whatsapp/templates/submit", { method: "POST", user: HR });
    expect(sub.status).toBe(200);
    const created = yc.filter((r) => r.url === "/whatsapp/templates");
    expect(created).toHaveLength(14);
    const invite = created.find((r) => r.body.name === waTemplateName("interview_invite") && r.body.language === "zh_CN")!;
    expect(invite.body).toMatchObject({ wabaId: "waba_1", category: "UTILITY" });
    expect(invite.body.components[0].text).toBe(WA_BODIES.zh.interview_invite);
    expect(invite.body.components[0].example.body_text[0]).toHaveLength(5);
    expect(invite.body.components[1].buttons).toEqual([
      { type: "QUICK_REPLY", text: "确认出席" },
      { type: "QUICK_REPLY", text: "我要改时间" },
    ]);
    // Meta rule: no variable at the very start or end of a template.
    for (const lang of ["zh", "en"] as const)
      for (const k of EMAIL_KINDS) {
        const b = WA_BODIES[lang][k];
        expect(b.startsWith("{{")).toBe(false);
        expect(/\}\}$/.test(b)).toBe(false);
      }
    // Pending ones are not sent again; one that already exists at YCloud is not an error.
    h.sql.prepare("UPDATE settings SET value=? WHERE key='whatsapp_templates'").run(JSON.stringify({}));
    ycFail = [409];
    const again = await h.call("/api/admin/whatsapp/templates/submit", { method: "POST", user: HR });
    expect(again.data.results[0].status).not.toBe("ERROR");
    expect(again.data.whatsapp.templates.find((t: any) => t.kind === "received" && t.lang === "zh").status).toBe("APPROVED");
    h.sql.prepare("UPDATE settings SET value=? WHERE key='whatsapp_templates'").run(
      JSON.stringify(Object.fromEntries(EMAIL_KINDS.flatMap((k) => ["zh_CN", "en"].map((l) => [`${waTemplateName(k)}|${l}`, { status: "PENDING", at: 1 }])))),
    );

    yc = [];
    await h.call("/api/admin/whatsapp/templates/submit", { method: "POST", user: HR });
    expect(yc.filter((r) => r.url === "/whatsapp/templates")).toHaveLength(0);

    const hookSetup = await h.call("/api/admin/whatsapp/webhook/setup", { method: "POST", user: HR });
    expect(hookSetup.data.whatsapp.webhook).not.toBeNull();
    expect(yc.at(-1)!.body.url).toMatch(/\/api\/public\/whatsapp\/webhook$/);
    expect(yc.at(-1)!.body.enabledEvents).toContain("whatsapp.inbound_message.received");
  });
});

describe("WhatsApp sending", () => {
  it("sends next to the email, only approved templates, only to candidates who agreed", async () => {
    waOn({ received: true });
    await apply();
    expect(waRows()).toHaveLength(1);
    await processDueEmails(h.env);
    expect(waRows()[0]).toMatchObject({ status: "skipped", error: "The WhatsApp template is not approved by Meta yet" });

    approveAll();
    await apply({ email: "second@example.test", phone: "019-888 7777" });
    await processDueEmails(h.env);
    const r = waRows().at(-1);
    expect(r).toMatchObject({ status: "sent", to_addr: "+60198887777", delivery: "accepted", provider_id: "ycm_1" });
    const body = sends()[0].body;
    expect(body).toMatchObject({ from: "+60111111111", to: "+60198887777", type: "template", externalId: r.id });
    expect(body.template.name).toBe(waTemplateName("received"));
    expect(body.template.components[0].parameters.map((p: any) => p.text)).toEqual(["Synthetic Candidate", "Operations Executive"]);
    expect(r.body).toContain("Operations Executive");

    // No WhatsApp consent: email only.
    await apply({ email: "third@example.test", phone: "017-111 2222", whatsapp: null });
    expect(waRows()).toHaveLength(2);
  });

  it("puts the confirm / change-time buttons on Interview messages and retries YCloud outages", async () => {
    waOn({ interview: true });
    approveAll();
    await apply();
    const iv = await schedule();
    ycFail = [503];
    await processDueEmails(h.env);
    expect(waRows()[0]).toMatchObject({ kind: "interview_invite", status: "queued", attempts: 1 });
    h.sql.prepare("UPDATE messages SET send_at=0").run();
    await processDueEmails(h.env);
    expect(waRows()[0].status).toBe("sent");
    const comps = sends().at(-1)!.body.template.components;
    expect(comps.slice(1)).toEqual([
      { type: "button", sub_type: "quick_reply", index: 0, parameters: [{ type: "payload", payload: `confirm:${iv.id}` }] },
      { type: "button", sub_type: "quick_reply", index: 1, parameters: [{ type: "payload", payload: `reschedule:${iv.id}` }] },
    ]);
  });
});

describe("WhatsApp webhook", () => {
  it("checks the signature, ignores repeats and never moves delivery backwards", async () => {
    waOn({ received: true });
    approveAll();
    await apply();
    await processDueEmails(h.env);
    const m = waRows()[0];
    expect((await hook({ id: "e0" }, "wrong-secret")).status).toBe(503); // not set up yet
    await webhookSecret();
    expect((await hook({ id: "e1" }, "wrong-secret")).status).toBe(401);
    expect((await hook({ id: "e1" }, SECRET, Math.floor(Date.now() / 1000) - 3600)).status).toBe(401);
    const read = { id: "e2", type: "whatsapp.message.updated", whatsappMessage: { id: m.provider_id, externalId: m.id, status: "read" } };
    expect((await hook(read)).status).toBe(204);
    expect(waRows()[0].delivery).toBe("read");
    await hook({ id: "e3", type: "whatsapp.message.updated", whatsappMessage: { id: m.provider_id, status: "delivered" } });
    await hook({ id: "e4", type: "whatsapp.message.updated", whatsappMessage: { id: m.provider_id, status: "failed", errorMessage: "x" } });
    expect(waRows()[0].delivery).toBe("read");
    expect(await verifyYcloudSignature(SECRET, "t=1,s=abc", "{}", 1000)).toBe(false);
  });

  it("handles the buttons: confirm, then change the time with their own link, then HR has to step in", async () => {
    waOn({ interview: true });
    approveAll();
    await webhookSecret();
    await apply();
    const iv = await schedule();
    await hook({
      id: "b1",
      type: "whatsapp.inbound_message.received",
      whatsappInboundMessage: { from: "60123456789", type: "button", button: { text: "确认出席", payload: `confirm:${iv.id}` }, wamid: "w1" },
    });
    expect((h.sql.prepare("SELECT status FROM interviews").get() as any).status).toBe("confirmed");
    expect(sends().at(-1)!.body).toMatchObject({ type: "text", to: "+60123456789" });

    await hook({
      id: "b2",
      type: "whatsapp.inbound_message.received",
      whatsappInboundMessage: { from: "60123456789", type: "button", button: { text: "我要改时间", payload: `reschedule:${iv.id}` }, wamid: "w2" },
    });
    const reply = sends().at(-1)!.body.text.body as string;
    expect(reply).toMatch(/\/book\/[A-Za-z0-9_-]{20,}/);
    const link = h.sql.prepare("SELECT status, interview_id, reschedule_count FROM booking_links").get() as any;
    expect(link).toMatchObject({ status: "booked", interview_id: iv.id, reschedule_count: 0 });
    // The link opens on "change your time".
    const token = /\/book\/([A-Za-z0-9_-]+)/.exec(reply)![1];
    const view = await h.call(`/api/public/booking/${token}`);
    expect(view.data).toMatchObject({ state: "booked", can_change: true });

    // Used up: the next request goes to HR.
    h.sql.prepare("UPDATE booking_links SET reschedule_count=1").run();
    await hook({
      id: "b3",
      type: "whatsapp.inbound_message.received",
      whatsappInboundMessage: { from: "60123456789", type: "button", button: { text: "我要改时间", payload: `reschedule:${iv.id}` }, wamid: "w3" },
    });
    expect((h.sql.prepare("SELECT status FROM interviews").get() as any).status).toBe("reschedule_requested");
    const inbox = h.sql.prepare("SELECT direction, handled FROM whatsapp_inbox WHERE direction='in' ORDER BY created_at, rowid").all() as any[];
    expect(inbox.map((r) => r.handled)).toEqual([1, 1, 0]);

    // A button for someone else's Interview does nothing.
    await apply({ email: "other@example.test", phone: "019-555 4444" });
    await hook({
      id: "b4",
      type: "whatsapp.inbound_message.received",
      whatsappInboundMessage: { from: "60195554444", type: "button", button: { text: "x", payload: `confirm:${iv.id}` }, wamid: "w4" },
    });
    expect((h.sql.prepare("SELECT status FROM interviews").get() as any).status).toBe("reschedule_requested");
  });

  it("acts on a button when YCloud retries after the first try stored the reply but failed half-way, and only once", async () => {
    waOn({ interview: true });
    approveAll();
    await webhookSecret();
    await apply();
    const iv = await schedule();
    // First try: the reply was stored, then something failed before the button was handled.
    h.insert("whatsapp_inbox", { id: "in-1", application_id: appIdOf(), phone: "+60123456789", direction: "in", type: "button", text: "确认出席", payload: `confirm:${iv.id}`, wamid: "w9", created_at: Date.now() });
    const ev = { type: "whatsapp.inbound_message.received", whatsappInboundMessage: { from: "60123456789", type: "button", button: { text: "确认出席", payload: `confirm:${iv.id}` }, wamid: "w9" } };
    expect((await hook({ id: "r1", ...ev })).status).toBe(204);
    expect((h.sql.prepare("SELECT status FROM interviews").get() as any).status).toBe("confirmed");
    const replies = sends().length;
    // A later repeat (new event id, same message) does nothing more.
    await hook({ id: "r2", ...ev });
    expect(sends().length).toBe(replies);
    expect((h.sql.prepare("SELECT COUNT(*) n FROM whatsapp_inbox WHERE wamid='w9'").get() as any).n).toBe(1);
  });

  it("shows replies and HR's phone messages on the applicant page and Today, and deletes them with the candidate", async () => {
    waOn({ received: true });
    await webhookSecret();
    await apply();
    await hook({ id: "t1", type: "whatsapp.inbound_message.received", whatsappInboundMessage: { from: "+60123456789", type: "text", text: { body: "可以改到下午吗？" }, wamid: "x1" } });
    const today = await h.call("/api/admin/today", { user: HR });
    expect(today.data.whatsapp_replies).toHaveLength(1);
    expect(today.data.whatsapp_replies[0]).toMatchObject({ text: "可以改到下午吗？", name: "Synthetic Candidate" });
    // HR answers on the phone: the echo arrives and the reply counts as handled.
    await hook({ id: "t2", type: "whatsapp.smb.message.echoes", whatsappMessage: { to: "+60123456789", type: "text", text: { body: "可以的" }, wamid: "x2" } });
    const page = await h.call(`/api/admin/applications/${appId()}`, { user: HR });
    expect(page.data.whatsapp.map((l: any) => l.direction)).toEqual(["app", "in"]);
    expect((await h.call("/api/admin/today", { user: HR })).data.whatsapp_replies).toHaveLength(0);
    // Deleting the candidate removes the conversation too.
    const cand = (h.sql.prepare("SELECT candidate_id FROM applications").get() as any).candidate_id;
    expect((await h.call(`/api/admin/candidates/${cand}`, { method: "DELETE", user: HR })).status).toBe(200);
    expect(h.sql.prepare("SELECT COUNT(*) n FROM whatsapp_inbox").get()).toMatchObject({ n: 0 });
  });
});

describe("WhatsApp review fixes", () => {
  it("decides 'already told' per channel: a WhatsApp-only invite never leads to a cancel email", async () => {
    h.insert("integrations", { key: "gmail_refresh_token", encrypted_value: await encrypt(h.env, "x"), updated_at: Date.now() });
    h.insert("settings", { key: "gmail_email", value: BRAND.contactEmail });
    h.sql.prepare("INSERT INTO settings(key,value) VALUES ('email_settings',?)").run(JSON.stringify({ switches: { received: false, interview: true, reminder: false, rejection: false }, rejection_days: 3 }));
    waOn({ interview: true });
    approveAll();
    await apply();
    const iv = await schedule();
    // Pretend: WhatsApp invite went out, the email invite is still waiting (no Meet link yet).
    h.sql.prepare("UPDATE messages SET status='sent' WHERE channel='whatsapp'").run();
    expect((await h.call(`/api/admin/interviews/${iv.id}/cancel`, { method: "POST", user: HR })).status).toBe(200);
    const rows = h.sql.prepare("SELECT kind, channel, status FROM messages WHERE kind='interview_cancel'").all() as any[];
    expect(rows).toEqual([{ kind: "interview_cancel", channel: "whatsapp", status: "queued" }]);
  });

  it("acts on a button from an older application of the same number, once, even if the webhook repeats", async () => {
    waOn({ interview: true });
    approveAll();
    await webhookSecret();
    await apply();
    const iv = await schedule();
    h.insert("jobs", { id: "job-2", slug: "marketing-exec", title: "Marketing Executive", status: "open", created_at: Date.now(), updated_at: Date.now() });
    expect((await apply({ job_slug: "marketing-exec" })).status).toBe(201); // a newer application, same phone
    expect(h.sql.prepare("SELECT COUNT(*) n FROM applications").get()).toMatchObject({ n: 2 });
    const ev = (id: string) => ({
      id,
      type: "whatsapp.inbound_message.received",
      whatsappInboundMessage: { from: "60123456789", type: "button", button: { text: "确认出席", payload: `confirm:${iv.id}` }, wamid: "same-wamid" },
    });
    await hook(ev("r1"));
    await hook(ev("r2")); // YCloud resends under a new event id
    expect((h.sql.prepare("SELECT status FROM interviews").get() as any).status).toBe("confirmed");
    expect(sends().filter((s) => s.body.type === "text")).toHaveLength(1);
    expect(h.sql.prepare("SELECT COUNT(*) n FROM whatsapp_inbox WHERE direction='in'").get()).toMatchObject({ n: 1 });
    expect((h.sql.prepare("SELECT application_id FROM whatsapp_inbox WHERE direction='in'").get() as any).application_id).toBe(iv.application_id);
  });

  it("does not retry a send that timed out (it may have gone)", async () => {
    waOn({ received: true });
    approveAll();
    vi.stubGlobal("fetch", async () => {
      throw new Error("network");
    });
    await apply();
    await processDueEmails(h.env);
    expect(waRows()[0]).toMatchObject({ status: "failed" });
    expect(waRows()[0].error).toContain("may have been sent");
  });
});

describe("WhatsApp shared number and test send", () => {
  it("ignores messages from people who are not candidates, and sends a test only for approved templates", async () => {
    waOn();
    await webhookSecret();
    await hook({ id: "s1", type: "whatsapp.inbound_message.received", whatsappInboundMessage: { from: "60177777777", type: "text", text: { body: "请问课程几钱？" }, wamid: "s1" } });
    await hook({ id: "s2", type: "whatsapp.smb.message.echoes", whatsappMessage: { to: "+60177777777", type: "text", text: { body: "RM500" }, wamid: "s2" } });
    expect(h.sql.prepare("SELECT COUNT(*) n FROM whatsapp_inbox").get()).toMatchObject({ n: 0 });

    const no = await h.call("/api/admin/whatsapp/test", { method: "POST", user: HR, json: { to: "010-821 3123", kind: "received", lang: "zh" } });
    expect(no.status).toBe(409);
    approveAll();
    const ok = await h.call("/api/admin/whatsapp/test", { method: "POST", user: HR, json: { to: "010-821 3123", kind: "interview_invite", lang: "zh" } });
    expect(ok.status).toBe(200);
    const b = sends().at(-1)!.body;
    expect(b).toMatchObject({ to: "+60108213123", from: "+60111111111", type: "template" });
    expect(b.template.components).toHaveLength(1); // no Interview: no button payloads
    expect((await h.call("/api/admin/whatsapp/test", { method: "POST", user: "hod@example.test", json: { to: "1", kind: "received", lang: "zh" } })).status).toBe(403);
  });
});

describe("HR replies in the admin", () => {
  const ask = (text = "Can I bring my portfolio?", id = "r1") =>
    hook({ id, type: "whatsapp.inbound_message.received", whatsappInboundMessage: { from: "+60123456789", type: "text", text: { body: text }, wamid: `w-${id}` } });
  const reply = (text: string, user = HR) => h.call(`/api/admin/applications/${appId()}/whatsapp/reply`, { method: "POST", user, json: { text } });

  it("replies within 24 hours of the candidate's message, marks it handled and logs it without the text", async () => {
    waOn();
    await webhookSecret();
    await apply();
    // Nothing from the candidate yet: no free text allowed.
    const before = await h.call(`/api/admin/applications/${appId()}`, { user: HR });
    expect(before.data.whatsapp_reply).toMatchObject({ open_until: null });
    expect((await reply("Hello")).status).toBe(409);
    await ask();
    const page = await h.call(`/api/admin/applications/${appId()}`, { user: HR });
    expect(page.data.whatsapp_reply.open_until).toBeGreaterThan(Date.now() + 23 * 3600000);
    const r = await reply("  Yes, please bring it.  ");
    expect(r.status).toBe(200);
    expect(sends().at(-1)!.body).toMatchObject({ from: "+60111111111", to: "+60123456789", type: "text", text: { body: "Yes, please bring it." } });
    const out = r.data.whatsapp.find((l: any) => l.direction === "out");
    expect(out).toMatchObject({ type: "hr", handled_by: HR, text: "Yes, please bring it." });
    expect(r.data.whatsapp.find((l: any) => l.direction === "in")).toMatchObject({ handled: 1, handled_by: HR });
    expect((await h.call("/api/admin/today", { user: HR })).data.whatsapp_replies).toHaveLength(0);
    const log = h.sql.prepare("SELECT * FROM activity_log WHERE action='whatsapp.reply'").get() as any;
    expect(log.actor).toBe(HR);
    expect(JSON.stringify(log)).not.toContain("bring it");
  });
  it("refuses after 24 hours, for staff who are not Admin, and for candidates who asked us to stop", async () => {
    waOn();
    await webhookSecret();
    await apply();
    await ask();
    expect((await reply("Hi", "int@example.test")).status).toBe(403);
    h.sql.prepare("UPDATE whatsapp_inbox SET created_at=?").run(Date.now() - 25 * 3600000);
    const late = await reply("Hi");
    expect(late.status).toBe(409);
    expect(late.data.error.message).toContain("more than 24 hours");
    await ask("one more", "r2");
    h.sql.prepare("UPDATE candidates SET whatsapp_opt_out=1").run();
    expect((await reply("Hi")).status).toBe(409);
    expect(sends()).toHaveLength(0);
  });
  it("counts a message filed under the person's other application, and marks it handled too", async () => {
    waOn();
    await webhookSecret();
    await apply();
    const first = appId();
    await apply({ job_slug: "ops-exec", email: "candidate@example.test", submission_key: crypto.randomUUID() });
    h.sql.prepare("UPDATE applications SET submitted_at=submitted_at-1000 WHERE id=?").run(first);
    await ask();
    // The message was filed under the latest application; reply from the older one.
    const other = (h.sql.prepare("SELECT application_id FROM whatsapp_inbox").get() as any).application_id;
    const target = other === first ? (h.sql.prepare("SELECT id FROM applications WHERE id!=?").get(first) as any).id : first;
    const r = await h.call(`/api/admin/applications/${target}/whatsapp/reply`, { method: "POST", user: HR, json: { text: "Thanks!" } });
    expect(r.status).toBe(200);
    expect(h.sql.prepare("SELECT COUNT(*) n FROM whatsapp_inbox WHERE direction='in' AND handled=0").get()).toMatchObject({ n: 0 });
  });
  it("does not resend or store a reply when YCloud times out (it may have gone)", async () => {
    waOn();
    await webhookSecret();
    await apply();
    await ask();
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      throw new Error("network");
    });
    const r = await reply("Hello");
    expect(r.status).toBe(504);
    expect(r.data.error.message).toContain("may have been sent");
    expect(calls).toBe(1);
    expect(h.sql.prepare("SELECT COUNT(*) n FROM whatsapp_inbox WHERE direction='out'").get()).toMatchObject({ n: 0 });
  });
});

describe("After-hours reply", () => {
  const hours = (days: number[], start: string, end: string) =>
    h.sql
      .prepare("INSERT INTO settings(key,value) VALUES ('booking_settings',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run(JSON.stringify({ days, start, end }));
  const on = () => {
    waOn();
    const s = JSON.parse((h.sql.prepare("SELECT value FROM settings WHERE key='whatsapp_settings'").get() as any).value);
    h.sql.prepare("UPDATE settings SET value=? WHERE key='whatsapp_settings'").run(JSON.stringify({ ...s, after_hours_reply: true }));
  };
  const write = (id: string, text = "请问还在招人吗？") =>
    hook({ id, type: "whatsapp.inbound_message.received", whatsappInboundMessage: { from: "+60123456789", type: "text", text: { body: text }, wamid: `w-${id}` } });
  const autos = () => h.sql.prepare("SELECT * FROM whatsapp_inbox WHERE direction='out' AND type='auto'").all() as any[];

  it("answers a typed message outside working hours once a day, in the candidate's language, and leaves it for HR", async () => {
    on();
    hours([1, 2, 3, 4, 5, 6], "00:00", "00:01"); // practically always closed
    await webhookSecret();
    await apply({ lang: "zh" });
    await write("a1");
    await write("a2", "还有一个问题");
    expect(autos()).toHaveLength(1);
    expect(sends()).toHaveLength(1);
    expect(sends()[0].body.text.body).toContain("现在是下班时间");
    expect(sends()[0].body.text.body).toContain("周一至周六 00:00–00:01");
    expect(h.sql.prepare("SELECT COUNT(*) n FROM whatsapp_inbox WHERE direction='in' AND handled=0").get()).toMatchObject({ n: 2 });
    const page = await h.call(`/api/admin/applications/${appId()}`, { user: HR });
    expect(page.data.whatsapp.find((l: any) => l.type === "auto")).toBeTruthy();
  });
  it("stays quiet during working hours, when switched off, for button presses and for candidates who asked us to stop", async () => {
    await webhookSecret();
    await apply();
    waOn(); // after-hours reply off
    hours([1, 2, 3, 4, 5, 6, 7], "00:00", "00:01");
    await write("b1");
    on();
    hours([1, 2, 3, 4, 5, 6, 7], "00:00", "23:59");
    const nearMidnight = new Date(Date.now() + TZ_OFFSET_MS).getUTCHours() === 23 && new Date(Date.now() + TZ_OFFSET_MS).getUTCMinutes() === 59;
    await write("b2");
    hours([1, 2, 3, 4, 5, 6], "00:00", "00:01");
    await hook({ id: "b3", type: "whatsapp.inbound_message.received", whatsappInboundMessage: { from: "+60123456789", type: "button", button: { text: "I'll be there", payload: "confirm:nope-nope-nope" }, wamid: "w-b3" } });
    h.sql.prepare("UPDATE candidates SET whatsapp_opt_out=1").run();
    await write("b4");
    expect(autos()).toHaveLength(nearMidnight ? 1 : 0);
  });
});

describe("Message flows: WhatsApp versions and auto replies", () => {
  const view = () => h.call("/api/admin/messages", { user: HR });
  it("keeps sending the approved text while a new version is reviewed, then switches by itself, and cleans up the old one", async () => {
    waOn({ received: true });
    approveAll();
    await webhookSecret();
    // The agreed new wording starts as a draft; an Interviewer cannot touch this page.
    expect((await h.call("/api/admin/messages", { user: "int@example.test" })).status).toBe(403);
    expect((await view()).data.whatsapp.texts.received.zh.next).toMatchObject({ v: 2, status: "DRAFT" });
    // A text Meta would refuse is refused here first.
    const bad = await h.call("/api/admin/messages/wa/received", { method: "PUT", user: HR, json: { lang: "en", body: "{candidate_name} thanks" } });
    expect(bad.status).toBe(400);
    const en = await h.call("/api/admin/messages/wa/received", { method: "PUT", user: HR, json: { lang: "en", body: "Hello {candidate_name}, we got your application for {job_title}. Thanks!" } });
    expect(en.data.whatsapp.texts.received.en.next).toMatchObject({ v: 2, status: "DRAFT" });
    const sub = await h.call("/api/admin/messages/wa/received/submit", { method: "POST", user: HR });
    expect(sub.status).toBe(200);
    const created = yc.filter((r) => r.url === "/whatsapp/templates" && r.body?.name === `${BRAND.waTemplatePrefix}_received_v2`);
    expect(created.map((r) => r.body.language).sort()).toEqual(["en", "zh_CN"]);
    expect(created.find((r) => r.body.language === "en")!.body.components[0].text).toBe("Hello {{1}}, we got your application for {{2}}. Thanks!");

    // Still under review: the approved v1 goes out.
    await apply({ lang: "en" });
    await processDueEmails(h.env);
    expect(sends().at(-1)!.body.template.name).toBe(`${BRAND.waTemplatePrefix}_received_v1`);

    // Meta approves the English one: English switches to v2, Chinese keeps v1 until its own approval.
    await hook({ id: "t-ok", type: "whatsapp.template.reviewed", whatsappTemplate: { name: `${BRAND.waTemplatePrefix}_received_v2`, language: "en", status: "APPROVED" } });
    await apply({ lang: "en", email: "second@example.test", phone: "019-888 7777" });
    await processDueEmails(h.env);
    const last = sends().at(-1)!.body;
    expect(last.template.name).toBe(`${BRAND.waTemplatePrefix}_received_v2`);
    expect(last.template.components[0].parameters.map((p: any) => p.text)).toEqual(["Synthetic Candidate", "Operations Executive"]);
    const v = (await view()).data.whatsapp;
    expect(v.texts.received.en.live.v).toBe(2);
    expect(v.texts.received.zh.live.v).toBe(1);
    expect(v.old).toEqual([]); // v1 is still the Chinese one

    await hook({ id: "t-ok2", type: "whatsapp.template.reviewed", whatsappTemplate: { name: `${BRAND.waTemplatePrefix}_received_v2`, language: "zh_CN", status: "APPROVED" } });
    expect((await view()).data.whatsapp.old).toEqual([`${BRAND.waTemplatePrefix}_received_v1`]);
    const clean = await h.call("/api/admin/messages/wa/cleanup", { method: "POST", user: HR, json: { name: `${BRAND.waTemplatePrefix}_received_v1` } });
    expect(clean.status).toBe(200);
    expect(yc.some((r) => r.url.endsWith(`/whatsapp/templates/waba_1/${BRAND.waTemplatePrefix}_received_v1`))).toBe(true);
    expect(clean.data.whatsapp.old).toEqual([]);
    // A version in use cannot be deleted.
    expect((await h.call("/api/admin/messages/wa/cleanup", { method: "POST", user: HR, json: { name: `${BRAND.waTemplatePrefix}_received_v2` } })).status).toBe(409);
    // A deleted name is remembered, so a new draft never reuses its number.
    expect(JSON.parse((h.sql.prepare("SELECT value FROM settings WHERE key='whatsapp_templates'").get() as any).value)[`${BRAND.waTemplatePrefix}_received_v1|en`].status).toBe("DELETED");
    const again = await h.call("/api/admin/messages/wa/received", { method: "PUT", user: HR, json: { lang: "en", body: "Hi {candidate_name}, thanks for applying for {job_title}. See you soon!" } });
    expect(again.data.whatsapp.texts.received.en.next.v).toBe(3);
  });

  it("uses HR's wording for the button replies and the after-hours reply, and keeps the reschedule link", async () => {
    waOn({ interview: true });
    approveAll();
    await webhookSecret();
    const auto = (await view()).data.settings.auto;
    const noLink = await h.call("/api/admin/messages/settings", { method: "PUT", user: HR, json: { auto: { ...auto, reschedule: { zh: "请联系 HR", en: auto.reschedule.en } } } });
    expect(noLink.status).toBe(400);
    const ok = await h.call("/api/admin/messages/settings", { method: "PUT", user: HR, json: { auto: { ...auto, confirmed: { zh: "收到，面试当天请提早 10 分钟到！", en: auto.confirmed.en } } } });
    expect(ok.status).toBe(200);
    await apply({ lang: "zh" });
    const iv = await schedule();
    await hook({ id: "c1", type: "whatsapp.inbound_message.received", whatsappInboundMessage: { from: "60123456789", type: "button", button: { text: "确认出席", payload: `confirm:${iv.id}` }, wamid: "c1" } });
    expect(sends().at(-1)!.body.text.body).toBe("收到，面试当天请提早 10 分钟到！");
    // Back to the original wording when it equals the default (not stored).
    const back = await h.call("/api/admin/messages/settings", { method: "PUT", user: HR, json: { auto } });
    expect(back.data.settings.auto.confirmed.zh).toBe("谢谢确认！到时见。");
    expect(JSON.parse((h.sql.prepare("SELECT value FROM settings WHERE key='message_settings'").get() as any).value).auto).toEqual({});
  });

  it("switches a flow on only when its channel is ready", async () => {
    const off = await h.call("/api/admin/messages/switch", { method: "PUT", user: HR, json: { channel: "whatsapp", key: "received", on: true } });
    expect(off.status).toBe(409);
    waOn();
    const on = await h.call("/api/admin/messages/switch", { method: "PUT", user: HR, json: { channel: "whatsapp", key: "after_hours", on: true } });
    expect(on.data.whatsapp.after_hours_reply).toBe(true);
    expect((await h.call("/api/admin/messages/switch", { method: "PUT", user: HR, json: { channel: "email", key: "received", on: true } })).status).toBe(409);
  });
});

describe("Moving to another WhatsApp account", () => {
  it("forgets the old approvals and makes the newest wording the text to submit there", async () => {
    waOn();
    approveAll();
    const put = (waba: string, from: string) =>
      h.call("/api/admin/settings/whatsapp", {
        method: "PUT",
        user: HR,
        json: { switches: { received: false, interview: false, reminder: false, rejection: false }, from, waba_id: waba, booking_link: false, after_hours_reply: false },
      });
    // Same account, new number: approvals stay.
    expect((await put("waba_1", "+60 11-222 2222")).status).toBe(200);
    expect((await h.call("/api/admin/messages", { user: HR })).data.whatsapp.texts.received.zh.live.status).toBe("APPROVED");
    // New account: nothing is approved there; the agreed new "received" text becomes the one to submit.
    expect((await put("waba_2", "+60 11-222 2222")).status).toBe(200);
    const v = (await h.call("/api/admin/messages", { user: HR })).data.whatsapp.texts.received;
    expect(v.zh.live).toMatchObject({ v: 2, status: "NOT_SUBMITTED" });
    expect(v.zh.next).toBeNull();
    expect(v.zh.live.body).toContain("感谢你抽出时间");
    await h.call("/api/admin/whatsapp/templates/submit", { method: "POST", user: HR });
    const names = yc.filter((r) => r.url === "/whatsapp/templates").map((r) => `${r.body.wabaId}:${r.body.name}:${r.body.language}`);
    expect(names).toContain(`waba_2:${BRAND.waTemplatePrefix}_received_v2:zh_CN`);
    expect(names).toContain(`waba_2:${BRAND.waTemplatePrefix}_reminder_v2:en`);
    expect(names).toHaveLength(14);
  });
});
