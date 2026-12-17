import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applicationForm, fakeGoogle, harness } from "./harness";
import { encrypt } from "../worker/lib";
import { processDueEmails } from "../worker/emails";
import { buildMime } from "../worker/gmail";
import { BRAND } from "../shared/brand";

const ADMIN = "admin@example.test";
const HR = "hr@example.test";

/** Decodes a raw Gmail message into headers + body. */
function decode(raw: string) {
  const text = new TextDecoder().decode(Uint8Array.from(atob(raw.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));
  const [head, ...rest] = text.split("\r\n\r\n");
  const headers = Object.fromEntries(
    head.split("\r\n").map((l) => {
      const i = l.indexOf(": ");
      return [l.slice(0, i).toLowerCase(), l.slice(i + 2)];
    }),
  );
  const word = (v: string) => v.replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_, b) => new TextDecoder().decode(Uint8Array.from(atob(b), (c) => c.charCodeAt(0))));
  const b64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\r\n/g, "")), (c) => c.charCodeAt(0)));
  const rawBody = rest.join("\r\n\r\n");
  let body = "";
  let html = "";
  const boundary = /boundary="([^"]+)"/.exec(headers["content-type"] || "")?.[1];
  if (boundary) {
    // multipart/alternative: a text part and an HTML part
    for (const part of rawBody.split(`--${boundary}`)) {
      const [ph, ...pb] = part.replace(/^\r\n/, "").split("\r\n\r\n");
      if (/text\/plain/.test(ph)) body = b64(pb.join("\r\n\r\n").trim());
      if (/text\/html/.test(ph)) html = b64(pb.join("\r\n\r\n").trim());
    }
  } else body = b64(rawBody);
  return { from: word(headers.from), to: headers.to, bcc: headers.bcc || "", subject: word(headers.subject), body, html };
}

let h: ReturnType<typeof harness>;
let g: ReturnType<typeof fakeGoogle>;
let sent: ReturnType<typeof decode>[];
let gmailStatus: number[];
let tokenEmail: string;

beforeEach(async () => {
  h = harness({ EMAIL_BCC: "admin@example.com" });
  g = fakeGoogle();
  sent = [];
  gmailStatus = [];
  tokenEmail = BRAND.contactEmail;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (url === "https://gmail.googleapis.com/gmail/v1/users/me/messages/send") {
      const status = gmailStatus.shift() ?? 200;
      if (status === 0) throw new DOMException("The operation timed out.", "TimeoutError"); // no answer from Gmail
      if (status !== 200) return new Response("err", { status });
      sent.push(decode(JSON.parse(String(init.body)).raw));
      return Response.json({ id: `gm-${sent.length}` });
    }
    if (url === "https://oauth2.googleapis.com/token" && String(init.body).includes("grant_type=authorization_code")) {
      const payload = btoa(JSON.stringify({ email: tokenEmail })).replace(/=+$/, "");
      return Response.json({ refresh_token: "gmail-refresh", id_token: `x.${payload}.y`, scope: "https://www.googleapis.com/auth/gmail.send openid email" });
    }
    return g.fetchMock(input, init);
  });
  await h.connectGoogle();
});
afterEach(() => {
  vi.unstubAllGlobals();
  h.close();
});

