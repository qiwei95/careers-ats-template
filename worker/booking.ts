// candidates pick their own Interview time.
// HR creates a private link (interviewers, format, length). The candidate opens /book/<code> and sees only the
// times when every chosen interviewer is free: working hours from Settings (default Mon–Sat 10:00–21:00,
// local time), minus their Google Calendar busy times and other Interviews in the tracker. Picking a time
// creates the Interview exactly as HR would (calendar, Meet link, emails). The candidate can change it once
// (Settings) or tell HR none of the times work.

import { greetingName } from "../shared/form";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { requireRole } from "./auth";
import { CalendarError, calendarErrorText, freeBusy, type Busy } from "./google";
import { Problem, decrypt, encrypt, getSetting, logStatement, now, putSetting, sha256, uid } from "./lib";
import { gmailConnection } from "./gmail";
import { enqueueBookingEmail, enqueueBookingWhatsapp, kick } from "./emails";
import type { Env, Interview, Staff } from "./types";
import { TZ_OFFSET_MS } from "../shared/brand";

type App = { Bindings: Env; Variables: { user: Staff } };
type C = Context<App>;
type BodyFn = <T extends z.ZodTypeAny>(c: C, schema: T) => Promise<z.infer<T>>;

const KL = TZ_OFFSET_MS;
const DAY = 86400000;

// ---------------------------------------------------------------- settings

export interface BookingSettings {
  /** 1 = Monday … 7 = Sunday. */
  days: number[];
  start: string;
  end: string;
  step_min: number;
  min_notice_hours: number;
  link_days: number;
  window_days: number;
  max_reschedules: number;
  closed_dates: string[];
  candidate_invites: boolean;
}

export const DEFAULT_BOOKING: BookingSettings = {
  days: [1, 2, 3, 4, 5, 6],
  start: "10:00",
  end: "21:00",
  step_min: 30,
  min_notice_hours: 24,
  link_days: 7,
  window_days: 14,
  max_reschedules: 1,
  closed_dates: [],
  candidate_invites: true,
};

export const bookingSettingsSchema = z
  .object({
    days: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    step_min: z.union([z.literal(15), z.literal(30), z.literal(60)]),
    min_notice_hours: z.number().int().min(0).max(168),
    link_days: z.number().int().min(1).max(30),
    window_days: z.number().int().min(1).max(60),
    max_reschedules: z.number().int().min(0).max(5),
    closed_dates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(100),
    candidate_invites: z.boolean(),
  })
  .refine((x) => minutes(x.start) < minutes(x.end), { message: "The day must end after it starts", path: ["end"] });

function minutes(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** Is this moment inside the working hours in Settings (local time, closed dates excluded)? */
export function isWorkingTime(s: BookingSettings, t: number) {
  const local = new Date(t + KL);
  const weekday = local.getUTCDay() || 7;
  const date = local.toISOString().slice(0, 10);
  const mins = local.getUTCHours() * 60 + local.getUTCMinutes();
  return s.days.includes(weekday) && !s.closed_dates.includes(date) && mins >= minutes(s.start) && mins < minutes(s.end);
}

const DAY_NAMES = { zh: ["周一", "周二", "周三", "周四", "周五", "周六", "周日"], en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] };

/** "周一至周六 10:00–21:00" / "Mon–Sat, 10:00–21:00": a run of days is shown as a range. */
export function workingHoursText(s: BookingSettings, lang: "zh" | "en") {
  const days = [...s.days].sort((a, b) => a - b);
  const names = DAY_NAMES[lang];
  const run = days.every((d, i) => i === 0 || d === days[i - 1] + 1);
  const dayText =
    days.length === 1
      ? names[days[0] - 1]
      : run
        ? `${names[days[0] - 1]}${lang === "zh" ? "至" : "–"}${names[days.at(-1)! - 1]}`
        : days.map((d) => names[d - 1]).join(lang === "zh" ? "、" : ", ");
  return lang === "zh" ? `${dayText} ${s.start}–${s.end}` : `${dayText}, ${s.start}–${s.end}`;
}

