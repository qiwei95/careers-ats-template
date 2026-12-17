import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applicationForm, fakeGoogle, harness } from "./harness";
import { DEFAULT_BOOKING, computeSlots } from "../worker/booking";
import { processDueEmails } from "../worker/emails";
import { encrypt } from "../worker/lib";
import { BRAND } from "../shared/brand";

const HR = "hr@example.test";
const HOUR = 3600000;
// Malaysia midnight (UTC+8) of a given date.
const klMidnight = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) - 8 * HOUR;

describe("F4 free times", () => {
  it("offers working hours on working days only, skips closed dates and busy times, and ends by closing time", () => {
    // Fri 2027-01-08 to Mon 2027-01-11 (Malaysia).
    const from = klMidnight(2027, 1, 8);
    const to = klMidnight(2027, 1, 12);
    const s = { ...DEFAULT_BOOKING, closed_dates: ["2027-01-09"] };
    const busy = [{ start: klMidnight(2027, 1, 8) + 14 * HOUR, end: klMidnight(2027, 1, 8) + 15 * HOUR }];
    const slots = computeSlots(s, from, to, 60, busy);
    const kl = (t: number) => new Date(t + 8 * HOUR).toISOString().slice(0, 16);
    const days = [...new Set(slots.map((t) => kl(t).slice(0, 10)))];
    expect(days).toEqual(["2027-01-08", "2027-01-11"]); // Sat closed date, Sun not a working day
    const fri = slots.filter((t) => kl(t).startsWith("2027-01-08")).map((t) => kl(t).slice(11));
    expect(fri[0]).toBe("10:00");
    expect(fri.at(-1)).toBe("20:00"); // a 60-minute Interview must end by 21:00
    expect(fri).not.toContain("13:30");
    expect(fri).not.toContain("14:00");
    expect(fri).not.toContain("14:30");
    expect(fri).toContain("15:00");
  });
});

let h: ReturnType<typeof harness>;
let g: ReturnType<typeof fakeGoogle>;
let gmail: string[];
beforeEach(async () => {
  h = harness();
  g = fakeGoogle();
  gmail = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    if (String(input) === "https://gmail.googleapis.com/gmail/v1/users/me/messages/send") {
      const raw = JSON.parse(String(init.body)).raw as string;
      gmail.push(new TextDecoder().decode(Uint8Array.from(atob(raw.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))));
      return Response.json({ id: "gm-1" });
    }
    return g.fetchMock(input, init);
  });
  await h.connectGoogle();
  await h.call("/api/public/applications", { method: "POST", body: applicationForm({ name: "Jane Tan Mei Ling", lang: "en" }) });
});
afterEach(() => {
  vi.unstubAllGlobals();
  h.close();
});

const appId = () => (h.sql.prepare("SELECT id FROM applications ORDER BY submitted_at DESC LIMIT 1").get() as any).id as string;
const createLink = (extra: Record<string, unknown> = {}, user = HR) =>
  h.call(`/api/admin/applications/${appId()}/booking-links`, {
    method: "POST",
    user,
    json: { interviewer_ids: ["s-int", "s-int2"], owner_staff_id: "s-hr", mode: "online", duration_min: 60, notes_for_interviewers: "Ask about Canva", ...extra },
  });
const tokenOf = (url: string) => url.split("/book/")[1];
const view = (token: string) => h.call(`/api/public/booking/${token}`);
const book = (token: string, start_at: number) => h.call(`/api/public/booking/${token}/book`, { method: "POST", json: { start_at } });

