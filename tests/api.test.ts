import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applicationForm, fakeGoogle, harness, validDetails } from "./harness";
import workerDefault from "../worker/index";
import { runBackup } from "../worker/backup";
import { BRAND } from "../shared/brand";

let h: ReturnType<typeof harness>;
let g: ReturnType<typeof fakeGoogle>;
beforeEach(() => {
  h = harness();
  g = fakeGoogle();
  vi.stubGlobal("fetch", g.fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  h.close();
});

const ADMIN = "admin@example.test";
const HR = "hr@example.test";
const INT = "int@example.test";

async function apply(overrides = {}) {
  const r = await h.call("/api/public/applications", { method: "POST", body: applicationForm(overrides) });
  return r;
}
const appId = () => (h.sql.prepare("SELECT id FROM applications ORDER BY submitted_at DESC, rowid DESC LIMIT 1").get() as any).id as string;
const start = Date.UTC(2026, 11, 7, 2, 0); // 10:00 Malaysia

async function schedule(id: string, extra: Record<string, unknown> = {}, user = HR) {
  return h.call(`/api/admin/applications/${id}/interviews`, {
    method: "POST",
    user,
    json: { start_at: start, duration_min: 60, mode: "online", interviewer_ids: ["s-int", "s-int2"], ...extra },
  });
}

describe("F2 application form", () => {
  it("saves the application, normalises the phone and stores the resume privately", async () => {
    const r = await apply();
    expect(r.status).toBe(201);
    const row = h.sql.prepare("SELECT a.*, c.phone, c.email, c.whatsapp_consent FROM applications a JOIN candidates c ON c.id=a.candidate_id").get() as any;
    expect(row.phone).toBe("+60123456789");
    expect(row.email).toBe("candidate@example.test");
    expect(row.status).toBe("new");
    expect(row.whatsapp_consent).toBe(1);
    expect(h.env.RESUMES instanceof Object && (h.env.RESUMES as any).objects.has(row.resume_key)).toBe(true);
  });
  it("does not create a second application when the same submission is sent twice", async () => {
    const key = crypto.randomUUID();
    expect((await apply({ submission_key: key })).status).toBe(201);
    expect((await apply({ submission_key: key })).status).toBe(200);
    expect((h.sql.prepare("SELECT COUNT(*) n FROM applications").get() as any).n).toBe(1);
  });
  it("rejects closed and draft jobs", async () => {
    expect((await apply({ job_slug: "old-role" })).status).toBe(404);
    expect((await h.call("/api/public/jobs/old-role")).data.job.accepting).toBe(false);
  });
  it("rejects a renamed non-PDF file and files over 10MB", async () => {
    const fake = new File(["hello, not a pdf"], "resume.pdf", { type: "application/pdf" });
    const r1 = await apply({ resume: fake });
    expect(r1.status).toBe(400);
    expect(r1.data.error.code).toBe("FILE_FORMAT");
    const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], "big.pdf");
    const r2 = await apply({ resume: big });
    expect(r2.status).toBe(400);
    expect(r2.data.error.code).toBe("FILE_SIZE");
    expect((h.env.RESUMES as any).objects.size).toBe(0);
  });
  it("requires Privacy and WhatsApp consent", async () => {
    const r = await apply({ whatsapp: null, privacy: null });
    expect(r.status).toBe(400);
    expect(r.data.error.fields).toEqual(expect.arrayContaining(["privacy", "whatsapp"]));
  });
  it("reuses the candidate record when the same email applies for another job", async () => {
    h.insert("jobs", { id: "job-2", slug: "designer", title: "Designer", status: "open", created_at: 1, updated_at: 1 });
    await apply();
    await apply({ job_slug: "designer" });
    expect((h.sql.prepare("SELECT COUNT(*) n FROM candidates").get() as any).n).toBe(1);
    const r = await h.call(`/api/admin/applications/${appId()}`, { user: HR });
    expect(r.data.other_applications).toHaveLength(1);
  });
  it("a new public submission cannot change an existing candidate's phone or WhatsApp opt-out", async () => {
    await apply();
    const first = appId();
    const candidateId = (h.sql.prepare("SELECT candidate_id FROM applications").get() as any).candidate_id;
    await h.call(`/api/admin/candidates/${candidateId}`, { method: "PATCH", user: HR, json: { whatsapp_opt_out: true } });
    h.insert("jobs", { id: "job-3", slug: "other", title: "Other", status: "open", created_at: 1, updated_at: 1 });
    await apply({ job_slug: "other", name: "Attacker", phone: "019-999 9999" });
    const cand = h.sql.prepare("SELECT * FROM candidates").get() as any;
    expect(cand.phone).toBe("+60123456789");
    expect(cand.name).toBe("Synthetic Candidate");
    expect(cand.whatsapp_opt_out).toBe(1);
    const original = await h.call(`/api/admin/applications/${first}`, { user: HR });
    expect(original.data.application.phone).toBe("+60123456789");
    expect(original.data.application.name).toBe("Synthetic Candidate");
    const latest = await h.call(`/api/admin/applications/${appId()}`, { user: HR });
    expect(latest.data.application.phone).toBe("+60199999999");
  });
  it("requires Turnstile outside local mode", async () => {
    h.env.APP_ENV = "production";
    const r = await apply();
    expect(r.status).toBe(503);
    expect((h.sql.prepare("SELECT COUNT(*) n FROM applications").get() as any).n).toBe(0);
  });
});