export async function bookingSettings(env: Env): Promise<BookingSettings> {
  const raw = await getSetting(env, "booking_settings");
  try {
    const parsed = bookingSettingsSchema.safeParse({ ...DEFAULT_BOOKING, ...(raw ? JSON.parse(raw) : {}) });
    return parsed.success ? parsed.data : DEFAULT_BOOKING;
  } catch {
    return DEFAULT_BOOKING;
  }
}

// ---------------------------------------------------------------- free times

const klDate = (t: number) => new Date(t + KL).toISOString().slice(0, 10);
/** 1 = Monday … 7 = Sunday, in local time. */
const klWeekday = (t: number) => new Date(t + KL).getUTCDay() || 7;

/** Start times (UTC ms) inside working hours that do not overlap anything busy. Pure. */
export function computeSlots(s: BookingSettings, from: number, to: number, durationMin: number, busy: Busy[]) {
  const out: number[] = [];
  const dur = durationMin * 60000;
  const step = s.step_min * 60000;
  // Midnight local time of the first day.
  let day = Math.floor((from + KL) / DAY) * DAY - KL;
  for (; day < to; day += DAY) {
    if (!s.days.includes(klWeekday(day)) || s.closed_dates.includes(klDate(day))) continue;
    const open = day + minutes(s.start) * 60000;
    const close = day + minutes(s.end) * 60000;
    for (let t = open; t + dur <= close; t += step) {
      if (t < from || t + dur > to) continue;
      if (busy.some((b) => b.start < t + dur && b.end > t)) continue;
      out.push(t);
    }
  }
  return out;
}

interface LinkRow {
  id: string;
  token_enc: string;
  application_id: string;
  interviewer_ids: string;
  owner_staff_id: string;
  mode: "online" | "onsite";
  location: string;
  duration_min: number;
  notes_for_interviewers: string;
  status: "open" | "booked" | "cancelled";
  interview_id: string | null;
  reschedule_count: number;
  candidate_note: string;
  candidate_note_at: number | null;
  note_handled_at: number | null;
  note_handled_by: string;
  expires_at: number;
  window_end: number;
  created_by: string;
  created_at: number;
  booked_at: number | null;
}

/** Interviewers' busy times from Google Calendar plus Interviews already in the tracker. */
async function busyFor(env: Env, staffIds: string[], from: number, to: number, ignore: { id: string; start: number; end: number } | null) {
  const marks = staffIds.map(() => "?").join(",");
  const { results: people } = await env.DB.prepare(`SELECT id, name, email FROM staff WHERE id IN (${marks}) AND active=1`).bind(...staffIds).all<{
    id: string;
    name: string;
    email: string;
  }>();
  if (people.length !== staffIds.length) throw new Problem(409, "INTERVIEWER_INACTIVE", "One of the interviewers is no longer active. Create a new link.");
  let fb: Awaited<ReturnType<typeof freeBusy>>;
  try {
    fb = await freeBusy(env, people.map((p) => p.email), from, to);
  } catch (e) {
    if (e instanceof CalendarError) throw new Problem(502, e.code, calendarErrorText(e.code));
    throw e;
  }
  if (fb.unreadable.length) {
    const names = people.filter((p) => fb.unreadable.map((x) => x.toLowerCase()).includes(p.email.toLowerCase())).map((p) => p.name);
    throw new Problem(
      409,
      "CALENDAR_NOT_SHARED",
      `The tracker cannot see when ${names.join(", ")} ${names.length > 1 ? "are" : "is"} free. Ask them to share their calendar's free/busy with the hiring Google account, or choose other interviewers.`,
      { interviewers: names },
    );
  }
  const { results } = await env.DB.prepare(
    `SELECT DISTINCT i.start_at, i.duration_min FROM interviews i JOIN interview_interviewers p ON p.interview_id=i.id
     WHERE p.staff_id IN (${marks}) AND i.status NOT IN ('cancelled','completed','no_show') AND i.id!=? AND i.start_at<? AND i.start_at+i.duration_min*60000>?`,
  )
    .bind(...staffIds, ignore?.id || "", to, from)
    .all<{ start_at: number; duration_min: number }>();
  // When moving a booked Interview, its own calendar event is not "busy".
  const googleBusy = ignore ? fb.busy.filter((b) => !(b.start === ignore.start && b.end === ignore.end)) : fb.busy;
  return [...googleBusy, ...results.map((r) => ({ start: r.start_at, end: r.start_at + r.duration_min * 60000 }))];
}