describe("F4 booking links", () => {
  it("is for Admin / HR, needs readable calendars, and gives a link in the candidate's language", async () => {
    expect((await createLink({}, "hod@example.test")).status).toBe(403);

    g.unreadable.add("int2@example.test");
    const blocked = await createLink();
    expect(blocked.status).toBe(409);
    expect(blocked.data.error.code).toBe("CALENDAR_NOT_SHARED");
    expect(blocked.data.error.message).toContain("Ida Interviewer");
    g.unreadable.clear();

    g.denyFreeBusy(true);
    const scope = await createLink();
    expect(scope.data.error.message).toContain("reconnected");
    g.denyFreeBusy(false);

    const r = await createLink();
    expect(r.status).toBe(201);
    expect(r.data.url).toMatch(/^http:\/\/127\.0\.0\.1:8787\/en\/book\/[A-Za-z0-9_-]{30,}$/);
    expect(r.data.slots).toBeGreaterThan(20);

    // A new link replaces the old one.
    const second = await createLink();
    expect((await view(tokenOf(r.data.url))).data.state).toBe("closed");
    expect((await view(tokenOf(second.data.url))).data.state).toBe("open");
  });

  it("shows the candidate only free times and no interviewer details", async () => {
    const token = tokenOf((await createLink()).data.url);
    const first = (await view(token)).data;
    // No preferred name given: the full name (surname-first names make a "first word" wrong).
    expect(first.name).toBe("Jane Tan Mei Ling");
    expect(first.slots.length).toBeGreaterThan(0);
    const text = JSON.stringify(first);
    expect(text).not.toMatch(/Ivan|Ida|int@|int2@|Canva|candidate@/);

    // An interviewer gets busy at the first offered time: it disappears.
    g.busy.set("int@example.test", [{ start: first.slots[0], end: first.slots[0] + HOUR }]);
    const after = (await view(token)).data;
    expect(after.slots).not.toContain(first.slots[0]);
    expect((await h.call("/api/public/booking/not-a-real-token-at-all-123456")).status).toBe(404);
  });

  it("books like HR would: Interview, calendar, a separate candidate invitation; then one change", async () => {
    const token = tokenOf((await createLink()).data.url);
    const slots = (await view(token)).data.slots as number[];
    expect((await book(token, slots[0] + 7 * 60000)).data.error.code).toBe("SLOT_TAKEN"); // not an offered time

    const r = await book(token, slots[0]);
    expect(r.status).toBe(200);
    expect(r.data.state).toBe("booked");
    expect(r.data.booked.meet_link).toMatch(/meet\.google\.com/);
    expect(r.data.can_change).toBe(true);
    const iv = h.sql.prepare("SELECT * FROM interviews").get() as any;
    expect(iv).toMatchObject({ start_at: slots[0], created_by: "candidate", notes_for_interviewers: "Ask about Canva" });
    expect((h.sql.prepare("SELECT status FROM applications").get() as any).status).toBe("interview_scheduled");

    const events = [...g.events.values()];
    const forCandidate = events.find((e) => e.attendees.some((a: any) => a.email === "candidate@example.test"))!;
    const forTeam = events.find((e) => e !== forCandidate)!;
    expect(forCandidate.attendees).toHaveLength(1);
    expect(forCandidate.guestsCanSeeOtherGuests).toBe(false);
    expect(JSON.stringify(forCandidate)).not.toMatch(/Canva|int@|admin\/applications/);
    expect(forCandidate.location).toMatch(/meet\.google\.com/);
    expect(forTeam.attendees.map((a: any) => a.email).sort()).toEqual(["int2@example.test", "int@example.test"]);

    // Its own Interview does not block the candidate from moving it.
    const changed = await book(token, slots[3]);
    expect(changed.status).toBe(200);
    expect((h.sql.prepare("SELECT start_at FROM interviews").get() as any).start_at).toBe(slots[3]);
    expect(changed.data.can_change).toBe(false);
    expect((await book(token, slots[5])).data.error.code).toBe("CANNOT_CHANGE");
    expect((h.sql.prepare("SELECT COUNT(*) n FROM interviews").get() as any).n).toBe(1);
  });

  it("never shows staff names to the candidate when a calendar stops being readable", async () => {
    const token = tokenOf((await createLink()).data.url);
    g.unreadable.add("int2@example.test");
    const r = await view(token);
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ state: "open", slots: [], unavailable: true });
    expect(JSON.stringify(r.data)).not.toMatch(/Ida|Ivan|int2@/);
    expect((await book(token, Date.now() + 3 * 86400000)).data.error.code).toBe("SLOT_TAKEN");
  });

  it("when changing, the candidate's own Interview is not busy, and the same time is not offered", async () => {
    const token = tokenOf((await createLink()).data.url);
    const slots = (await view(token)).data.slots as number[];
    await book(token, slots[0]);
    // Google now shows the booked Interview as busy for both interviewers.
    for (const e of ["int@example.test", "int2@example.test"]) g.busy.set(e, [{ start: slots[0], end: slots[0] + HOUR }]);
    const now2 = (await view(token)).data.slots as number[];
    expect(now2).not.toContain(slots[0]);
    expect(now2).toContain(slots[1]); // 30 minutes later overlaps only the candidate's own Interview
    expect((await book(token, slots[0])).data.error.code).toBe("SLOT_TAKEN");
  });

  it("lets only one of two candidates take the same interviewer slot when both book at the same moment", async () => {
    const first = tokenOf((await createLink()).data.url);
    await h.call("/api/public/applications", { method: "POST", body: applicationForm({ name: "Second Person", email: "second@example.test", phone: "0129997777", lang: "en" }) });
    const secondApp = (h.sql.prepare("SELECT id FROM applications ORDER BY rowid DESC LIMIT 1").get() as any).id as string;
    const link2 = await h.call(`/api/admin/applications/${secondApp}/booking-links`, {
      method: "POST",
      user: HR,
      json: { interviewer_ids: ["s-int"], owner_staff_id: "s-hr", mode: "online", duration_min: 60, notes_for_interviewers: "" },
    });
    const second = tokenOf(link2.data.url);
    const slot = ((await view(first)).data.slots as number[])[0];
    expect((await view(second)).data.slots).toContain(slot);
    // Hold each "save the interview" step until both bookings have passed the first time check, as on a busy server.
    const db = h.env.DB as any;
    const realBatch = db.batch.bind(db);
    const waiting: (() => void)[] = [];
    // D1 runs one write transaction at a time; queue them the same way here.
    let queue: Promise<unknown> = Promise.resolve();
    db.batch = async (st: any[]) => {
      if (st.some((x) => String(x.query).includes("INSERT INTO interviews("))) {
        await new Promise<void>((go) => {
          waiting.push(go);
          if (waiting.length === 2) waiting.forEach((f) => f());
          else setTimeout(go, 300);
        });
      }
      const run = queue.then(() => realBatch(st));
      queue = run.catch(() => undefined);
      return run;
    };
    const results = await Promise.all([book(first, slot), book(second, slot)]);
    db.batch = realBatch;
    expect(waiting).toHaveLength(2);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)!.data.error.code).toBe("SLOT_TAKEN");
    expect((h.sql.prepare("SELECT COUNT(*) n FROM interviews WHERE status!='cancelled'").get() as any).n).toBe(1);
    // The losing link is open again for another time, and nothing half-saved is left behind.
    expect((h.sql.prepare("SELECT COUNT(*) n FROM booking_links WHERE status='open'").get() as any).n).toBe(1);
    expect((h.sql.prepare("SELECT COUNT(*) n FROM interview_interviewers p LEFT JOIN interviews i ON i.id=p.interview_id WHERE i.id IS NULL").get() as any).n).toBe(0);
  });

  it("does not offer times that clash with the interviewers' other Interviews", async () => {
    const token = tokenOf((await createLink()).data.url);
    const slots = (await view(token)).data.slots as number[];
    const made = await h.call(`/api/admin/applications/${appId()}/interviews`, {
      method: "POST",
      user: HR,
      json: { start_at: slots[0], duration_min: 60, mode: "online", interviewer_ids: ["s-int2"] },
    });
    expect(made.data.error).toBeUndefined();
    const after = (await view(token)).data.slots as number[];
    expect(after).not.toContain(slots[0]);
    // 30 minutes later still overlaps (when that time exists on the same day).
    if (slots.includes(slots[0] + 30 * 60000)) expect(after).not.toContain(slots[0] + 30 * 60000);
    // An hour later is free again.
    if (slots.includes(slots[0] + 60 * 60000)) expect(after).toContain(slots[0] + 60 * 60000);
  });

  it("takes a note when no time works, expires, and HR can stop a link", async () => {
    const token = tokenOf((await createLink()).data.url);
    expect((await h.call(`/api/public/booking/${token}/note`, { method: "POST", json: { note: "Weekdays after 6pm please" } })).status).toBe(200);
    const page = await h.call(`/api/admin/applications/${appId()}`, { user: HR });
    expect(page.data.booking_links[0]).toMatchObject({ status: "open", candidate_note: "Weekdays after 6pm please" });
    expect(page.data.booking_links[0].url).toContain(token);

    h.sql.prepare("UPDATE booking_links SET expires_at=1").run();
    expect((await view(token)).data.state).toBe("expired");
    expect((await book(token, Date.now() + 3 * 86400000)).status).toBe(410);
    expect((await h.call(`/api/public/booking/${token}/note`, { method: "POST", json: { note: "Any time next week" } })).status).toBe(410);
    expect((await view(token)).data.location).toBe("");

    h.sql.prepare("UPDATE booking_links SET expires_at=?").run(Date.now() + 86400000);
    await h.call(`/api/admin/booking-links/${page.data.booking_links[0].id}/cancel`, { method: "POST", user: HR });
    expect((await view(token)).data.state).toBe("closed");
  });

  it("puts a 'none of the times work' note on Today until HR handles it, sends a new link or books an interview", async () => {
    const note = (token: string, text: string) => h.call(`/api/public/booking/${token}/note`, { method: "POST", json: { note: text } });
    const today = async () => (await h.call("/api/admin/today", { user: HR })).data.booking_notes as any[];
    const token = tokenOf((await createLink()).data.url);
    expect(await today()).toHaveLength(0);
    await note(token, "Only Sundays please");
    expect((await today()).map((n) => n.text)).toEqual(["Only Sundays please"]);
    const linkId = (h.sql.prepare("SELECT id FROM booking_links").get() as any).id;
    // Interviewers do not get it; HR marks it handled.
    expect((await h.call(`/api/admin/booking-links/${linkId}/note-handled`, { method: "POST", user: "int@example.test" })).status).toBe(403);
    const r = await h.call(`/api/admin/booking-links/${linkId}/note-handled`, { method: "POST", user: HR });
    expect(r.status).toBe(200);
    expect(r.data.booking_links[0]).toMatchObject({ note_handled_by: HR });
    expect(await today()).toHaveLength(0);
    // Writing again brings it back; a new link answers it.
    await note(token, "Actually Saturday morning");
    expect(await today()).toHaveLength(1);
    const token2 = tokenOf((await createLink()).data.url);
    expect(await today()).toHaveLength(0);
    // A note on the new link goes away once an interview is booked.
    await note(token2, "None of these, sorry");
    expect(await today()).toHaveLength(1);
    const slot = ((await view(token2)).data.slots as number[])[0];
    expect((await book(token2, slot)).status).toBe(200);
    expect(await today()).toHaveLength(0);
  });

  it("emails the link from the HR mailbox when asked, and deletes links with the candidate", async () => {
    expect((await createLink({ email_candidate: true })).data.error.code).toBe("GMAIL_NOT_CONNECTED");
    h.insert("integrations", { key: "gmail_refresh_token", encrypted_value: await encrypt(h.env, "gmail-refresh"), updated_at: Date.now() });
    h.insert("settings", { key: "gmail_email", value: BRAND.contactEmail });
    const r = await createLink({ email_candidate: true });
    expect(r.data.emailed).toBe(true);
    await processDueEmails(h.env);
    expect(gmail).toHaveLength(1);
    const subject = /Subject: (.*)/.exec(gmail[0])![1].replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_, b) => new TextDecoder().decode(Uint8Array.from(atob(b), (c) => c.charCodeAt(0))));
    expect(subject).toMatch(/^Choose your interview time/);
    // multipart/alternative: the first part after the boundary is the plain text
    const textPart = gmail[0].split(/Content-Type: text\/plain[^\r]*\r\nContent-Transfer-Encoding: base64\r\n\r\n/)[1].split("\r\n--")[0];
    const body = new TextDecoder().decode(Uint8Array.from(atob(textPart.replace(/\r\n/g, "")), (c) => c.charCodeAt(0)));
    expect(body).toContain(r.data.url);

    const cid = (h.sql.prepare("SELECT candidate_id FROM applications").get() as any).candidate_id;
    expect((await h.call(`/api/admin/candidates/${cid}`, { method: "DELETE", user: "admin@example.test" })).status).toBe(200);
    expect((h.sql.prepare("SELECT COUNT(*) n FROM booking_links").get() as any).n).toBe(0);
  });

  it("can switch off the candidate's own calendar invitation", async () => {
    await h.call("/api/admin/settings/booking", { method: "PUT", user: HR, json: { ...DEFAULT_BOOKING, candidate_invites: false } });
    const token = tokenOf((await createLink()).data.url);
    await book(token, ((await view(token)).data.slots as number[])[0]);
    expect(g.events.size).toBe(1);
  });
});

describe("greeting name", () => {
  it("uses the name the candidate asked to be called", async () => {
    const { greetingName } = await import("../shared/form");
    expect(greetingName("测试 Lim Wei Ming", JSON.stringify({ preferred_name: " Wei Ming " }))).toBe("Wei Ming");
    expect(greetingName("Lim Wei Ming", "{}")).toBe("Lim Wei Ming");
    expect(greetingName("Lim Wei Ming", "not json")).toBe("Lim Wei Ming");
  });
});