describe("F7 login and permissions", () => {
  it("refuses requests without identity and people not on the team", async () => {
    expect((await h.call("/api/admin/applications")).status).toBe(503);
    expect((await h.call("/api/admin/applications", { user: "stranger@example.test" })).status).toBe(403);
  });
  it("deactivated staff are refused on the next request", async () => {
    await h.call("/api/admin/staff/s-hr", { method: "PATCH", user: ADMIN, json: { active: false } });
    expect((await h.call("/api/admin/applications", { user: HR })).status).toBe(403);
  });
  it("keeps at least one active Admin", async () => {
    expect((await h.call("/api/admin/staff/s-hr", { method: "PATCH", user: ADMIN, json: { role: "hod" } })).status).toBe(200);
    const r = await h.call("/api/admin/staff/s-admin", { method: "PATCH", user: ADMIN, json: { role: "hod" } });
    expect(r.status).toBe(409);
  });
  it("bootstraps the first Admin only while no Admin exists", async () => {
    h.sql.exec("DELETE FROM staff WHERE role='admin'");
    h.env.BOOTSTRAP_ADMIN_EMAIL = "boss@example.test";
    expect((await h.call("/api/admin/me", { user: "boss@example.test" })).data.user.role).toBe("admin");
    h.env.BOOTSTRAP_ADMIN_EMAIL = "other@example.test";
    expect((await h.call("/api/admin/me", { user: "other@example.test" })).status).toBe(403);
  });
  it("interviewers only see applications assigned to them", async () => {
    await apply();
    const id = appId();
    expect((await h.call("/api/admin/applications", { user: INT })).data.applications).toHaveLength(0);
    expect((await h.call(`/api/admin/applications/${id}`, { user: INT })).status).toBe(403);
    expect((await h.call(`/api/admin/applications/${id}/resume`, { user: INT })).status).toBe(403);
    await h.connectGoogle();
    await schedule(id);
    expect((await h.call("/api/admin/applications", { user: INT })).data.applications).toHaveLength(1);
    const detail = await h.call(`/api/admin/applications/${id}`, { user: INT });
    expect(detail.status).toBe(200);
    expect(detail.data.notes).toBeUndefined();
    expect(detail.data.templates).toBeUndefined();
    expect((await h.call(`/api/admin/applications/${id}`, { method: "PATCH", user: INT, json: { status: "hired" } })).status).toBe(403);
    const resume = await h.call(`/api/admin/applications/${id}/resume`, { user: INT });
    expect(resume.status).toBe(200);
    expect(resume.res.headers.get("Content-Type")).toBe("application/pdf");
  });
});

describe("What each role sees on an application", () => {
  it("keeps booking links, message templates and the phone script for Admin / HR only", async () => {
    await apply();
    const id = appId();
    await h.connectGoogle();
    const hod = await h.call(`/api/admin/applications/${id}`, { user: "hod@example.test" });
    expect(hod.status).toBe(200);
    expect(hod.data.notes).toBeDefined();
    expect(hod.data.booking_links).toBeUndefined();
    expect(hod.data.templates).toBeUndefined();
    expect(hod.data.phone_script).toBeUndefined();
    const hr = await h.call(`/api/admin/applications/${id}`, { user: HR });
    expect(hr.data.booking_links).toBeDefined();
    expect(hr.data.templates).toBeDefined();
  });
  it("shows an interviewer the feedback and private notes only for Interviews they are on", async () => {
    await apply();
    const id = appId();
    await h.connectGoogle();
    const mine = (await schedule(id, { interviewer_ids: ["s-int"] })).data.interview;
    const other = (await schedule(id, { start_at: start + 86400000, interviewer_ids: ["s-int2"], notes_for_interviewers: "Round 2 focus: budgeting" })).data.interview;
    await h.call(`/api/admin/interviews/${other.id}/feedback`, { method: "PUT", user: "int2@example.test", json: { recommendation: "recommend", comment: "Strong" } });
    const d = await h.call(`/api/admin/applications/${id}`, { user: INT });
    const round2 = d.data.interviews.find((i: any) => i.id === other.id);
    expect(round2.feedback).toEqual([]);
    expect(round2.notes_for_interviewers).toBe("");
    expect(d.data.interviews.find((i: any) => i.id === mine.id)).toBeDefined();
    // HR still sees everything.
    const hr = await h.call(`/api/admin/applications/${id}`, { user: HR });
    expect(hr.data.interviews.find((i: any) => i.id === other.id).feedback).toHaveLength(1);
  });
});