/** Free start times for a link; when moving a booked Interview, uses that Interview's current interviewers and length. */
async function slotsFor(env: Env, link: LinkRow, s: BookingSettings, at = now(), current: Interview | null = null) {
  const from = Math.max(at + s.min_notice_hours * 3600000, link.created_at);
  const to = link.window_end;
  if (from >= to) return [];
  let staffIds = link.interviewer_ids.split(",");
  let duration = link.duration_min;
  if (current) {
    const { results } = await env.DB.prepare("SELECT staff_id FROM interview_interviewers WHERE interview_id=?").bind(current.id).all<{ staff_id: string }>();
    staffIds = results.map((r) => r.staff_id);
    duration = current.duration_min;
  }
  const ignore = current ? { id: current.id, start: current.start_at, end: current.start_at + current.duration_min * 60000 } : null;
  const busy = await busyFor(env, staffIds, from, to, ignore);
  return computeSlots(s, from, to, duration, busy).filter((t) => !current || t !== current.start_at);
}

/** For the candidate's page: never show staff names or internal messages; just "no times right now". */
async function publicSlots(env: Env, link: LinkRow, s: BookingSettings, at: number, current: Interview | null = null) {
  try {
    return { slots: await slotsFor(env, link, s, at, current), unavailable: false };
  } catch (e) {
    console.error("Booking slots unavailable", e instanceof Problem ? e.code : String(e));
    return { slots: [] as number[], unavailable: true };
  }
}

// ---------------------------------------------------------------- shared

function newToken() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The candidate's link, in the language they applied in. */
export async function bookingUrl(env: Env, link: { token_enc: string }, lang: string) {
  return `${env.PUBLIC_ORIGIN.replace(/\/$/, "")}${lang === "en" ? "/en" : ""}/book/${await decrypt(env, link.token_enc)}`;
}

/**
 * The candidate's own "change your Interview time" link (WhatsApp "Change the time" button).
 * Reuses the booking link the Interview came from; for an Interview HR booked by hand, makes a link that opens
 * straight on "change your time". null = it can no longer be changed online (too close, limit reached, closed).
 */
export async function rescheduleLink(env: Env, i: Interview): Promise<string | null> {
  const s = await bookingSettings(env);
  const t = now();
  if (!["scheduled", "confirmed", "reschedule_requested"].includes(i.status) || i.start_at <= t + s.min_notice_hours * 3600000) return null;
  const a = await env.DB.prepare("SELECT status, lang FROM applications WHERE id=?").bind(i.application_id).first<{ status: string; lang: string }>();
  if (!a || CLOSED_STATUSES.includes(a.status)) return null;
  const existing = await env.DB.prepare("SELECT * FROM booking_links WHERE interview_id=? AND status='booked' ORDER BY created_at DESC LIMIT 1")
    .bind(i.id)
    .first<LinkRow>();
  if (existing) return existing.reschedule_count < s.max_reschedules ? bookingUrl(env, existing, a.lang) : null;
  if (s.max_reschedules < 1) return null;
  const { results } = await env.DB.prepare("SELECT staff_id FROM interview_interviewers WHERE interview_id=?").bind(i.id).all<{ staff_id: string }>();
  if (!results.length) return null;
  const token = newToken();
  const tokenEnc = await encrypt(env, token);
  await env.DB.prepare(
    `INSERT INTO booking_links(id,token_hash,token_enc,application_id,interviewer_ids,owner_staff_id,mode,location,duration_min,notes_for_interviewers,status,interview_id,expires_at,window_end,created_by,created_at,booked_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,'booked',?,?,?,'whatsapp',?,?)`,
  )
    .bind(
      uid(), await sha256(token), tokenEnc, i.application_id, results.map((r) => r.staff_id).join(","), i.owner_staff_id, i.mode, i.mode === "onsite" ? i.location : "",
      i.duration_min, i.notes_for_interviewers || "", i.id, t + s.link_days * DAY, t + s.window_days * DAY, t, t,
    )
    .run();
  return bookingUrl(env, { token_enc: tokenEnc }, a.lang);
}

