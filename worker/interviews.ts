// Interviews: creating, changing, cancelling and the calendar. Used by HR's routes here and by the booking page,
// WhatsApp buttons and recordings (through the functions exported below). Moved out of index.ts unchanged,
// apart from the same-slot guard added with it.
import type { Hono } from "hono";
import { z } from "zod";
import { requireRole } from "./auth";
import { bookingSettings } from "./booking";
import { CalendarError, calendarErrorText, cancelCandidateEvent, cancelEvent, upsertCandidateEvent, upsertEvent } from "./google";
import { getRecording, initRecording } from "./interviewSummary";
import { deleteGeminiFile, setAutoRecording } from "./meetRecording";
import { kick, onInterviewCancelled, onInterviewScheduled, onInterviewUpdated } from "./emails";
import { Problem, loadApplication, logStatement, now, uid } from "./lib";
import type { App, BodyFn, C } from "./http";
import type { Env, Interview, Staff } from "./types";
import { TEMPLATE_KEYS, type TemplateKey } from "../shared/whatsapp";

const me = (c: C) => c.get("user");

export const interviewSchema = z
  .object({
    start_at: z.number().int().positive(),
    duration_min: z.number().int().min(10).max(480),
    mode: z.enum(["online", "onsite"]),
    location: z.string().trim().max(300).default(""),
    interviewer_ids: z.array(z.string()).min(1).max(10),
    owner_staff_id: z.string().optional(),
    notes_for_interviewers: z.string().trim().max(2000).default(""),
    force: z.boolean().default(false),
  })
  .refine((x) => x.mode === "online" || x.location.length >= 3, { message: "Enter the address for the in-person Interview", path: ["location"] });

export async function activeStaff(env: Env, ids: string[]) {
  const unique = [...new Set(ids)];
  const { results } = await env.DB.prepare(
    `SELECT * FROM staff WHERE active=1 AND id IN (${unique.map(() => "?").join(",")})`,
  )
    .bind(...unique)
    .all<Staff>();
  if (results.length !== unique.length) throw new Problem(400, "INVALID_INTERVIEWER", "One or more interviewers are inactive or no longer on the team.");
  return results;
}

export async function findConflicts(env: Env, staffIds: string[], start: number, durationMin: number, excludeId = "") {
  const end = start + durationMin * 60000;
  const { results } = await env.DB.prepare(
    `SELECT s.name AS interviewer, i.start_at, i.duration_min, COALESCE(a.applicant_name, c.name) AS candidate
     FROM interview_interviewers p JOIN interviews i ON i.id=p.interview_id JOIN staff s ON s.id=p.staff_id
     JOIN applications a ON a.id=i.application_id JOIN candidates c ON c.id=a.candidate_id
     WHERE p.staff_id IN (${staffIds.map(() => "?").join(",")}) AND i.id!=? AND i.status NOT IN ('cancelled','completed','no_show')
       AND i.start_at < ? AND (i.start_at + i.duration_min*60000) > ?`,
  )
    .bind(...staffIds, excludeId, end, start)
    .all();
  return results;
}

/**
 * A statement that makes the whole batch fail if any of these interviewers is busy at that time.
 * findConflicts runs first to give a friendly list; this repeats the check inside the same transaction,
 * so two bookings at the same moment (e.g. two candidates' links) cannot both take the slot.
 * It inserts a NULL into a NOT NULL column only when there is a clash, which aborts and rolls back the batch.
 */
function slotGuard(env: Env, staffIds: string[], start: number, durationMin: number, excludeId = "") {
  const end = start + durationMin * 60000;
  return env.DB.prepare(
    `INSERT INTO webhook_events(id, created_at) SELECT 'slot-guard', NULL WHERE EXISTS (
       SELECT 1 FROM interview_interviewers p JOIN interviews i ON i.id=p.interview_id
       WHERE p.staff_id IN (${staffIds.map(() => "?").join(",")}) AND i.id!=? AND i.status NOT IN ('cancelled','completed','no_show')
         AND i.start_at < ? AND (i.start_at + i.duration_min*60000) > ?)`,
  ).bind(...staffIds, excludeId, end, start);
}

const SLOT_CLASH = /NOT NULL constraint failed: webhook_events\.created_at/;

/** Runs the batch; a clash caught by slotGuard becomes the usual conflict error. */
async function batchWithGuard(env: Env, statements: D1PreparedStatement[]) {
  try {
    await env.DB.batch(statements);
  } catch (e) {
    if (e instanceof Error && SLOT_CLASH.test(e.message))
      throw new Problem(409, "SCHEDULE_CONFLICT", "An interviewer already has another Interview at this time.", { conflicts: [] });
    throw e;
  }
}