describe("F3 list and detail", () => {
  it("moves a new application to reviewing when HR first opens it, and logs status changes", async () => {
    await apply();
    const id = appId();
    await h.call(`/api/admin/applications/${id}`, { user: HR });
    await h.call(`/api/admin/applications/${id}`, { method: "PATCH", user: HR, json: { status: "shortlisted" } });
    const detail = await h.call(`/api/admin/applications/${id}`, { user: HR });
    expect(detail.data.application.status).toBe("shortlisted");
    const actions = detail.data.activity.map((a: any) => JSON.parse(a.detail || "{}").to).filter(Boolean);
    expect(actions).toEqual(expect.arrayContaining(["reviewing", "shortlisted"]));
  });
  it("filters and searches by part of the phone number", async () => {
    await apply();
    const r = await h.call("/api/admin/applications?q=3456&status=new", { user: HR });
    expect(r.data.total).toBe(1);
    expect((await h.call("/api/admin/applications?q=999999", { user: HR })).data.total).toBe(0);
  });
  it("changes several applications at once, admins only, and logs each one", async () => {
    await apply();
    const first = appId();
    await apply({ email: "second@example.test", phone: "0129998888" });
    const second = appId();
    expect(second).not.toBe(first);
    const denied = await h.call("/api/admin/applications/bulk-status", { method: "POST", user: INT, json: { ids: [first], status: "shortlisted" } });
    expect(denied.status).toBe(403);
    const r = await h.call("/api/admin/applications/bulk-status", { method: "POST", user: HR, json: { ids: [first, second, first, "nope"], status: "shortlisted" } });
    expect(r.data).toEqual({ ok: true, changed: 2, missing: 1 });
    const again = await h.call("/api/admin/applications/bulk-status", { method: "POST", user: HR, json: { ids: [first], status: "shortlisted" } });
    expect(again.data.changed).toBe(0);
    const detail = await h.call(`/api/admin/applications/${second}`, { user: HR });
    expect(detail.data.application.status).toBe("shortlisted");
    const log = detail.data.activity.find((x: any) => x.action === "application.status" && JSON.parse(x.detail).to === "shortlisted");
    expect(JSON.parse(log.detail).bulk).toBe(true);
  });
  it("reads long lists page by page without dropping or repeating rows", async () => {
    for (let n = 0; n < 5; n++) await apply({ email: `p${n}@example.test`, phone: `01299900${n}0` });
    const { allPaged } = await import("../worker/lib");
    const ids = (await allPaged<{ id: string }>(h.env, "SELECT id FROM applications ORDER BY submitted_at DESC, id", [], 2)).map((r) => r.id);
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
  });
  it("counts each status with the other filters, ignoring the chosen status", async () => {
    await apply();
    await h.call(`/api/admin/applications/${appId()}`, { method: "PATCH", user: HR, json: { status: "shortlisted" } });
    const r = await h.call("/api/admin/applications?status=new", { user: HR });
    expect(r.data.total).toBe(0);
    expect(r.data.status_counts).toEqual({ shortlisted: 1 });
    expect((await h.call("/api/admin/applications?q=999999", { user: HR })).data.status_counts).toEqual({});
  });
});