export async function applicationBookingLinks(env: Env, applicationId: string) {
  const { results } = await env.DB.prepare("SELECT * FROM booking_links WHERE application_id=? ORDER BY created_at DESC LIMIT 20").bind(applicationId).all<LinkRow>();
  const lang = (await env.DB.prepare("SELECT lang FROM applications WHERE id=?").bind(applicationId).first<{ lang: string }>())?.lang || "zh";
  const t = now();
  return Promise.all(
    results.map(async (l) => ({
      id: l.id,
      status: l.status === "open" && l.expires_at <= t ? "expired" : l.status,
      url: l.status !== "cancelled" ? await bookingUrl(env, l, lang) : "",
      mode: l.mode,
      duration_min: l.duration_min,
      interview_id: l.interview_id,
      reschedule_count: l.reschedule_count,
      candidate_note: l.candidate_note,
      candidate_note_at: l.candidate_note_at,
      note_handled_at: l.note_handled_at,
      note_handled_by: l.note_handled_by,
      expires_at: l.expires_at,
      created_at: l.created_at,
      booked_at: l.booked_at,
    })),
  );
}

interface Deps {
  createInterview: (env: Env, appId: string, data: any, actor: { email: string; fallbackOwner?: Staff }) => Promise<Interview>;
  updateInterview: (env: Env, i: Interview, data: any, actorEmail: string) => Promise<Interview>;
  loadInterview: (env: Env, id: string) => Promise<Interview>;
  rateLimitPublic: (env: Env, ip: string) => Promise<void>;
}

const CLOSED_STATUSES = ["rejected", "withdrawn", "hired"];

// ---------------------------------------------------------------- routes