export async function syncInterview(env: Env, interviewId: string): Promise<Interview> {
  const i = await env.DB.prepare("SELECT * FROM interviews WHERE id=?").bind(interviewId).first<Interview>();
  if (!i) throw new Problem(404, "NOT_FOUND", "Interview not found.");
  try {
    if (i.status === "cancelled") {
      await cancelEvent(env, i);
      await env.DB.prepare("UPDATE interviews SET sync_status='synced', sync_error='' WHERE id=?").bind(i.id).run();
      await cancelCandidateEvent(env, i).catch((e) => console.error("Candidate event cancel failed", String(e)));
    } else {
      const a = await loadApplication(env, i.application_id);
      const { results: people } = await env.DB.prepare(
        "SELECT s.email FROM interview_interviewers p JOIN staff s ON s.id=p.staff_id WHERE p.interview_id=?",
      )
        .bind(i.id)
        .all<{ email: string }>();
      const meet = await upsertEvent(env, i, {
        candidateName: a.name,
        jobTitle: a.job_title,
        adminUrl: `${env.ADMIN_ORIGIN}/admin/applications/${a.id}`,
        attendees: people.map((p) => p.email),
      });
      await env.DB.prepare(
        "UPDATE interviews SET sync_status='synced', sync_error='', meet_link=CASE WHEN mode='online' AND ?!='' THEN ? ELSE meet_link END WHERE id=?",
      )
        .bind(meet, meet, i.id)
        .run();
      // The candidate's own invitation (F4): only them as guest, no interviewer names or notes.
      if ((await bookingSettings(env)).candidate_invites && a.email) {
        const fresh = (await env.DB.prepare("SELECT * FROM interviews WHERE id=?").bind(i.id).first<Interview>())!;
        await upsertCandidateEvent(env, fresh, {
          email: a.email,
          name: a.name,
          jobTitle: a.lang === "en" ? a.job_title_en || a.job_title : a.job_title,
          lang: a.lang === "en" ? "en" : "zh",
        }).catch((e) => console.error("Candidate event failed", String(e)));
      }
    }
  } catch (e) {
    const code = e instanceof CalendarError ? e.code : e instanceof Problem ? e.code : "UNKNOWN";
    if (!(e instanceof CalendarError)) console.error("Calendar sync error", e instanceof Error ? e.message : String(e));
    await env.DB.prepare("UPDATE interviews SET sync_status='failed', sync_error=? WHERE id=?").bind(code, i.id).run();
  }
  return (await env.DB.prepare("SELECT * FROM interviews WHERE id=?").bind(i.id).first<Interview>())!;
}

export async function loadInterview(env: Env, id: string) {
  const i = await env.DB.prepare("SELECT * FROM interviews WHERE id=?").bind(id).first<Interview>();
  if (!i) throw new Problem(404, "NOT_FOUND", "Interview not found.");
  return i;
}

export function interviewResponse(i: Interview) {
  return { interview: { ...i, sync_message: i.sync_status === "failed" ? calendarErrorText(i.sync_error) : "" } };
}

/** The Interview will not happen online any more (cancelled, no-show, now in person): stop Meet recording and the pipeline. */
export async function stopRecording(env: Env, i: Interview) {
  const r = await getRecording(env, i.id);
  if (!r || r.status === "done") return;
  const result = i.meet_link ? await setAutoRecording(env, i, false) : "off";
  // An uploaded recording is still wanted (e.g. the Interview moved to in person); cancelled ones are skipped by the cron.
  if (r.upload_key) return void (await env.DB.prepare("UPDATE interview_recordings SET auto_record=? WHERE interview_id=?").bind(result, i.id).run());
  if (r.gemini_file) await deleteGeminiFile(env, r.gemini_file);
  await env.DB.prepare("UPDATE interview_recordings SET status='off', auto_record=?, gemini_file='', updated_at=? WHERE interview_id=?").bind(result, now(), i.id).run();
}

/** Turns Meet auto-recording on or off to match the Interview's recording setting (F1). Best effort; result is shown on the card. */
export async function enableAutoRecording(env: Env, i: Interview) {
  if (i.mode !== "online" || !i.meet_link) return;
  const r = await getRecording(env, i.id);
  if (!r) return;
  const want = Boolean(r.record) && !r.declined;
  const result = await setAutoRecording(env, i, want);
  await env.DB.prepare("UPDATE interview_recordings SET auto_record=? WHERE interview_id=?").bind(result, i.id).run();
}