describe("F5 interviews and Google Calendar", () => {
  beforeEach(async () => {
    await apply();
    await h.connectGoogle();
  });
  it("tells Team how many upcoming interviews each person is on, so deactivating can warn first", async () => {
    await schedule(appId(), { start_at: Date.now() + 3 * 86400000 });
    const staff = (await h.call("/api/admin/staff", { user: HR })).data.staff as any[];
    const by = (id: string) => staff.find((x) => x.id === id);
    expect(by("s-int")).toMatchObject({ upcoming_interviews: 1, upcoming_owned: 0 });
    expect(by("s-hr")).toMatchObject({ upcoming_owned: 1 });
  });
  it("creates one event with a Meet link and only interviewers as attendees", async () => {
    const r = await schedule(appId());
    expect(r.status).toBe(201);
    expect(r.data.interview.sync_status).toBe("synced");
    expect(r.data.interview.meet_link).toMatch(/^https:\/\/meet\.google\.com\//);
    const post = g.requests.find((x) => x.method === "POST" && x.url.includes("/calendar/"))!;
    expect(post.url).toContain("sendUpdates=all");
    expect(post.body.attendees.map((a: any) => a.email).sort()).toEqual(["int2@example.test", "int@example.test"]);
    expect(JSON.stringify(post.body)).not.toContain("candidate@example.test");
    expect(post.body.start.timeZone).toBe(BRAND.timeZone);
    expect(post.body.start.dateTime).toBe("2026-12-07T02:00:00.000Z");
    const status = (h.sql.prepare("SELECT status FROM applications").get() as any).status;
    expect(status).toBe("interview_scheduled");
  });
  it("reschedules the same event instead of creating a second one, keeping the Meet link", async () => {
    const created = (await schedule(appId())).data.interview;
    const r = await h.call(`/api/admin/interviews/${created.id}`, {
      method: "PATCH",
      user: HR,
      json: { start_at: start + 86400000, duration_min: 60, mode: "online", interviewer_ids: ["s-int"], owner_staff_id: "s-hr" },
    });
    expect(r.data.interview.meet_link).toBe(created.meet_link);
    // One interviewers' event (plus the candidate's own invitation, which only has the candidate as guest).
    const interviewerEvents = [...g.events.values()].filter((e) => !e.attendees.some((x: any) => x.email === "candidate@example.test"));
    expect(interviewerEvents).toHaveLength(1);
    expect(g.events.size).toBe(2);
    const patch = g.requests.filter((x) => x.method === "PATCH" && !x.body?.attendees?.some((y: any) => y.email === "candidate@example.test")).pop()!;
    expect(patch.body.conferenceData).toBeUndefined();
    expect(patch.body.attendees).toEqual([{ email: "int@example.test" }]);
  });
  it("warns about overlapping interviews for the same interviewer, and allows forcing", async () => {
    await schedule(appId());
    await apply({ email: "second@example.test" });
    const second = appId();
    const r = await schedule(second, { start_at: start + 30 * 60000 });
    expect(r.status).toBe(409);
    expect(r.data.error.conflicts).toHaveLength(2);
    expect((await schedule(second, { start_at: start + 30 * 60000, force: true })).status).toBe(201);
  });
  it("clears the old address on the calendar event when switching from in person to online", async () => {
    const i = (await schedule(appId(), { mode: "onsite", location: `${BRAND.name}, Level 3` })).data.interview;
    expect(g.events.get(i.calendar_event_id).location).toBe(`${BRAND.name}, Level 3`);
    const r = await h.call(`/api/admin/interviews/${i.id}`, {
      method: "PATCH",
      user: HR,
      json: { start_at: start, duration_min: 60, mode: "online", interviewer_ids: ["s-int"], owner_staff_id: "s-hr" },
    });
    expect(r.data.interview.meet_link).toMatch(/^https:\/\/meet/);
    expect(g.events.get(i.calendar_event_id).location).toBe("");
  });
  it("cancels the calendar event", async () => {
    const i = (await schedule(appId())).data.interview;
    const r = await h.call(`/api/admin/interviews/${i.id}/cancel`, { method: "POST", user: HR });
    expect(r.data.interview.status).toBe("cancelled");
    expect(r.data.interview.sync_status).toBe("synced");
    expect(g.events.get(i.calendar_event_id).status).toBe("cancelled");
  });
  it("shows a failure instead of pretending success, and retry fixes it", async () => {
    g.failNextCalendarCalls(1);
    const i = (await schedule(appId())).data.interview;
    expect(i.sync_status).toBe("failed");
    expect(i.sync_message).toContain("Calendar sync failed");
    const r = await h.call(`/api/admin/interviews/${i.id}/retry`, { method: "POST", user: HR });
    expect(r.data.interview.sync_status).toBe("synced");
  });
  it("reports a missing Google connection clearly", async () => {
    h.sql.exec("DELETE FROM integrations");
    const i = (await schedule(appId())).data.interview;
    expect(i.sync_status).toBe("failed");
    expect(i.sync_error).toBe("GOOGLE_NOT_CONNECTED");
  });
  it("lets assigned interviewers save feedback but not others", async () => {
    const i = (await schedule(appId(), { interviewer_ids: ["s-int"] })).data.interview;
    expect((await h.call(`/api/admin/interviews/${i.id}/feedback`, { method: "PUT", user: INT, json: { recommendation: "recommend", comment: "Good" } })).status).toBe(200);
    expect((await h.call(`/api/admin/interviews/${i.id}/feedback`, { method: "PUT", user: "int2@example.test", json: { recommendation: "undecided" } })).status).toBe(403);
  });
});

describe("F6 WhatsApp", () => {
  it("logs who opened WhatsApp and blocks candidates who opted out", async () => {
    await apply();
    await h.connectGoogle();
    const i = (await schedule(appId())).data.interview;
    expect((await h.call(`/api/admin/interviews/${i.id}/whatsapp`, { method: "POST", user: HR, json: { template: "invite" } })).status).toBe(200);
    const detail = await h.call(`/api/admin/applications/${appId()}`, { user: HR });
    expect(detail.data.whatsapp_log[0]).toMatchObject({ template: "invite", staff_name: "Hana HR" });
    const candidateId = detail.data.application.candidate_id;
    await h.call(`/api/admin/candidates/${candidateId}`, { method: "PATCH", user: HR, json: { whatsapp_opt_out: true } });
    expect((await h.call(`/api/admin/interviews/${i.id}/whatsapp`, { method: "POST", user: HR, json: { template: "invite" } })).status).toBe(409);
  });
});

describe("F8 deleting a candidate", () => {
  it("removes data, resume copies and calendar events, leaving no personal data in the log", async () => {
    await apply();
    await h.connectGoogle();
    const id = appId();
    const i = (await schedule(id)).data.interview;
    await h.call(`/api/admin/applications/${id}/notes`, { method: "POST", user: HR, json: { body: "Strong Excel" } });
    await runBackup(h.env);
    expect((h.env.BACKUPS as any).objects.size).toBe(2);
    const candidateId = (h.sql.prepare("SELECT candidate_id FROM applications").get() as any).candidate_id;
    expect((await h.call(`/api/admin/candidates/${candidateId}`, { method: "DELETE", user: "hod@example.test" })).status).toBe(403);
    const r = await h.call(`/api/admin/candidates/${candidateId}`, { method: "DELETE", user: ADMIN });
    expect(r.status).toBe(200);
    for (const t of ["candidates", "applications", "interviews", "notes", "interview_interviewers"])
      expect((h.sql.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as any).n).toBe(0);
    expect((h.env.RESUMES as any).objects.size).toBe(0);
    expect([...(h.env.BACKUPS as any).objects.keys()].filter((k: string) => k.startsWith("resumes/"))).toHaveLength(0);
    expect(g.events.get(i.calendar_event_id).status).toBe("cancelled");
    const log = JSON.stringify(h.sql.prepare("SELECT * FROM activity_log").all());
    expect(log).not.toMatch(/Synthetic Candidate|candidate@example|60123456789/);
    expect(log).toContain("candidate.deleted");
  });
  it("also removes events whose earlier cancellation failed to reach Google", async () => {
    await apply();
    await h.connectGoogle();
    const i = (await schedule(appId())).data.interview;
    g.failNextCalendarCalls(1);
    const c = await h.call(`/api/admin/interviews/${i.id}/cancel`, { method: "POST", user: HR });
    expect(c.data.interview.sync_status).toBe("failed");
    expect(g.events.get(i.calendar_event_id).status).not.toBe("cancelled");
    const candidateId = (h.sql.prepare("SELECT candidate_id FROM applications").get() as any).candidate_id;
    expect((await h.call(`/api/admin/candidates/${candidateId}`, { method: "DELETE", user: ADMIN })).status).toBe(200);
    expect(g.events.get(i.calendar_event_id).status).toBe("cancelled");
  });
  it("stops when calendar cancellation fails unless forced", async () => {
    await apply();
    await h.connectGoogle();
    await schedule(appId());
    const candidateId = (h.sql.prepare("SELECT candidate_id FROM applications").get() as any).candidate_id;
    g.failNextCalendarCalls(1);
    expect((await h.call(`/api/admin/candidates/${candidateId}`, { method: "DELETE", user: ADMIN })).status).toBe(502);
    expect((h.sql.prepare("SELECT COUNT(*) n FROM candidates").get() as any).n).toBe(1);
    g.failNextCalendarCalls(1);
    expect((await h.call(`/api/admin/candidates/${candidateId}?force=1`, { method: "DELETE", user: ADMIN })).status).toBe(200);
  });
});

describe("Backups", () => {
  it("writes a daily database dump without OAuth tokens, copies resumes once and prunes old dumps", async () => {
    await apply();
    await h.connectGoogle();
    const backups = (h.env.BACKUPS as any).objects as Map<string, any>;
    backups.set("db/2020-01-01.json", { value: new Uint8Array(), httpMetadata: {} });
    const r1 = await runBackup(h.env, Date.UTC(2026, 11, 7, 18));
    expect(r1.date).toBe("2026-12-08");
    expect(r1.resumesCopied).toBe(1);
    expect(r1.prunedDbBackups).toBe(1);
    const dump = new TextDecoder().decode(backups.get("db/2026-12-08.json").value);
    expect(dump).toContain("Operations Executive");
    expect(dump).not.toContain("encrypted_value");
    const r2 = await runBackup(h.env, Date.UTC(2026, 11, 8, 18));
    expect(r2.resumesCopied).toBe(0);
  });
  it("also keeps WhatsApp replies and uploaded recordings, and counts files that are missing", async () => {
    await apply();
    const id = appId();
    h.insert("whatsapp_inbox", { id: "w1", application_id: id, phone: "+60123456789", direction: "in", type: "text", text: "See you then", wamid: "", handled: 0, handled_by: "", created_at: Date.now() });
    await h.connectGoogle();
    const iv = (await schedule(id)).data.interview;
    await h.env.RESUMES.put("recordings/r1.m4a", new Uint8Array([1, 2, 3]));
    h.sql.prepare("UPDATE interview_recordings SET upload_key='recordings/r1.m4a' WHERE interview_id=?").run(iv.id);
    const resumeKey = (h.sql.prepare("SELECT resume_key FROM applications WHERE id=?").get(id) as any).resume_key;
    await h.env.RESUMES.delete(resumeKey);
    const r = await runBackup(h.env, Date.UTC(2026, 11, 7, 18));
    const backups = (h.env.BACKUPS as any).objects as Map<string, any>;
    expect(new TextDecoder().decode(backups.get(r.dbKey).value)).toContain("See you then");
    expect(r.recordingsCopied).toBe(1);
    expect(backups.has("recordings/r1.m4a")).toBe(true);
    expect(r.missingFiles).toBe(1);
  });
  it("ignores an unknown cron trigger instead of running the daily jobs", async () => {
    const waits: Promise<unknown>[] = [];
    await workerDefault.scheduled!({ cron: "5 5 * * *" } as any, h.env, { waitUntil: (p: Promise<unknown>) => waits.push(p) } as any);
    await Promise.all(waits);
    expect(h.sql.prepare("SELECT value FROM settings WHERE key='last_backup'").get()).toBeUndefined();
  });
  it("retries file deletions that failed when a candidate was deleted", async () => {
    await apply();
    const resumeKey = (h.sql.prepare("SELECT resume_key FROM applications").get() as any).resume_key;
    const cid = (h.sql.prepare("SELECT candidate_id FROM applications").get() as any).candidate_id;
    const bucket = h.env.RESUMES as any;
    const realDelete = bucket.delete.bind(bucket);
    bucket.delete = async () => {
      throw new Error("R2 unavailable");
    };
    expect((await h.call(`/api/admin/candidates/${cid}`, { method: "DELETE", user: ADMIN })).status).toBe(200);
    expect(bucket.objects.has(resumeKey)).toBe(true);
    bucket.delete = realDelete;
    const waits: Promise<unknown>[] = [];
    await workerDefault.scheduled!({ cron: "0 18 * * *" } as any, h.env, { waitUntil: (p: Promise<unknown>) => waits.push(p) } as any);
    await Promise.all(waits);
    expect(bucket.objects.has(resumeKey)).toBe(false);
    expect((h.sql.prepare("SELECT value FROM settings WHERE key='pending_file_deletes'").get() as any).value).toBe("[]");
  });
  it("runs from the scheduled handler", async () => {
    const waits: Promise<unknown>[] = [];
    await workerDefault.scheduled!({ cron: "0 18 * * *" } as any, h.env, { waitUntil: (p: Promise<unknown>) => waits.push(p) } as any);
    await Promise.all(waits);
    expect((h.sql.prepare("SELECT value FROM settings WHERE key='last_backup'").get() as any).value).toContain('"ok":true');
  });
});

describe("Jobs", () => {
  const content = {
    summary: { zh: "负责日常营运", en: "Run daily operations" },
    responsibilities: { zh: ["- 做报表", "• 管理排班"], en: [] },
    requirements: { zh: ["1. 一年经验"], en: ["1 year of experience"] },
  };
  it("creates jobs with a unique slug, refuses reserved codes and incomplete jobs from opening", async () => {
    const a = await h.call("/api/admin/jobs", { method: "POST", user: HR, json: { title: "营运执行", title_en: "Operations Executive", status: "open", content } });
    expect(a.status).toBe(201);
    expect(a.data.job.slug).toBe("operations-executive");
    expect(a.data.job.content.responsibilities.zh).toEqual(["做报表", "管理排班"]);
    const b = await h.call("/api/admin/jobs", { method: "POST", user: HR, json: { title: "营运执行", title_en: "Operations Executive" } });
    expect(b.data.job.slug).toBe("operations-executive-2");
    expect((await h.call("/api/admin/jobs", { method: "POST", user: HR, json: { title: "Bad", slug: "jobs" } })).status).toBe(400);
    const c = await h.call("/api/admin/jobs", { method: "POST", user: HR, json: { title: "空岗位", status: "open" } });
    expect(c.status).toBe(400);
    expect(c.data.error.missing.length).toBeGreaterThan(0);
    expect((await h.call("/api/admin/jobs", { method: "POST", user: INT, json: { title: "X role" } })).status).toBe(403);
  });
  it("public list shows open jobs (pinned first) plus the talent pool, with English falling back to Chinese", async () => {
    const a = (await h.call("/api/admin/jobs", { method: "POST", user: HR, json: { title: "营运执行", status: "open", content } })).data.job;
    await h.call("/api/admin/jobs", { method: "POST", user: HR, json: { title: "市场实习", title_en: "Marketing Intern", status: "open", pinned: true, content } });
    await h.call("/api/admin/jobs", { method: "POST", user: HR, json: { title: "草稿岗位" } });
    const zh = (await h.call("/api/public/jobs?lang=zh")).data;
    expect(zh.jobs[0].title).toBe("市场实习");
    expect(zh.jobs.map((j: any) => j.title)).not.toContain("草稿岗位");
    expect(zh.talent_pool.slug).toBe("talent-pool");
    const en = (await h.call(`/api/public/jobs/${a.slug}?lang=en`)).data.job;
    expect(en.title).toBe("营运执行"); // no English title -> Chinese
    expect(en.summary).toBe("Run daily operations");
    expect(en.responsibilities).toEqual(["做报表", "管理排班"]); // English missing -> Chinese
    expect(en.requirements).toEqual(["1 year of experience"]);
    expect(en.salary).toBeNull();
    expect((await h.call("/api/public/jobs/draft-nope")).status).toBe(404);
  });
  it("hides salary unless shown, uses default benefits, and closes jobs after the closing date", async () => {
    await h.call("/api/admin/settings/careers", { method: "PUT", user: ADMIN, json: { departments: ["Marketing"], default_benefits: { zh: ["包午餐"], en: ["Free lunch"] } } });
    // Opening with a closing date in the past is refused; a job that expires after opening stops accepting.
    const refused = await h.call("/api/admin/jobs", { method: "POST", user: HR, json: { title: "设计师", status: "open", closing_date: "2020-01-01", content } });
    expect(refused.data.error.code).toBe("PAST_CLOSING");
    const badSalary = await h.call("/api/admin/jobs", { method: "POST", user: HR, json: { title: "设计师", salary_min: 5000, salary_max: 3000, content } });
    expect(badSalary.status).toBe(400);
    const j = (await h.call("/api/admin/jobs", { method: "POST", user: HR, json: { title: "设计师", status: "open", salary_min: 3000, salary_max: 4000, content } })).data.job;
    h.sql.prepare("UPDATE jobs SET closing_date='2020-01-01' WHERE id=?").run(j.id);
    const pub = (await h.call(`/api/public/jobs/${j.slug}?lang=en`)).data.job;
    expect(pub.salary).toBeNull();
    expect(pub.benefits).toEqual(["Free lunch"]);
    expect(pub.accepting).toBe(false); // past closing date, even before the cron runs
    const { closeExpiredJobs } = await import("../worker/careers");
    expect(await closeExpiredJobs(h.env)).toBeGreaterThanOrEqual(1);
    await h.call(`/api/admin/jobs/${j.id}`, { method: "PATCH", user: HR, json: { show_salary: true, closing_date: "", status: "open" } });
    expect((await h.call(`/api/public/jobs/${j.slug}`)).data.job.salary).toEqual({ min: 3000, max: 4000 });
  });
  it("deletes a job only when it has no applications, and never the talent pool", async () => {
    const j = (await h.call("/api/admin/jobs", { method: "POST", user: HR, json: { title: "临时岗位", content } })).data.job;
    expect((await h.call(`/api/admin/jobs/${j.id}`, { method: "DELETE", user: INT })).status).toBe(403);
    expect((await h.call(`/api/admin/jobs/${j.id}`, { method: "DELETE", user: HR })).status).toBe(200);
    expect((await h.call(`/api/admin/jobs/${j.id}`, { user: HR })).status).toBe(404);
    expect((await h.call("/api/admin/jobs/talent-pool", { method: "DELETE", user: ADMIN })).status).toBe(400);
  });
  it("duplicates a job as a draft", async () => {
    const j = (await h.call("/api/admin/jobs", { method: "POST", user: HR, json: { title: "设计师", status: "open", content } })).data.job;
    const d = (await h.call(`/api/admin/jobs/${j.id}/duplicate`, { method: "POST", user: HR })).data.job;
    expect(d.status).toBe("draft");
    expect(d.slug).not.toBe(j.slug);
    expect(d.content.requirements.zh).toEqual(["一年经验"]);
  });
  it("public job page hides drafts", async () => {
    h.insert("jobs", { id: "job-d", slug: "draft-role", title: "Draft", status: "draft", created_at: 1, updated_at: 1 });
    expect((await h.call("/api/public/jobs/draft-role")).status).toBe(404);
  });
});

describe("v1.2 applications", () => {
  it("accepts a Google Drive link instead of a file, but not both or neither, and not other links", async () => {
    const link = "https://drive.google.com/file/d/abc123/view";
    expect((await apply({ resume: null, resume_link: link, lang: "zh" })).status).toBe(201);
    const row = h.sql.prepare("SELECT resume_key, resume_link, lang FROM applications").get() as any;
    expect(row).toMatchObject({ resume_key: "", resume_link: link, lang: "zh" });
    expect((await h.call(`/api/admin/applications/${appId()}/resume`, { user: HR })).data.error.code).toBe("RESUME_IS_LINK");
    expect((await apply({ resume_link: link })).status).toBe(400); // both
    expect((await apply({ resume: null })).status).toBe(400); // neither
    expect((await apply({ resume: null, resume_link: "https://dropbox.com/x" })).status).toBe(400);
  });
  it("talent pool stores interests, and HR can move the application to a job", async () => {
    const f = applicationForm({
      job_slug: "talent-pool",
      interest_note: "Video editing",
      details: JSON.stringify(validDetails({ track: "either", pt_days: "3-4", pt_slots: ["weekend"] })),
    });
    f.append("interests", "Marketing");
    f.append("interests", "Sales");
    expect((await h.call("/api/public/applications", { method: "POST", body: f })).status).toBe(201);
    const id = appId();
    const row = h.sql.prepare("SELECT job_id, interests FROM applications WHERE id=?").get(id) as any;
    expect(row.job_id).toBe("talent-pool");
    expect(JSON.parse(row.interests)).toEqual({ departments: ["Marketing", "Sales"], note: "Video editing" });
    expect((await h.call(`/api/admin/applications/${id}/move`, { method: "POST", user: INT, json: { job_id: "job-1" } })).status).toBe(403);
    expect((await h.call(`/api/admin/applications/${id}/move`, { method: "POST", user: HR, json: { job_id: "talent-pool" } })).status).toBe(400);
    expect((await h.call(`/api/admin/applications/${id}/move`, { method: "POST", user: HR, json: { job_id: "job-1" } })).status).toBe(200);
    const moved = h.sql.prepare("SELECT job_id, moved_from_job_id FROM applications WHERE id=?").get(id) as any;
    expect(moved).toEqual({ job_id: "job-1", moved_from_job_id: "talent-pool" });
  });
  it("keeps English and Chinese WhatsApp templates separately", async () => {
    const s = (await h.call("/api/admin/settings", { user: ADMIN })).data;
    expect(s.templates.zh.invite).toContain("你好");
    const zh = { ...s.templates.zh, invite: "你好 {candidate_name}" };
    await h.call("/api/admin/settings/templates", { method: "PUT", user: ADMIN, json: { en: s.templates.en, zh } });
    const after = (await h.call("/api/admin/settings", { user: ADMIN })).data.templates;
    expect(after.zh.invite).toBe("你好 {candidate_name}");
    expect(after.en.invite).toContain("Hi {candidate_name}");
  });
});

describe("Today dashboard", () => {
  it("lists today's interviews (Malaysia day), pending WhatsApp, reschedules and new applications", async () => {
    const { malaysiaDayStart } = await import("../worker/index");
    // 23:30 on 6 Dec in Malaysia is still 6 Dec, even though it is 15:30 UTC.
    expect(new Date(malaysiaDayStart(Date.UTC(2026, 11, 6, 15, 30))).toISOString()).toBe("2026-12-05T16:00:00.000Z");
    await apply();
    await apply({ email: "b@example.test" });
    await h.connectGoogle();
    const ids = (h.sql.prepare("SELECT id FROM applications ORDER BY submitted_at").all() as any[]).map((x) => x.id);
    const dayStart = malaysiaDayStart(Date.now());
    const later = Math.max(Date.now() + 3600000, dayStart + 20 * 3600000);
    const inToday = later < dayStart + 86400000 ? later : dayStart + 23 * 3600000;
    const a = (await schedule(ids[0], { start_at: inToday, interviewer_ids: ["s-int"] })).data.interview;
    const b = (await schedule(ids[1], { start_at: dayStart + 3 * 86400000, interviewer_ids: ["s-int2"] })).data.interview;
    await h.call(`/api/admin/interviews/${b.id}/status`, { method: "POST", user: HR, json: { status: "reschedule_requested" } });
    const r = (await h.call("/api/admin/today", { user: HR })).data;
    expect(r.today.map((x: any) => x.id)).toEqual([a.id]);
    expect(r.today[0].interviewer_names).toBe("Ivan Interviewer");
    expect(r.week_upcoming).toBe(1);
    expect(r.reschedule.map((x: any) => x.id)).toEqual([b.id]);
    expect(r.new_count).toBe(0);
    const iv = (await h.call("/api/admin/today", { user: "int2@example.test" })).data;
    expect(iv.today).toHaveLength(0);
    expect(iv.week_upcoming).toBe(1);
    expect(iv.new_applications).toBeUndefined();
  });
  it("leaves candidates who stopped WhatsApp out of the pending list, and counts 7 full days ahead", async () => {
    const { malaysiaDayStart } = await import("../worker/index");
    await apply();
    await h.connectGoogle();
    const id = appId();
    const dayStart = malaysiaDayStart(Date.now());
    const a = (await schedule(id, { start_at: dayStart + 7 * 86400000 + 3600000, interviewer_ids: ["s-int"] })).data.interview;
    let r = (await h.call("/api/admin/today", { user: HR })).data;
    expect(r.week_upcoming).toBe(1);
    expect(r.whatsapp_pending.map((x: any) => x.id)).toEqual([a.id]);
    const candidateId = (h.sql.prepare("SELECT candidate_id FROM applications").get() as any).candidate_id;
    await h.call(`/api/admin/candidates/${candidateId}`, { method: "PATCH", user: HR, json: { whatsapp_opt_out: true } });
    r = (await h.call("/api/admin/today", { user: HR })).data;
    expect(r.whatsapp_pending).toHaveLength(0);
  });
});

describe("Access requests", () => {
  const NEW = "newbie@gmail.test";
  it("lets a signed-in stranger request access, and an Admin approve them with a role", async () => {
    expect((await h.call("/api/admin/me", { user: NEW })).data.error.code).toBe("NOT_ON_TEAM");
    expect((await h.call("/api/admin/access-request", { user: NEW })).data.status).toBe("none");
    expect((await h.call("/api/admin/access-request", { method: "POST", user: NEW, json: { name: "New Person", note: "HR intern" } })).status).toBe(201);
    expect((await h.call("/api/admin/access-request", { user: NEW })).data.status).toBe("pending");
    // Still no access while pending.
    expect((await h.call("/api/admin/applications", { user: NEW })).status).toBe(403);
    // Only Admin can see and decide.
    expect((await h.call("/api/admin/access-requests", { user: "hod@example.test" })).status).toBe(403);
    const list = await h.call("/api/admin/access-requests", { user: ADMIN });
    expect(list.data.pending.map((x: any) => x.email)).toEqual([NEW]);
    expect((await h.call("/api/admin/today", { user: ADMIN })).data.pending_access).toBe(1);
    expect((await h.call("/api/admin/access-requests/approve", { method: "POST", user: "hod@example.test", json: { email: NEW, role: "hod" } })).status).toBe(403);
    expect((await h.call("/api/admin/access-requests/approve", { method: "POST", user: ADMIN, json: { email: NEW, role: "interviewer" } })).status).toBe(200);
    const me = await h.call("/api/admin/me", { user: NEW });
    expect(me.data.user).toMatchObject({ role: "interviewer", name: "New Person" });
    expect((await h.call("/api/admin/access-requests", { user: ADMIN })).data.pending).toHaveLength(0);
  });
  it("rejected people cannot re-apply until an Admin clears them, and deactivated staff get their own message", async () => {
    await h.call("/api/admin/access-request", { method: "POST", user: NEW, json: { name: "Spam" } });
    await h.call("/api/admin/access-requests/reject", { method: "POST", user: ADMIN, json: { email: NEW } });
    expect((await h.call("/api/admin/access-request", { user: NEW })).data.status).toBe("rejected");
    expect((await h.call("/api/admin/access-request", { method: "POST", user: NEW, json: { name: "Again" } })).status).toBe(409);
    await h.call("/api/admin/access-requests/forget", { method: "POST", user: ADMIN, json: { email: NEW } });
    expect((await h.call("/api/admin/access-request", { method: "POST", user: NEW, json: { name: "Again" } })).status).toBe(201);
    await h.call("/api/admin/staff/s-hr", { method: "PATCH", user: ADMIN, json: { active: false } });
    expect((await h.call("/api/admin/me", { user: HR })).data.error.code).toBe("DEACTIVATED");
    expect((await h.call("/api/admin/access-request", { method: "POST", user: HR, json: { name: "Hana" } })).status).toBe(409);
  });
  it("caps the number of pending requests", async () => {
    for (let i = 0; i < 100; i++) h.insert("access_requests", { email: `p${i}@x.test`, name: "P", status: "pending", requested_at: i });
    expect((await h.call("/api/admin/access-request", { method: "POST", user: NEW, json: { name: "Late" } })).status).toBe(429);
  });
  it("non-staff can't reach other admin routes via path variants, and manual adds clear the pending request", async () => {
    for (const path of ["/api/admin/applications/", "/api/admin/access-requests", "/api/admin/Access-Request/../staff", "/api/admin/access-request/"])
      expect([403, 404]).toContain((await h.call(path, { user: NEW })).status);
    await h.call("/api/admin/access-request", { method: "POST", user: NEW, json: { name: "N" } });
    await h.call("/api/admin/staff", { method: "POST", user: ADMIN, json: { email: NEW, name: "N", role: "hod" } });
    expect((await h.call("/api/admin/access-requests", { user: ADMIN })).data.pending).toHaveLength(0);
    for (let i = 0; i < 5; i++) h.insert("access_requests", { email: `q${i}@x.test`, name: "Q", status: "pending", requested_at: i });
    expect((await h.call("/api/admin/access-requests/reject-all", { method: "POST", user: ADMIN })).data.rejected).toBe(5);
  });
  it("staff can rename themselves; only Admin can rename others", async () => {
    expect((await h.call("/api/admin/me", { method: "PATCH", user: INT, json: { name: "Ivan Tan" } })).data.user.name).toBe("Ivan Tan");
    expect((await h.call("/api/admin/staff/s-hr", { method: "PATCH", user: "hod@example.test", json: { name: "X" } })).status).toBe(403);
    expect((await h.call("/api/admin/staff/s-hr", { method: "PATCH", user: ADMIN, json: { name: "Hana Lee" } })).status).toBe(200);
    expect((await h.call("/api/admin/me", { user: HR })).data.user.name).toBe("Hana Lee");
    expect((await h.call("/api/admin/me", { method: "PATCH", user: HR, json: { name: "" } })).status).toBe(400);
  });
});