export function registerBookingRoutes(app: Hono<App>, body: BodyFn, deps: Deps) {
  // ---- Admin

  app.put("/api/admin/settings/booking", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const data = await body(c, bookingSettingsSchema);
    await putSetting(c.env, "booking_settings", JSON.stringify({ ...data, closed_dates: [...new Set(data.closed_dates)].sort() }));
    await logStatement(c.env, u.email, "settings.booking", "", null).run();
    return c.json({ booking: await bookingStatus(c.env) });
  });

  app.post("/api/admin/applications/:id/booking-links", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const appId = c.req.param("id");
    const data = await body(
      c,
      z
        .object({
          interviewer_ids: z.array(z.string()).min(1).max(10),
          owner_staff_id: z.string(),
          mode: z.enum(["online", "onsite"]),
          location: z.string().trim().max(300).default(""),
          duration_min: z.number().int().min(10).max(480),
          notes_for_interviewers: z.string().trim().max(2000).default(""),
          email_candidate: z.boolean().default(false),
        })
        .refine((x) => x.mode === "online" || x.location.length >= 3, { message: "Enter the address for the in-person Interview", path: ["location"] }),
    );
    const a = await c.env.DB.prepare("SELECT a.id, a.status, a.lang FROM applications a WHERE a.id=?").bind(appId).first<{ id: string; status: string; lang: string }>();
    if (!a) throw new Problem(404, "NOT_FOUND", "Application not found.");
    if (CLOSED_STATUSES.includes(a.status)) throw new Problem(409, "APPLICATION_CLOSED", "This application is closed. Change its status first.");
    const owner = await c.env.DB.prepare("SELECT id FROM staff WHERE id=? AND active=1 AND role='admin'").bind(data.owner_staff_id).first();
    if (!owner) throw new Problem(400, "INVALID_OWNER", "The HR contact must have the Admin / HR role.");
    const s = await bookingSettings(c.env);
    const t = now();
    const token = newToken();
    const link: LinkRow = {
      id: uid(),
      token_enc: await encrypt(c.env, token),
      application_id: appId,
      interviewer_ids: [...new Set(data.interviewer_ids)].join(","),
      owner_staff_id: data.owner_staff_id,
      mode: data.mode,
      location: data.mode === "onsite" ? data.location : "",
      duration_min: data.duration_min,
      notes_for_interviewers: data.notes_for_interviewers,
      status: "open",
      interview_id: null,
      reschedule_count: 0,
      candidate_note: "",
      candidate_note_at: null,
      note_handled_at: null,
      note_handled_by: "",
      expires_at: t + s.link_days * DAY,
      window_end: t + s.window_days * DAY,
      created_by: u.email,
      created_at: t,
      booked_at: null,
    };
    if (data.email_candidate && !(await gmailConnection(c.env)))
      throw new Problem(409, "GMAIL_NOT_CONNECTED", "The HR mailbox is not connected (Settings → Candidate emails). Untick “Also email the link”, or connect it first.");
    // Checks now that every interviewer's calendar can be read, and how many times are free.
    const slots = await slotsFor(c.env, link, s, t);
    await c.env.DB.batch([
      // One open link per application: an older one stops working.
      c.env.DB.prepare("UPDATE booking_links SET status='cancelled' WHERE application_id=? AND status='open'").bind(appId),
      // A new link answers any earlier "none of these times work" note.
      c.env.DB.prepare("UPDATE booking_links SET note_handled_at=?, note_handled_by=? WHERE application_id=? AND candidate_note!='' AND note_handled_at IS NULL").bind(t, u.email, appId),
      c.env.DB.prepare(
        `INSERT INTO booking_links(id,token_hash,token_enc,application_id,interviewer_ids,owner_staff_id,mode,location,duration_min,notes_for_interviewers,status,expires_at,window_end,created_by,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,'open',?,?,?,?)`,
      ).bind(
        link.id, await sha256(token), link.token_enc, appId, link.interviewer_ids, link.owner_staff_id, link.mode, link.location, link.duration_min,
        link.notes_for_interviewers, link.expires_at, link.window_end, u.email, t,
      ),
      logStatement(c.env, u.email, "booking.created", link.id, appId, { slots: slots.length, interviewers: link.interviewer_ids.split(",").length }),
    ]);
    let emailed = false;
    if (data.email_candidate) {
      await enqueueBookingEmail(c.env, appId, link.id, u.email);
      emailed = true;
    }
    const whatsapped = await enqueueBookingWhatsapp(c.env, appId, link.id, u.email);
    if (emailed || whatsapped) kick(c);
    return c.json(
      { url: `${c.env.PUBLIC_ORIGIN.replace(/\/$/, "")}${a.lang === "en" ? "/en" : ""}/book/${token}`, slots: slots.length, emailed, whatsapped, links: await applicationBookingLinks(c.env, appId) },
      201,
    );
  });

  app.post("/api/admin/booking-links/:id/cancel", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const l = await c.env.DB.prepare("SELECT application_id, status FROM booking_links WHERE id=?").bind(c.req.param("id")).first<{ application_id: string; status: string }>();
    if (!l) throw new Problem(404, "NOT_FOUND", "Link not found.");
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE booking_links SET status='cancelled' WHERE id=?").bind(c.req.param("id")),
      c.env.DB.prepare("UPDATE messages SET status='cancelled', error='Link cancelled' WHERE booking_id=? AND status='queued'").bind(c.req.param("id")),
      logStatement(c.env, u.email, "booking.cancelled", c.req.param("id"), l.application_id),
    ]);
    return c.json({ links: await applicationBookingLinks(c.env, l.application_id) });
  });

  // ---- Public (the candidate)

  const findLink = async (env: Env, token: string) => {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new Problem(404, "NOT_FOUND", "This link is not valid.");
    const link = await env.DB.prepare("SELECT * FROM booking_links WHERE token_hash=?").bind(await sha256(token)).first<LinkRow>();
    if (!link) throw new Problem(404, "NOT_FOUND", "This link is not valid.");
    return link;
  };

  const view = async (env: Env, link: LinkRow) => {
    const a = await env.DB.prepare(
      `SELECT a.status, a.lang, COALESCE(a.applicant_name, c.name) AS name, a.details_json, j.title, j.title_en
       FROM applications a JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id WHERE a.id=?`,
    )
      .bind(link.application_id)
      .first<Record<string, any>>();
    if (!a) throw new Problem(404, "NOT_FOUND", "This link is not valid.");
    const s = await bookingSettings(env);
    const lang: "zh" | "en" = a.lang === "zh" ? "zh" : "en";
    const base = {
      lang,
      // The name they asked to be called (surname-first names make a "first word" wrong).
      name: greetingName(a.name, a.details_json),
      job_title: lang === "en" ? a.title_en || a.title : a.title,
      mode: link.mode,
      duration_min: link.duration_min,
      location: link.mode === "onsite" ? link.location : "",
      note_sent: Boolean(link.candidate_note),
    };
    if (link.status === "cancelled" || CLOSED_STATUSES.includes(a.status)) return { ...base, location: "", state: "closed" as const };
    let interview: Interview | null = null;
    // Booked but the Interview is still being created (a moment), or gone: nothing to choose.
    if (link.status === "booked" && !link.interview_id) return { ...base, location: "", state: "closed" as const };
    if (link.status === "booked" && link.interview_id) {
      interview = await env.DB.prepare("SELECT * FROM interviews WHERE id=?").bind(link.interview_id).first<Interview>();
      if (!interview || interview.status === "cancelled") return { ...base, location: "", state: "closed" as const };
    }
    const t = now();
    if (interview) {
      const canChange = link.reschedule_count < s.max_reschedules && interview.start_at > t + s.min_notice_hours * 3600000 && interview.status !== "completed";
      return {
        ...base,
        state: "booked" as const,
        booked: { start_at: interview.start_at, meet_link: interview.mode === "online" ? interview.meet_link : "", location: interview.mode === "onsite" ? interview.location : "" },
        can_change: canChange,
        ...(canChange ? await publicSlots(env, link, s, t, interview) : { slots: [] as number[], unavailable: false }),
      };
    }
    if (link.expires_at <= t) return { ...base, location: "", state: "expired" as const };
    return { ...base, state: "open" as const, expires_at: link.expires_at, ...(await publicSlots(env, link, s, t)) };
  };

  app.get("/api/public/booking/:token", async (c) => {
    await deps.rateLimitPublic(c.env, c.req.header("CF-Connecting-IP") || "unknown");
    const link = await findLink(c.env, c.req.param("token"));
    return c.json(await view(c.env, link), 200, { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" });
  });

  app.post("/api/public/booking/:token/book", async (c) => {
    await deps.rateLimitPublic(c.env, c.req.header("CF-Connecting-IP") || "unknown");
    const link = await findLink(c.env, c.req.param("token"));
    const { start_at } = await body(c, z.object({ start_at: z.number().int().positive() }));
    const v = await view(c.env, link);
    if (v.state === "closed" || v.state === "expired") throw new Problem(410, "LINK_CLOSED", "This link can no longer be used.");
    if (v.state === "booked" && !v.can_change) throw new Problem(409, "CANNOT_CHANGE", "This Interview can no longer be changed here.");
    if (!v.slots.includes(start_at)) throw new Problem(409, "SLOT_TAKEN", "Sorry, that time was just taken. Please pick another.");

    if (v.state === "open") {
      // Claim the link first so two clicks cannot book twice.
      const claim = await c.env.DB.prepare("UPDATE booking_links SET status='booked', booked_at=? WHERE id=? AND status='open'").bind(now(), link.id).run();
      if (!claim.meta.changes) throw new Problem(409, "ALREADY_BOOKED", "This link was already used. Refresh the page.");
      try {
        const i = await deps.createInterview(
          c.env,
          link.application_id,
          {
            start_at,
            duration_min: link.duration_min,
            mode: link.mode,
            location: link.location,
            interviewer_ids: link.interviewer_ids.split(","),
            owner_staff_id: link.owner_staff_id,
            notes_for_interviewers: link.notes_for_interviewers,
            force: false,
          },
          { email: "candidate" },
        );
        await c.env.DB.batch([
          c.env.DB.prepare("UPDATE booking_links SET interview_id=? WHERE id=?").bind(i.id, link.id),
          logStatement(c.env, "candidate", "booking.booked", link.id, link.application_id, { start_at }),
        ]);
      } catch (e) {
        // Reopen only if no Interview was made and HR didn't stop the link meanwhile.
        await c.env.DB.prepare("UPDATE booking_links SET status='open', booked_at=NULL WHERE id=? AND status='booked' AND interview_id IS NULL").bind(link.id).run();
        if (e instanceof Problem && e.code === "SCHEDULE_CONFLICT") throw new Problem(409, "SLOT_TAKEN", "Sorry, that time was just taken. Please pick another.");
        throw e;
      }
    } else {
      const i = await deps.loadInterview(c.env, link.interview_id!);
      const { results } = await c.env.DB.prepare("SELECT staff_id FROM interview_interviewers WHERE interview_id=?").bind(i.id).all<{ staff_id: string }>();
      const claim = await c.env.DB.prepare("UPDATE booking_links SET reschedule_count=reschedule_count+1 WHERE id=? AND reschedule_count=?")
        .bind(link.id, link.reschedule_count)
        .run();
      if (!claim.meta.changes) throw new Problem(409, "CANNOT_CHANGE", "This Interview was just changed. Refresh the page.");
      try {
        await deps.updateInterview(
          c.env,
          i,
          {
            start_at,
            duration_min: i.duration_min,
            mode: i.mode,
            location: i.location,
            interviewer_ids: results.map((r) => r.staff_id),
            owner_staff_id: i.owner_staff_id,
            notes_for_interviewers: i.notes_for_interviewers,
            force: false,
          },
          "candidate",
        );
      } catch (e) {
        await c.env.DB.prepare("UPDATE booking_links SET reschedule_count=reschedule_count-1 WHERE id=?").bind(link.id).run();
        if (e instanceof Problem && e.code === "SCHEDULE_CONFLICT") throw new Problem(409, "SLOT_TAKEN", "Sorry, that time was just taken. Please pick another.");
        throw e;
      }
      await logStatement(c.env, "candidate", "booking.changed", link.id, link.application_id, { start_at }).run();
    }
    kick(c);
    const fresh = (await c.env.DB.prepare("SELECT * FROM booking_links WHERE id=?").bind(link.id).first<LinkRow>())!;
    return c.json(await view(c.env, fresh));
  });

  /** HR dealt with a "none of these times work" note (it leaves Today). */
  app.post("/api/admin/booking-links/:id/note-handled", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin"]);
    const link = await c.env.DB.prepare("SELECT id, application_id, candidate_note FROM booking_links WHERE id=?").bind(c.req.param("id")).first<{ id: string; application_id: string; candidate_note: string }>();
    if (!link || !link.candidate_note) throw new Problem(404, "NOT_FOUND", "No note on this link.");
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE booking_links SET note_handled_at=?, note_handled_by=? WHERE id=?").bind(now(), u.email, link.id),
      logStatement(c.env, u.email, "booking.note_handled", link.id, link.application_id),
    ]);
    return c.json({ booking_links: await applicationBookingLinks(c.env, link.application_id) });
  });

  /** "None of these times work for me": a note for HR. */
  app.post("/api/public/booking/:token/note", async (c) => {
    await deps.rateLimitPublic(c.env, c.req.header("CF-Connecting-IP") || "unknown");
    const link = await findLink(c.env, c.req.param("token"));
    const { note } = await body(c, z.object({ note: z.string().trim().min(2).max(1000) }));
    // Same rule as booking: no notes on a cancelled or expired link, or once the application is closed.
    const app = await c.env.DB.prepare("SELECT status FROM applications WHERE id=?").bind(link.application_id).first<{ status: string }>();
    const unusable = link.status === "cancelled" || !app || CLOSED_STATUSES.includes(app.status) || (link.status === "open" && link.expires_at <= now());
    if (unusable) throw new Problem(410, "LINK_CLOSED", "This link can no longer be used.");
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE booking_links SET candidate_note=?, candidate_note_at=?, note_handled_at=NULL, note_handled_by='' WHERE id=?").bind(note, now(), link.id),
      logStatement(c.env, "candidate", "booking.note", link.id, link.application_id),
    ]);
    return c.json({ ok: true });
  });
}

export async function bookingStatus(env: Env) {
  const scopes = (await getSetting(env, "google_scopes")) || "";
  return { ...(await bookingSettings(env)), calendar_ready: scopes.includes("calendar.freebusy") };
}


/** "None of these times work" notes HR has not dealt with yet (Today page). Closed applications drop out. */
export async function openBookingNotes(env: Env) {
  const { results } = await env.DB.prepare(
    `SELECT l.id, l.application_id, l.candidate_note AS text, l.candidate_note_at AS created_at, COALESCE(a.applicant_name, c.name) AS name, j.title AS job_title
     FROM booking_links l JOIN applications a ON a.id=l.application_id JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id
     WHERE l.candidate_note!='' AND l.note_handled_at IS NULL AND a.status NOT IN ('rejected','withdrawn','hired')
     ORDER BY l.candidate_note_at DESC LIMIT 30`,
  ).all();
  return results;
}