/** Creates an Interview (HR or a candidate's booking link), adds it to the calendar and queues the emails. */
export async function createInterview(
  env: Env,
  appId: string,
  data: z.infer<typeof interviewSchema>,
  actor: { email: string; fallbackOwner?: Staff },
): Promise<Interview> {
  const a = await loadApplication(env, appId);
  const people = await activeStaff(env, data.interviewer_ids);
  const owner = data.owner_staff_id ? (await activeStaff(env, [data.owner_staff_id]))[0] : actor.fallbackOwner;
  if (!owner || owner.role !== "admin") throw new Problem(400, "INVALID_OWNER", "The HR contact must have the Admin / HR role.");
  if (!data.force) {
    const conflicts = await findConflicts(env, people.map((p) => p.id), data.start_at, data.duration_min);
    if (conflicts.length) throw new Problem(409, "SCHEDULE_CONFLICT", "An interviewer already has another Interview at this time.", { conflicts });
  }
  const id = uid();
  const t = now();
  const statements = [
    ...(data.force ? [] : [slotGuard(env, people.map((p) => p.id), data.start_at, data.duration_min)]),
    env.DB.prepare(
      `INSERT INTO interviews(id,application_id,start_at,duration_min,mode,location,notes_for_interviewers,status,owner_staff_id,calendar_event_id,sync_status,created_by,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,'scheduled',?,?,'pending',?,?,?)`,
    ).bind(id, appId, data.start_at, data.duration_min, data.mode, data.mode === "onsite" ? data.location : "", data.notes_for_interviewers, owner.id, id.replace(/-/g, ""), actor.email, t, t),
    ...people.map((p) => env.DB.prepare("INSERT INTO interview_interviewers(interview_id,staff_id) VALUES (?,?)").bind(id, p.id)),
    logStatement(env, actor.email, "interview.scheduled", id, appId, { start_at: data.start_at, mode: data.mode, interviewers: people.length }),
    // An Interview is now booked: any "none of these times work" note has been dealt with.
    env.DB.prepare("UPDATE booking_links SET note_handled_at=?, note_handled_by=? WHERE application_id=? AND candidate_note!='' AND note_handled_at IS NULL").bind(t, actor.email, appId),
  ];
  if (["new", "reviewing", "shortlisted", "interviewed"].includes(a.status))
    statements.push(
      env.DB.prepare("UPDATE applications SET status='interview_scheduled', updated_at=?, updated_by=? WHERE id=?").bind(t, actor.email, appId),
      logStatement(env, actor.email, "application.status", appId, appId, { from: a.status, to: "interview_scheduled", auto: true }),
    );
  await batchWithGuard(env, statements);
  // The Interview now exists. Nothing below may throw: a caller (e.g. the candidate booking page) would otherwise
  // think it failed and let the same slot be booked again. Calendar problems show on the card and can be retried.
  const synced = await syncInterview(env, id).catch(async (e) => {
    console.error("Calendar sync failed", String(e));
    return loadInterview(env, id);
  });
  await initRecording(env, synced).catch((e) => console.error("Recording setup failed", String(e)));
  await enableAutoRecording(env, synced).catch(() => undefined);
  await onInterviewScheduled(env, synced, actor.email).catch((e) => console.error("Email queue failed", String(e)));
  return synced;
}


export const rescheduleSchema = z
  .object({
    start_at: z.number().int().positive(),
    duration_min: z.number().int().min(10).max(480),
    mode: z.enum(["online", "onsite"]),
    location: z.string().trim().max(300).default(""),
    interviewer_ids: z.array(z.string()).min(1).max(10),
    owner_staff_id: z.string(),
    notes_for_interviewers: z.string().trim().max(2000).default(""),
    force: z.boolean().default(false),
  })
  .refine((x) => x.mode === "online" || x.location.length >= 3, { message: "Enter the address for the in-person Interview", path: ["location"] });