async function connectGmail(email = BRAND.contactEmail) {
  h.insert("integrations", { key: "gmail_refresh_token", encrypted_value: await encrypt(h.env, "gmail-refresh"), updated_at: Date.now() });
  h.insert("settings", { key: "gmail_email", value: email });
}
function switches(on: Partial<Record<"received" | "interview" | "reminder" | "rejection", boolean>>, days = 3) {
  h.sql
    .prepare("INSERT INTO settings(key,value) VALUES ('email_settings',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run(JSON.stringify({ switches: { received: false, interview: false, reminder: false, rejection: false, ...on }, rejection_days: days }));
}
const appId = () => (h.sql.prepare("SELECT id FROM applications ORDER BY submitted_at DESC LIMIT 1").get() as any).id as string;
const rows = () => h.sql.prepare("SELECT kind, status, error, send_at, interview_id FROM messages ORDER BY created_at, rowid").all() as any[];
const apply = (o: Record<string, string | File | null> = {}) => h.call("/api/public/applications", { method: "POST", body: applicationForm(o) });
const start = Date.now() + 3 * 86400000;
const schedule = (id: string, extra: Record<string, unknown> = {}) =>
  h.call(`/api/admin/applications/${id}/interviews`, {
    method: "POST",
    user: HR,
    json: { start_at: start, duration_min: 60, mode: "online", interviewer_ids: ["s-int"], ...extra },
  });

describe("F5 application received", () => {
  it("sends from hr@ with a hidden copy to admin@ and the job's HOD, in the candidate's language", async () => {
    await connectGmail();
    switches({ received: true });
    h.sql.prepare("UPDATE jobs SET hod_staff_id='s-hod', title_en='Operations Executive' WHERE id='job-1'").run();
    await apply({ lang: "zh" });
    expect(await processDueEmails(h.env)).toBe(1);
    expect(sent).toHaveLength(1);
    const m = sent[0];
    expect(m.from).toBe(`${BRAND.name} HR <${BRAND.contactEmail}>`);
    expect(m.to).toBe("candidate@example.test");
    expect(m.bcc.split(", ").sort()).toEqual(["admin@example.com", "hod@example.test"]);
    expect(m.subject).toBe("我们已收到你的申请：Operations Executive");
    expect(m.body).toContain("Synthetic Candidate 你好");
    expect(m.body).toContain("不想再收到这类邮件");
    expect(rows()[0]).toMatchObject({ kind: "received", status: "sent" });
    // Nothing is sent twice.
    expect(await processDueEmails(h.env)).toBe(0);
  });
  it("stops copying a job's HOD who was later made an interviewer", async () => {
    await connectGmail();
    switches({ received: true });
    h.sql.prepare("UPDATE jobs SET hod_staff_id='s-hod' WHERE id='job-1'").run();
    h.sql.prepare("UPDATE staff SET role='interviewer' WHERE id='s-hod'").run();
    await apply({ lang: "zh" });
    expect(await processDueEmails(h.env)).toBe(1);
    expect(sent[0].bcc.split(", ")).toEqual(["admin@example.com"]);
  });

  it("does nothing while switched off or not connected, and skips candidates who opted out", async () => {
    await apply();
    expect(rows()).toHaveLength(0);
    switches({ received: true });
    await apply({ email: "b@example.test" });
    expect(rows()).toHaveLength(0); // mailbox not connected
    await connectGmail();
    await apply({ email: "c@example.test" });
    h.sql.prepare("UPDATE candidates SET email_opt_out=1 WHERE email='c@example.test'").run();
    await processDueEmails(h.env);
    expect(sent).toHaveLength(0);
    expect(rows()[0]).toMatchObject({ status: "skipped", error: "Candidate asked not to receive emails" });
  });
});

describe("F5 Interview emails", () => {
  beforeEach(async () => {
    await connectGmail();
    switches({ interview: true, reminder: true });
    await apply();
  });

  it("books, reschedules and cancels, keeping the reminder in step", async () => {
    const id = appId();
    const iv = (await schedule(id)).data.interview;
    await processDueEmails(h.env);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toContain("Interview for Operations Executive");
    expect(sent[0].body).toMatch(/https:\/\/meet\.google\.com\//);
    const first = rows().filter((r) => r.kind === "reminder");
    expect(first.map((r) => [r.status, r.send_at])).toEqual([
      ["queued", start - 24 * 3600000],
      ["queued", start - 2 * 3600000],
    ]);

    // New time: "changed" email, old reminder cancelled, new reminder.
    const later = start + 86400000;
    await h.call(`/api/admin/interviews/${iv.id}`, {
      method: "PATCH",
      user: HR,
      json: { start_at: later, duration_min: 60, mode: "online", interviewer_ids: ["s-int"], owner_staff_id: "s-hr" },
    });
    await processDueEmails(h.env);
    expect(sent[1].subject).toContain("New interview time");
    const reminders = rows().filter((r) => r.kind === "reminder");
    expect(reminders.map((r) => r.status)).toEqual(["cancelled", "cancelled", "queued", "queued"]);
    expect(reminders.slice(2).map((r) => r.send_at)).toEqual([later - 24 * 3600000, later - 2 * 3600000]);

    // Only interviewers changed: no email to the candidate.
    await h.call(`/api/admin/interviews/${iv.id}`, {
      method: "PATCH",
      user: HR,
      json: { start_at: later, duration_min: 60, mode: "online", interviewer_ids: ["s-int2"], owner_staff_id: "s-hr" },
    });
    await processDueEmails(h.env);
    expect(sent).toHaveLength(2);

    await h.call(`/api/admin/interviews/${iv.id}/cancel`, { method: "POST", user: HR });
    await processDueEmails(h.env);
    expect(sent[2].subject).toContain("Interview cancelled");
    expect(rows().filter((r) => r.kind === "reminder").map((r) => r.status)).toEqual(["cancelled", "cancelled", "cancelled", "cancelled"]);
  });

  it("replaces an invitation that was not sent yet, and sends a due reminder with the latest details", async () => {
    const iv = (await schedule(appId())).data.interview;
    await h.call(`/api/admin/interviews/${iv.id}`, {
      method: "PATCH",
      user: HR,
      json: { start_at: start + 3600000, duration_min: 45, mode: "onsite", location: `${BRAND.name}, Level 3`, interviewer_ids: ["s-int"], owner_staff_id: "s-hr" },
    });
    h.sql.prepare("UPDATE messages SET send_at=0 WHERE kind='reminder' AND status='queued'").run();
    await processDueEmails(h.env);
    expect(sent).toHaveLength(3); // invitation + both reminders (made due)
    const invite = sent.find((m) => m.subject.startsWith("Interview for"))!;
    const reminder = sent.find((m) => m.subject.startsWith("Reminder"))!;
    expect(invite.body).toContain(`${BRAND.name}, Level 3`);
    expect(invite.body).toContain("45 minutes");
    expect(reminder.body).toContain(`${BRAND.name}, Level 3`);
    expect(rows().filter((r) => r.kind === "interview_invite").map((r) => r.status)).toEqual(["cancelled", "sent"]);
  });

  it("skips a late reminder once the Interview has started", async () => {
    await schedule(appId());
    h.sql.prepare("UPDATE interviews SET start_at=?").run(Date.now() - 60000);
    h.sql.prepare("UPDATE messages SET send_at=0").run();
    await processDueEmails(h.env);
    expect(rows().find((r) => r.kind === "reminder")).toMatchObject({ status: "skipped", error: "Interview already started" });
  });

  it("sends only the 2-hour reminder for an Interview less than a day away, and none when it is very close", async () => {
    await schedule(appId(), { start_at: Date.now() + 5 * 3600000 });
    expect(rows().map((r) => r.kind)).toEqual(["interview_invite", "reminder"]);
    expect(rows()[1].send_at).toBeLessThan(Date.now() + 3 * 3600000 + 5000);
  });
  it("words the reminder without 'tomorrow' (it also goes 2 hours before)", async () => {
    await schedule(appId());
    h.sql.prepare("UPDATE messages SET send_at=0 WHERE kind='reminder'").run();
    await processDueEmails(h.env);
    const reminders = sent.filter((m) => m.subject.startsWith("Reminder"));
    expect(reminders).toHaveLength(2);
    expect(reminders[0].subject).not.toMatch(/tomorrow/i);
  });
});

describe("F5 not-selected message (sent by HR, never automatic)", () => {
  beforeEach(async () => {
    await connectGmail();
    switches({ rejection: true }, 3);
    await apply();
  });
  const reject = (id: string, status = "rejected") => h.call(`/api/admin/applications/${id}`, { method: "PATCH", user: HR, json: { status } });
  const send = (id: string, user = HR) => h.call(`/api/admin/applications/${id}/rejection/send`, { method: "POST", user });
  async function interviewed(id: string) {
    const iv = (await schedule(id)).data.interview;
    await h.call(`/api/admin/interviews/${iv.id}/status`, { method: "POST", user: HR, json: { status: "completed" } });
    return iv;
  }

  it("queues nothing when the status becomes Rejected; HR sends it, only after an Interview", async () => {
    const id = appId();
    await reject(id);
    expect(rows()).toHaveLength(0);
    const noIv = await send(id);
    expect(noIv.status).toBe(409);
    expect(noIv.data.error.message).toContain("only for candidates who had one");

    await reject(id, "reviewing");
    await interviewed(id);
    await reject(id);
    expect(rows().filter((r) => r.kind === "rejection")).toHaveLength(0); // still nothing automatic
    const page = await h.call(`/api/admin/applications/${id}`, { user: HR });
    expect(page.data.rejection).toMatchObject({ can_send: true });
    expect((await send(id, "int@example.test")).status).toBe(403);

    const t = Date.now();
    const r = await send(id);
    expect(r.status).toBe(200);
    expect(rows().find((x) => x.kind === "rejection").send_at).toBeLessThanOrEqual(t + 1000);
    await processDueEmails(h.env);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe("Your application for Operations Executive");
    const again = await send(id);
    expect(again.status).toBe(409);
    expect(again.data.error.message).toBe("Already sent.");
    expect(h.sql.prepare("SELECT COUNT(*) n FROM activity_log WHERE action='rejection.sent'").get()).toMatchObject({ n: 1 });
  });

  it("refuses when the switch is off or the status is not Rejected", async () => {
    const id = appId();
    await interviewed(id);
    expect((await send(id)).status).toBe(409); // not Rejected
    await reject(id);
    switches({ rejection: false });
    const off = await send(id);
    expect(off.status).toBe(409);
    expect(off.data.error.code).toBe("REJECTION_NOT_SENT");
    expect(rows().filter((r) => r.kind === "rejection")).toHaveLength(0);
  });

  it("stops Interview emails once Rejected", async () => {
    switches({ rejection: true, interview: true, reminder: true });
    const id = appId();
    await schedule(id);
    await processDueEmails(h.env); // invitation sent
    await reject(id);
    expect(rows().filter((r) => r.kind === "reminder").map((r) => r.status)).toEqual(["cancelled", "cancelled"]);
  });

  it("is skipped if the status is no longer Rejected when it goes out", async () => {
    const id = appId();
    await interviewed(id);
    await reject(id);
    expect((await send(id)).status).toBe(200);
    h.sql.prepare("UPDATE applications SET status='hired'").run(); // changed without going through the API
    await processDueEmails(h.env);
    expect(sent).toHaveLength(0);
    expect(rows().find((x) => x.kind === "rejection")).toMatchObject({ status: "skipped", error: "Status is no longer Rejected" });
  });
});

describe("F5 failures, retries and HR controls", () => {
  beforeEach(async () => {
    await connectGmail();
    switches({ received: true });
    await apply();
  });

  it("can always switch emails off or edit wording, even after the mailbox is disconnected", async () => {
    h.sql.prepare("DELETE FROM integrations WHERE key='gmail_refresh_token'").run();
    const all = (await h.call("/api/admin/settings", { user: ADMIN })).data.emails;
    const off = { switches: { received: false, interview: false, reminder: false, rejection: false }, rejection_days: 3, templates: all.templates };
    expect((await h.call("/api/admin/settings/emails", { method: "PUT", user: ADMIN, json: off })).status).toBe(200);
    const keep = { ...off, switches: { ...off.switches, received: true } };
    expect((await h.call("/api/admin/settings/emails", { method: "PUT", user: ADMIN, json: keep })).status).toBe(409);
  });

  it("retries short Gmail problems, stops after 3 tries, and fails at once when access is refused", async () => {
    gmailStatus = [503, 503, 503];
    for (let n = 0; n < 3; n++) {
      h.sql.prepare("UPDATE messages SET send_at=0 WHERE status='queued'").run();
      await processDueEmails(h.env);
    }
    expect(rows()[0]).toMatchObject({ status: "failed" });

    await apply({ email: "b@example.test" });
    gmailStatus = [401];
    await processDueEmails(h.env);
    expect(rows()[1]).toMatchObject({ status: "failed", error: expect.stringContaining("Reconnect") });

    // HR presses Retry: it goes out.
    const failed = (h.sql.prepare("SELECT id FROM messages WHERE status='failed' LIMIT 1").get() as any).id;
    const r = await h.call(`/api/admin/messages/${failed}/send-now`, { method: "POST", user: HR });
    expect(r.status).toBe(200);
    expect(sent).toHaveLength(1);
  });

  it("does not retry by itself when Gmail never answered, because it may have gone out", async () => {
    gmailStatus = [0];
    await processDueEmails(h.env);
    expect(rows()[0]).toMatchObject({ status: "failed", error: expect.stringContaining("Sent folder") });
    h.sql.prepare("UPDATE messages SET send_at=0").run();
    await processDueEmails(h.env);
    expect(sent).toHaveLength(0);
  });

  it("lets Admin cancel a waiting email; HOD cannot; the applicant page lists them", async () => {
    const m = (h.sql.prepare("SELECT id FROM messages").get() as any).id;
    expect((await h.call(`/api/admin/messages/${m}/cancel`, { method: "POST", user: "hod@example.test" })).status).toBe(403);
    expect((await h.call(`/api/admin/messages/${m}/cancel`, { method: "POST", user: HR })).status).toBe(200);
    await processDueEmails(h.env);
    expect(sent).toHaveLength(0);
    const page = await h.call(`/api/admin/applications/${appId()}`, { user: HR });
    expect(page.data.messages[0]).toMatchObject({ kind: "received", status: "cancelled" });
    // HOD sees the list (read-only); Interviewers don't get it.
    expect((await h.call(`/api/admin/applications/${appId()}`, { user: "hod@example.test" })).data.messages).toBeDefined();
  });

  it("deletes a candidate's emails with the candidate", async () => {
    const cid = (h.sql.prepare("SELECT candidate_id FROM applications").get() as any).candidate_id;
    expect((await h.call(`/api/admin/candidates/${cid}`, { method: "DELETE", user: ADMIN })).status).toBe(200);
    expect(rows()).toHaveLength(0);
  });
});

describe("F5 settings and mailbox connection", () => {
  it("connects only the hr@ mailbox through the shared Google callback", async () => {
    const go = await h.call("/api/admin/google/gmail/connect", { user: ADMIN });
    expect(go.status).toBe(302);
    const loc = new URL(go.res.headers.get("Location")!);
    expect(loc.searchParams.get("scope")).toContain("gmail.send");
    expect(loc.searchParams.get("login_hint")).toBe(BRAND.contactEmail);
    const state = loc.searchParams.get("state")!;
    expect(state.startsWith("gmail:")).toBe(true);

    tokenEmail = "someone@example.com";
    let cb = await h.call(`/api/admin/google/callback?state=${encodeURIComponent(state)}&code=abc`, { user: ADMIN });
    expect(cb.res.headers.get("Location")).toContain("gmail=wrong");

    const go2 = await h.call("/api/admin/google/gmail/connect", { user: ADMIN });
    const state2 = new URL(go2.res.headers.get("Location")!).searchParams.get("state")!;
    tokenEmail = "HR@example.com";
    cb = await h.call(`/api/admin/google/callback?state=${encodeURIComponent(state2)}&code=abc`, { user: ADMIN });
    expect(cb.res.headers.get("Location")).toBe("/admin/settings?gmail=connected");
    const s = await h.call("/api/admin/settings", { user: ADMIN });
    expect(s.data.emails.connected).toMatchObject({ email: BRAND.contactEmail, ok: true });
    // The calendar connection is untouched.
    expect(s.data.google.connected_at).toBeTruthy();
    expect(JSON.stringify(s.data)).not.toContain("gmail-refresh");
  });
  it("sends a cancelled mailbox sign-in back to the email card, not the calendar card", async () => {
    const go = await h.call("/api/admin/google/gmail/connect", { user: ADMIN });
    const state = new URL(go.res.headers.get("Location")!).searchParams.get("state")!;
    const cb = await h.call(`/api/admin/google/callback?state=${encodeURIComponent(state)}&error=access_denied`, { user: ADMIN });
    expect(cb.res.headers.get("Location")).toBe("/admin/settings?gmail=failed&reason=access_denied");
  });

  it("will not switch emails on without the mailbox, saves only changed wording, and sends a test to the admin", async () => {
    const all = (await h.call("/api/admin/settings", { user: ADMIN })).data.emails;
    const payload = { switches: { received: true, interview: false, reminder: false, rejection: false }, rejection_days: 5, templates: all.templates };
    expect((await h.call("/api/admin/settings/emails", { method: "PUT", user: ADMIN, json: payload })).status).toBe(409);
    await connectGmail();
    payload.templates.en.received.subject = "Thanks for applying – {job_title}";
    const r = await h.call("/api/admin/settings/emails", { method: "PUT", user: ADMIN, json: payload });
    expect(r.status).toBe(200);
    expect(r.data.emails).toMatchObject({ rejection_days: 5, switches: { received: true } });
    expect(JSON.parse((h.sql.prepare("SELECT value FROM settings WHERE key='email_templates'").get() as any).value)).toEqual({
      en: { received: { subject: "Thanks for applying – {job_title}", body: all.templates.en.received.body } },
      zh: {},
    });
    expect((await h.call("/api/admin/settings/emails", { method: "PUT", user: "hod@example.test", json: payload })).status).toBe(403);

    const t = await h.call("/api/admin/settings/emails/test", { method: "POST", user: ADMIN, json: { kind: "interview_invite", lang: "zh" } });
    expect(t.status).toBe(200);
    expect(sent[0].to).toBe(ADMIN);
    expect(sent[0].subject).toMatch(/^\[TEST\] 面试邀请/);
    expect(sent[0].bcc).toBe("");
  });

  it("keeps header injection out of the email", () => {
    const raw = buildMime({ from: BRAND.contactEmail, fromName: "HR", to: "a@b.c\r\nBcc: evil@x.y", bcc: [], subject: "Hi\r\nBcc: evil@x.y", body: "x" });
    expect(raw.split("\r\n\r\n")[0]).not.toMatch(/\r\nBcc:/);
  });
});

describe("Message flows: email footer, signature, wording and reminder hours", () => {
  beforeEach(async () => {
    await connectGmail();
    switches({ received: true, interview: true, reminder: true });
  });
  const put = (json: unknown) => h.call("/api/admin/messages/settings", { method: "PUT", user: HR, json });

  it("leaves out WhatsApp lines until a contact number is set, then shows it with the signature and logo", async () => {
    await apply({ lang: "zh" });
    await processDueEmails(h.env);
    expect(sent[0].body).not.toContain("{whatsapp_number}");
    expect(sent[0].body).not.toContain("WhatsApp 联系我们");
    expect(sent[0].body).toContain("不想再收到这类邮件");
    expect(sent[0].html).toContain(`${BRAND.logo}`);

    const r = await put({
      contact_whatsapp: "+60 11-2222 3333",
      brand: { logo: false, company: BRAND.name, address: "1 Example Street", website: `${BRAND.website}`, phone: "", extra: "" },
    });
    expect(r.status).toBe(200);
    await apply({ lang: "zh", email: "two@example.test", phone: "019-555 6666" });
    await processDueEmails(h.env);
    const m = sent[1];
    expect(m.body).toContain("WhatsApp 联系我们：+60 11-2222 3333");
    expect(m.body.replace(/\r\n/g, "\n")).toContain(`${BRAND.name}\n1 Example Street\n${BRAND.website}`);
    expect(m.html).not.toContain(BRAND.logo);
    expect(m.html).toContain(`<strong>${BRAND.name}</strong>`);
    expect(m.html).toContain(`<a href="${BRAND.website}"`);
  });

  it("saves one email's wording, goes back to the default, and refuses half an email", async () => {
    const save = (json: unknown) => h.call("/api/admin/messages/email/received", { method: "PUT", user: HR, json });
    expect((await save({ lang: "en", subject: "Thanks {candidate_name}", body: "" })).status).toBe(400);
    expect((await save({ lang: "en", subject: "Thanks, {candidate_name}", body: "We got it, {candidate_name}." })).status).toBe(200);
    await apply({ lang: "en" });
    await processDueEmails(h.env);
    expect(sent[0].subject).toBe("Thanks, Synthetic Candidate");
    // A link written right before other text stays a clean link in the HTML version.
    await save({ lang: "en", subject: "Thanks, {candidate_name}", body: "请点击https://x.test/abc，然后 reply. See \"https://y.test/p\"." });
    await apply({ lang: "en", email: "link@example.test", phone: "019-444 5555" });
    await processDueEmails(h.env);
    expect(sent[1].html).toContain('<a href="https://x.test/abc" style="color:#0f75bc">https://x.test/abc</a>，然后');
    expect(sent[1].html).toContain('<a href="https://y.test/p" style="color:#0f75bc">https://y.test/p</a>&quot;.');
    const reset = await save({ lang: "en", subject: "", body: "" });
    expect(reset.data.email.templates.en.received.subject).toBe("We received your application – {job_title}");
    expect(JSON.parse((h.sql.prepare("SELECT value FROM settings WHERE key='email_templates'").get() as any).value).en).toEqual({});
  });

  it("queues reminders at the hours set on the page", async () => {
    expect((await put({ reminder_hours: [48, 3] })).status).toBe(200);
    await apply();
    await schedule(appId());
    const at = rows().filter((r) => r.kind === "reminder").map((r) => r.send_at);
    expect(at).toEqual([start - 48 * 3600000, start - 3 * 3600000]);
  });
});