/** Changes an Interview (HR, or a candidate moving their booked time), updates the calendar and emails. */
export async function updateInterview(env: Env, i: Interview, data: z.infer<typeof rescheduleSchema>, actorEmail: string): Promise<Interview> {
  if (i.status === "cancelled") throw new Problem(409, "CANCELLED", "This Interview was cancelled. Schedule a new one.");
  const people = await activeStaff(env, data.interviewer_ids);
  const owner = (await activeStaff(env, [data.owner_staff_id]))[0];
  if (owner.role !== "admin") throw new Problem(400, "INVALID_OWNER", "The HR contact must have the Admin / HR role.");
  if (!data.force) {
    const conflicts = await findConflicts(env, people.map((p) => p.id), data.start_at, data.duration_min, i.id);
    if (conflicts.length) throw new Problem(409, "SCHEDULE_CONFLICT", "An interviewer already has another Interview at this time.", { conflicts });
  }
  const timeChanged = data.start_at !== i.start_at || data.duration_min !== i.duration_min;
  // Online → in person: switch Meet recording off while the old Meet link is still known.
  if (i.mode === "online" && data.mode === "onsite") await stopRecording(env, i).catch(() => undefined);
  await batchWithGuard(env, [
    ...(data.force ? [] : [slotGuard(env, people.map((p) => p.id), data.start_at, data.duration_min, i.id)]),
    env.DB.prepare(
      `UPDATE interviews SET start_at=?, duration_min=?, mode=?, location=?, meet_link=CASE WHEN ?='online' THEN meet_link ELSE '' END,
         notes_for_interviewers=?, owner_staff_id=?, sync_status='pending', updated_at=?,
         status=CASE WHEN ? THEN 'scheduled' ELSE status END, whatsapp_sent_at=CASE WHEN ? THEN NULL ELSE whatsapp_sent_at END
       WHERE id=?`,
    ).bind(data.start_at, data.duration_min, data.mode, data.mode === "onsite" ? data.location : "", data.mode, data.notes_for_interviewers, owner.id, now(), timeChanged ? 1 : 0, timeChanged ? 1 : 0, i.id),
    env.DB.prepare("DELETE FROM interview_interviewers WHERE interview_id=?").bind(i.id),
    ...people.map((p) => env.DB.prepare("INSERT INTO interview_interviewers(interview_id,staff_id) VALUES (?,?)").bind(i.id, p.id)),
    logStatement(env, actorEmail, timeChanged ? "interview.rescheduled" : "interview.updated", i.id, i.application_id, { start_at: [i.start_at, data.start_at] }),
  ]);
  const synced = await syncInterview(env, i.id);
  if (data.mode !== i.mode) {
    // Switched format: online is recorded by default again, in person is not.
    await initRecording(env, synced);
    await env.DB.prepare("UPDATE interview_recordings SET record=CASE WHEN upload_key!='' THEN 1 ELSE ? END, status=CASE WHEN status='done' OR upload_key!='' THEN status WHEN ?=1 THEN 'waiting' ELSE 'off' END, updated_at=? WHERE interview_id=?")
      .bind(data.mode === "online" ? 1 : 0, data.mode === "online" ? 1 : 0, now(), i.id)
      .run();
  }
  await enableAutoRecording(env, synced).catch(() => undefined);
  const candidateFacing = timeChanged || data.mode !== i.mode || (data.mode === "onsite" && data.location !== i.location);
  await onInterviewUpdated(env, synced, candidateFacing, actorEmail).catch((e) => console.error("Email queue failed", String(e)));
  return synced;
}

/** HR's interview routes. Registered where they used to sit in index.ts, after the admin sign-in check. */
export function registerInterviewRoutes(app: Hono<App>, body: BodyFn) {
  app.post("/api/admin/applications/:id/interviews", async (c) => {
    const u = me(c);
    requireRole(u, ["admin"]);
    const data = await body(c, interviewSchema);
    const synced = await createInterview(c.env, c.req.param("id"), data, { email: u.email, fallbackOwner: u });
    kick(c);
    return c.json(interviewResponse(synced), 201);
  });

  app.patch("/api/admin/interviews/:id", async (c) => {
    const u = me(c);
    requireRole(u, ["admin"]);
    const i = await loadInterview(c.env, c.req.param("id"));
    const data = await body(c, rescheduleSchema);
    const synced = await updateInterview(c.env, i, data, u.email);
    kick(c);
    return c.json(interviewResponse(synced));
  });

  app.post("/api/admin/interviews/:id/status", async (c) => {
    const u = me(c);
    requireRole(u, ["admin"]);
    const { status } = await body(c, z.object({ status: z.enum(["scheduled", "confirmed", "reschedule_requested", "completed", "no_show"]) }));
    const i = await loadInterview(c.env, c.req.param("id"));
    if (i.status === "cancelled") throw new Problem(409, "CANCELLED", "The status of a cancelled Interview cannot be changed.");
    const statements = [
      c.env.DB.prepare("UPDATE interviews SET status=?, updated_at=? WHERE id=?").bind(status, now(), i.id),
      logStatement(c.env, u.email, "interview.status", i.id, i.application_id, { from: i.status, to: status }),
    ];
    if (status === "completed")
      statements.push(
        c.env.DB.prepare("UPDATE applications SET status='interviewed', updated_at=?, updated_by=? WHERE id=? AND status='interview_scheduled'").bind(now(), u.email, i.application_id),
      );
    await c.env.DB.batch(statements);
    if (status === "no_show") await stopRecording(c.env, i).catch(() => undefined);
    return c.json(interviewResponse(await loadInterview(c.env, i.id)));
  });

  app.post("/api/admin/interviews/:id/cancel", async (c) => {
    const u = me(c);
    requireRole(u, ["admin"]);
    const i = await loadInterview(c.env, c.req.param("id"));
    if (i.status !== "cancelled") {
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE interviews SET status='cancelled', sync_status='pending', updated_at=? WHERE id=?").bind(now(), i.id),
        logStatement(c.env, u.email, "interview.cancelled", i.id, i.application_id),
      ]);
      await onInterviewCancelled(c.env, i, u.email).catch((e) => console.error("Email queue failed", String(e)));
      await stopRecording(c.env, i).catch(() => undefined);
      kick(c);
    }
    return c.json(interviewResponse(await syncInterview(c.env, i.id)));
  });

  app.post("/api/admin/interviews/:id/retry", async (c) => {
    requireRole(me(c), ["admin"]);
    const i = await loadInterview(c.env, c.req.param("id"));
    const synced = await syncInterview(c.env, i.id);
    await enableAutoRecording(c.env, synced).catch(() => undefined);
    return c.json(interviewResponse(synced));
  });

  app.post("/api/admin/interviews/:id/whatsapp", async (c) => {
    const u = me(c);
    requireRole(u, ["admin"]);
    const { template } = await body(c, z.object({ template: z.enum(TEMPLATE_KEYS as [TemplateKey, ...TemplateKey[]]) }));
    const i = await loadInterview(c.env, c.req.param("id"));
    const a = await loadApplication(c.env, i.application_id);
    if (!a.whatsapp_consent || a.whatsapp_opt_out)
      throw new Problem(409, "NO_WHATSAPP_CONSENT", "The candidate has not agreed to WhatsApp contact or has asked to stop messages.");
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO whatsapp_log(id,application_id,interview_id,staff_id,template,clicked_at) VALUES (?,?,?,?,?,?)").bind(uid(), a.id, i.id, u.id, template, now()),
      logStatement(c.env, u.email, "whatsapp.opened", i.id, a.id, { template }),
    ]);
    return c.json({ ok: true });
  });

  app.post("/api/admin/interviews/:id/whatsapp-sent", async (c) => {
    const u = me(c);
    requireRole(u, ["admin"]);
    const { sent } = await body(c, z.object({ sent: z.boolean() }));
    const i = await loadInterview(c.env, c.req.param("id"));
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE interviews SET whatsapp_sent_at=?, updated_at=? WHERE id=?").bind(sent ? now() : null, now(), i.id),
      logStatement(c.env, u.email, sent ? "whatsapp.marked_sent" : "whatsapp.unmarked_sent", i.id, i.application_id),
    ]);
    return c.json(interviewResponse(await loadInterview(c.env, i.id)));
  });

  app.put("/api/admin/interviews/:id/feedback", async (c) => {
    const u = me(c);
    const i = await loadInterview(c.env, c.req.param("id"));
    if (u.role !== "admin") {
      const assigned = await c.env.DB.prepare("SELECT 1 FROM interview_interviewers WHERE interview_id=? AND staff_id=?").bind(i.id, u.id).first();
      if (!assigned) throw new Problem(403, "FORBIDDEN", "You can only record results for Interviews assigned to you.");
    }
    if (i.status === "cancelled") throw new Problem(409, "CANCELLED", "You cannot add results to a cancelled Interview.");
    const data = await body(
      c,
      z.object({
        recommendation: z.enum(["recommend", "not_recommend", "undecided"]),
        comment: z.string().trim().max(5000).default(""),
        values_score: z.number().int().min(1).max(10).nullable().default(null),
        mindset: z.string().trim().max(3000).default(""),
      }),
    );
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO interview_feedback(interview_id,staff_id,recommendation,comment,values_score,mindset,updated_at) VALUES (?,?,?,?,?,?,?)
         ON CONFLICT(interview_id,staff_id) DO UPDATE SET recommendation=excluded.recommendation, comment=excluded.comment,
           values_score=excluded.values_score, mindset=excluded.mindset, updated_at=excluded.updated_at`,
      ).bind(i.id, u.id, data.recommendation, data.comment, data.values_score, data.mindset, now()),
      logStatement(c.env, u.email, "feedback.saved", i.id, i.application_id, { recommendation: data.recommendation }),
    ]);
    return c.json({ ok: true });
  });
}
