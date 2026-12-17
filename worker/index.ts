import { Hono } from "hono";
import { z } from "zod";
import { assertCanReadApplication, authenticate, identify, requireRole } from "./auth";
import { deleteFiles, retryPendingDeletes, runBackup } from "./backup";
import { handlePage } from "./pages";
import { careerSettings, closeExpiredJobs, isAccepting, registerCareerRoutes } from "./careers";
import {
  CalendarError,
  calendarConfigured,
  calendarErrorText,
  cancelCandidateEvent,
  cancelEvent,
  exchangeCode,
  googleAuthUrl,
} from "./google";
import { registerMessageRoutes } from "./messageRoutes";
import { applicationBookingLinks, bookingStatus, openBookingNotes, registerBookingRoutes, rescheduleLink } from "./booking";
import { applicationWhatsapp, openWhatsappReplies, registerWhatsappRoutes, waReplyWindow, waStatus } from "./whatsapp";
import { getRecording, recordingView, registerInterviewSummaryRoutes } from "./interviewSummary";
import { MeetError, deleteGeminiFile, geminiModel, processRecordings, testGemini } from "./meetRecording";
import {
  MAX_RESUME_BYTES,
  allPaged,
  loadApplication,
  E164,
  Problem,
  contentDispositionName,
  detectResumeType,
  detectPortfolioType,
  encrypt,
  getSetting,
  logStatement,
  normalizePhone,
  now,
  putSetting,
  sha256,
  uid,
} from "./lib";
import type { Env, Interview, Job, Staff } from "./types";
import { APPLICATION_STATUSES } from "../shared/labels";
import { DEFAULT_TEMPLATES, DEFAULT_TEMPLATES_ZH, TEMPLATE_KEYS, type TemplateKey } from "../shared/whatsapp";
import { DRIVE_LINK, MAX_PORTFOLIO_BYTES } from "../shared/jobs";
import { parseQuestions } from "../shared/form";
import { checkAnswers, checkDetails, cleanSource } from "./applyForm";
import { cleanMetaContext, sendLead } from "./metaCapi";
import { exportCsv, exportSql } from "./exportCsv";
import { newApplicationMessage, notifyNewApplication, notifyOps } from "./notify";
import { sheetSyncStatus, syncToSheetIfChanged, syncToSheetSafely } from "./sheets";
import { registerJdRoutes } from "./jdHelper";
import { readSummary, registerSummaryRoutes } from "./resumeSummary";
import {
  applicationMessages,
  emailStatus,
  kick,
  onApplicationReceived,
  onStatusChanged,
  rejectionState,
  processDueEmails,
  registerEmailRoutes,
} from "./emails";
import { emailFrom, exchangeGmailCode, revokeToken } from "./gmail";
import { registerTeamRoutes } from "./team";
import { createInterview, enableAutoRecording, loadInterview, registerInterviewRoutes, updateInterview } from "./interviews";
import { DEFAULT_AI_MONTHLY_LIMIT, aiConfigured, aiModel, aiProvider, aiUsage } from "./ai";

import type { App, C } from "./http";
import { TZ_OFFSET_MS, TZ_ISO, BRAND } from "../shared/brand";

export const app = new Hono<App>();

app.onError((err, c) => {
  if (err instanceof Problem)
    return c.json({ error: { code: err.code, message: err.message, ...err.extra } }, err.status as 400);
  console.error("Unhandled error", err instanceof Error ? err.stack || err.message : String(err));
  return c.json({ error: { code: "SERVER_ERROR", message: "Something went wrong. Please try again." } }, 500);
});

app.use("/api/*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
});

async function body<T extends z.ZodTypeAny>(c: C, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new Problem(400, "INVALID_JSON", "Invalid request format.");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    throw new Problem(400, "VALIDATION", "Check these fields: " + parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join(". "));
  return parsed.data;
}

const isLocal = (env: Env) => env.APP_ENV === "local";

// ---------------------------------------------------------------- Public

app.get("/api/public/config", (c) =>
  c.json({
    turnstile_site_key: isLocal(c.env) ? "" : c.env.TURNSTILE_SITE_KEY || "",
    meta_pixel_id: isLocal(c.env) ? "" : c.env.META_PIXEL_ID || "",
  }),
);

const applicationSchema = z.object({
  job_slug: z.string().min(1).max(80),
  name: z.string().trim().min(2).max(120),
  email: z.email().max(200).transform((x) => x.trim().toLowerCase()),
  country_code: z.string().regex(/^\+\d{1,4}$/),
  phone: z.string().trim().min(6).max(30),
  portfolio: z
    .string()
    .trim()
    .max(300)
    .refine((x) => !x || /^https?:\/\/\S+$/i.test(x), "must be a link starting with http:// or https://"),
  note: z.string().trim().max(3000),
  privacy: z.literal("on"),
  whatsapp: z.literal("on"),
  submission_key: z.uuid(),
  lang: z.enum(["zh", "en"]).default("en"),
  resume_link: z
    .string()
    .trim()
    .max(500)
    .refine((x) => !x || DRIVE_LINK.test(x), "must be a Google Drive or Google Docs link"),
  interests: z.array(z.string().trim().min(1).max(80)).max(20),
  interest_note: z.string().trim().max(300),
});

async function verifyTurnstile(c: C, token: string, ip: string) {
  if (isLocal(c.env)) return;
  if (!c.env.TURNSTILE_SECRET)
    throw new Problem(503, "NOT_READY", "Applications are temporarily unavailable. Please try again later.");
  let verified: { success?: boolean; hostname?: string };
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: new URLSearchParams({ secret: c.env.TURNSTILE_SECRET, response: token, remoteip: ip }),
      signal: AbortSignal.timeout(10000),
    });
    verified = await r.json();
  } catch {
    throw new Problem(503, "VERIFICATION_UNAVAILABLE", "We couldn't verify your submission. Please try again.");
  }
  const allowed = [c.env.PUBLIC_ORIGIN, c.env.ADMIN_ORIGIN].map((o) => new URL(o).hostname);
  if (!verified.success || !allowed.includes(String(verified.hostname)))
    throw new Problem(400, "VERIFICATION_FAILED", "Please complete the verification and try again.");
}

/** Public booking pages (F4): generous, but stops someone hammering a link. */
async function bookingRateLimit(env: Env, ip: string) {
  if (isLocal(env)) return;
  const hour = Math.floor(now() / 3600000);
  const key = await sha256(`book:${ip}:${hour}`);
  const row = await env.DB.prepare(
    "INSERT INTO rate_limits(key,count,expires_at) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count",
  )
    .bind(key, (hour + 2) * 3600000)
    .first<{ count: number }>();
  // Per network per hour; generous because a campus or office can share one address.
  if ((row?.count || 0) > 150) throw new Problem(429, "RATE_LIMIT", "Too many requests. Please try again later.");
}

async function rateLimit(c: C, ip: string) {
  if (isLocal(c.env)) return;
  const hour = Math.floor(now() / 3600000);
  const key = await sha256(`apply:${ip}:${hour}`);
  const row = await c.env.DB.prepare(
    "INSERT INTO rate_limits(key,count,expires_at) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count",
  )
    .bind(key, (hour + 2) * 3600000)
    .first<{ count: number }>();
  if ((row?.count || 0) > 8)
    throw new Problem(429, "RATE_LIMIT", "Too many submissions from your network. Please try again in an hour.");
}

app.post("/api/public/applications", async (c) => {
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    throw new Problem(400, "INVALID_FORM", "Please check the form and try again.");
  }
  const text = (k: string) => (typeof form.get(k) === "string" ? String(form.get(k)) : "");
  const parsed = applicationSchema.safeParse({
    job_slug: text("job_slug"),
    name: text("name"),
    email: text("email"),
    country_code: text("country_code") || `+${BRAND.phoneCountryCode}`,
    phone: text("phone"),
    portfolio: text("portfolio"),
    note: text("note"),
    privacy: text("privacy"),
    whatsapp: text("whatsapp"),
    submission_key: text("submission_key"),
    lang: text("lang") === "zh" ? "zh" : "en",
    resume_link: text("resume_link"),
    interests: form.getAll("interests").filter((x): x is string => typeof x === "string"),
    interest_note: text("interest_note"),
  });
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((i) => String(i.path[0])))];
    throw new Problem(400, "VALIDATION", "Please check the highlighted fields.", { fields });
  }
  const data = parsed.data;
  const phone = normalizePhone(data.country_code, data.phone);
  if (!E164.test(phone))
    throw new Problem(400, "VALIDATION", "Please enter a valid mobile number.", { fields: ["phone"] });

  const env = c.env;
  const existing = await env.DB.prepare("SELECT id FROM applications WHERE submission_key=?")
    .bind(data.submission_key)
    .first<{ id: string }>();
  if (existing) return c.json({ received: true }, 200);

  const zh = data.lang === "zh";
  const job = await env.DB.prepare("SELECT * FROM jobs WHERE slug=? AND status='open'")
    .bind(data.job_slug)
    .first<Job>();
  if (!job || !isAccepting(job))
    throw new Problem(404, "JOB_CLOSED", zh ? "这个岗位已停止招聘。" : "This position is no longer accepting applications.");

  const checked = checkDetails(text("details"), job);
  const answered = checkAnswers(text("answers"), parseQuestions(job.questions_json), data.lang);
  const badExtra = [...checked.bad, ...answered.bad];
  if (badExtra.length) throw new Problem(400, "VALIDATION", "Please check the highlighted fields.", { fields: badExtra });
  const source = cleanSource(text("source"));

  const ip = c.req.header("CF-Connecting-IP") || "unknown";
  await rateLimit(c, ip);
  await verifyTurnstile(c, text("cf-turnstile-response"), ip);

  // Resume: either an uploaded PDF/DOCX, or a Google Drive link (exactly one).
  const file = form.get("resume");
  const hasFile = file instanceof File && file.size > 0;
  if (hasFile === Boolean(data.resume_link))
    throw new Problem(400, "VALIDATION", zh ? "请上传简历，或贴上 Google Drive 链接（二选一）。" : "Please upload your resume or paste a Google Drive link (one of the two).", {
      fields: ["resume"],
    });
  // Portfolio: optional, either an uploaded file or a link (not both).
  const pfile = form.get("portfolio_file");
  const hasPortfolioFile = pfile instanceof File && pfile.size > 0;
  if (hasPortfolioFile && data.portfolio)
    throw new Problem(400, "VALIDATION", zh ? "作品集请上传文件，或贴链接（二选一）。" : "For your portfolio, upload a file or paste a link (one of the two).", {
      fields: ["portfolio"],
    });
  if (hasPortfolioFile && (pfile as File).size > MAX_PORTFOLIO_BYTES)
    throw new Problem(400, "FILE_SIZE", zh ? "作品集文件不能超过 25MB。" : "Please upload a portfolio file up to 25MB.", { fields: ["portfolio"] });
  const appId = uid();
  const t = now();
  let resumeKey = "";
  let type = "link";
  let filename = "";
  let size = 0;
  if (hasFile) {
    // Refuse an oversized file before reading it into memory.
    if ((file as File).size > MAX_RESUME_BYTES) throw new Problem(400, "FILE_SIZE", "Please upload a PDF or DOCX file up to 10MB.");
    const bytes = new Uint8Array(await (file as File).arrayBuffer());
    type = detectResumeType((file as File).name, bytes);
    const ext = type === "application/pdf" ? "pdf" : "docx";
    resumeKey = `resumes/${appId}/${uid()}.${ext}`;
    filename = (file as File).name.slice(0, 200);
    size = bytes.length;
    await env.RESUMES.put(resumeKey, bytes, { httpMetadata: { contentType: type } });
  }
  let portfolioKey = "";
  let portfolioType = "";
  let portfolioName = "";
  let portfolioSize = 0;
  if (hasPortfolioFile) {
    try {
      const bytes = new Uint8Array(await (pfile as File).arrayBuffer());
      const detected = detectPortfolioType((pfile as File).name, bytes);
      portfolioKey = `portfolios/${appId}/${uid()}.${detected.ext}`;
      portfolioType = detected.type;
      portfolioName = (pfile as File).name.slice(0, 200);
      portfolioSize = bytes.length;
      await env.RESUMES.put(portfolioKey, bytes, { httpMetadata: { contentType: portfolioType } });
    } catch (e) {
      // Do not leave the resume behind when the portfolio is refused.
      if (resumeKey) await env.RESUMES.delete(resumeKey);
      if (e instanceof Problem) throw new Problem(e.status, e.code, e.message, { fields: ["portfolio"] });
      throw e;
    }
  }
  const interests =
    job.kind === "talent_pool" && (data.interests.length || data.interest_note)
      ? JSON.stringify({ departments: [...new Set(data.interests)], note: data.interest_note })
      : "";

  try {
    const candidate = await env.DB.prepare(
      `INSERT INTO candidates(id,name,email,phone,portfolio_url,whatsapp_consent,whatsapp_opt_out,privacy_consent_at,created_at,updated_at)
       VALUES (?,?,?,?,?,1,0,?,?,?)
       ON CONFLICT(email) DO UPDATE SET updated_at=excluded.updated_at
       RETURNING id`,
    )
      .bind(uid(), data.name, data.email, phone, data.portfolio, t, t, t)
      .first<{ id: string }>();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO applications(id,candidate_id,job_id,status,note_from_candidate,resume_key,resume_filename,resume_type,resume_size,submission_key,submitted_at,updated_at,applicant_name,applicant_phone,applicant_portfolio,lang,interests,resume_link,details_json,answers_json,source_json,portfolio_key,portfolio_filename,portfolio_type,portfolio_size)
         VALUES (?,?,?,'new',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).bind(
        appId, candidate!.id, job.id, data.note, resumeKey, filename, type, size, data.submission_key, t, t, data.name, phone, data.portfolio,
        data.lang, interests, data.resume_link, JSON.stringify(checked.details), answered.answers.length ? JSON.stringify(answered.answers) : "",
        Object.keys(source).length ? JSON.stringify(source) : "",
        portfolioKey, portfolioName, portfolioType, portfolioSize,
      ),
      logStatement(env, "candidate", "application.submitted", appId, appId),
    ]);
  } catch (e) {
    if (resumeKey) await env.RESUMES.delete(resumeKey);
    if (portfolioKey) await env.RESUMES.delete(portfolioKey);
    // A parallel retry of the same submission already succeeded.
    const again = await env.DB.prepare("SELECT id FROM applications WHERE submission_key=?")
      .bind(data.submission_key)
      .first();
    if (again) return c.json({ received: true }, 200);
    throw e;
  }
  const alert = notifyNewApplication(
    env,
    newApplicationMessage(
      { id: appId, name: data.name, jobTitle: job.title, pool: job.kind === "talent_pool", details: checked.details, source },
      env.ADMIN_ORIGIN,
    ),
  );
  // Meta ad measurement: only when the browser sent its context (it doesn't when the candidate's browser opts out).
  const metaContext = cleanMetaContext(text("meta"), env.PUBLIC_ORIGIN);
  const lead = metaContext
    ? sendLead(env, {
        eventId: `lead-${data.submission_key}`,
        email: data.email,
        phone,
        ip,
        userAgent: c.req.header("User-Agent") || "",
        jobSlug: job.slug,
        context: metaContext,
        at: t,
      })
    : Promise.resolve(false);
  const background = Promise.all([alert, lead]);
  try {
    c.executionCtx.waitUntil(background); // don't make the candidate wait for Discord or Meta
  } catch {
    await background;
  }
  if (await onApplicationReceived(env, appId).catch((e) => (console.error("Email queue failed", String(e)), false))) kick(c);
  return c.json({ received: true, job_title: zh ? job.title : job.title_en || job.title }, 201);
});

// ---------------------------------------------------------------- Admin

// Self-service access requests: signed in through Cloudflare Access, but not on the team yet.
const MAX_PENDING_REQUESTS = 100;

app.get("/api/admin/access-request", async (c) => {
  const email = await identify(c.req.raw, c.env);
  if (!email) throw new Problem(401, "LOGIN_REQUIRED", "Please sign in.");
  const staff = await c.env.DB.prepare("SELECT active FROM staff WHERE email=?").bind(email).first<{ active: number }>();
  if (staff) return c.json({ email, status: staff.active ? "approved" : "deactivated" });
  const req = await c.env.DB.prepare("SELECT name, status, requested_at FROM access_requests WHERE email=?").bind(email).first();
  return c.json({ email, status: req ? (req as any).status : "none", request: req });
});

app.post("/api/admin/access-request", async (c) => {
  const email = await identify(c.req.raw, c.env);
  if (!email) throw new Problem(401, "LOGIN_REQUIRED", "Please sign in.");
  const data = await body(c, z.object({ name: z.string().trim().min(1).max(80), note: z.string().trim().max(300).default("") }));
  if (await c.env.DB.prepare("SELECT 1 FROM staff WHERE email=?").bind(email).first())
    throw new Problem(409, "ALREADY_ON_TEAM", "This account is already on the team.");
  const existing = await c.env.DB.prepare("SELECT status FROM access_requests WHERE email=?").bind(email).first<{ status: string }>();
  if (existing?.status === "rejected") throw new Problem(409, "REJECTED", "Your access request was declined. Contact an admin if you need access.");
  if (!existing) {
    const n = await c.env.DB.prepare("SELECT COUNT(*) n FROM access_requests WHERE status='pending'").first<{ n: number }>();
    if ((n?.n || 0) >= MAX_PENDING_REQUESTS) throw new Problem(429, "TOO_MANY_REQUESTS", "Too many requests are waiting for approval. Contact an admin directly.");
  }
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO access_requests(email,name,note,status,requested_at) VALUES (?,?,?,'pending',?)
       ON CONFLICT(email) DO UPDATE SET name=excluded.name, note=excluded.note, requested_at=excluded.requested_at`,
    ).bind(email, data.name, data.note, now()),
    logStatement(c.env, email, existing ? "access.request_updated" : "access.requested", "", null),
  ]);
  return c.json({ email, status: "pending" }, existing ? 200 : 201);
});

app.use("/api/admin/*", async (c, next) => {
  c.set("user", await authenticate(c.req.raw, c.env));
  await next();
});

const me = (c: C) => c.get("user");

app.get("/api/admin/me", (c) => {
  const u = me(c);
  return c.json({ user: { id: u.id, email: u.email, name: u.name, role: u.role } });
});

// Anyone on the team can change their own display name (used in WhatsApp messages).
app.patch("/api/admin/me", async (c) => {
  const u = me(c);
  const { name } = await body(c, z.object({ name: z.string().trim().min(1).max(80) }));
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE staff SET name=? WHERE id=?").bind(name, u.id),
    logStatement(c.env, u.email, "staff.renamed_self", u.id, null),
  ]);
  return c.json({ user: { id: u.id, email: u.email, name, role: u.role } });
});

// Today dashboard

const KL_OFFSET = TZ_OFFSET_MS;
const DAY = 86400000;
/** Start of the current day in local time, as UTC milliseconds. */
export const malaysiaDayStart = (t: number) => Math.floor((t + KL_OFFSET) / DAY) * DAY - KL_OFFSET;

const INTERVIEW_ROW = `SELECT i.id, i.application_id, i.start_at, i.duration_min, i.mode, i.location, i.meet_link, i.status, i.sync_status,
    i.whatsapp_sent_at, i.owner_staff_id, COALESCE(a.applicant_name, c.name) AS name, j.title AS job_title,
    (SELECT group_concat(s.name, ', ') FROM interview_interviewers p JOIN staff s ON s.id=p.staff_id WHERE p.interview_id=i.id) AS interviewer_names
  FROM interviews i JOIN applications a ON a.id=i.application_id JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id`;

app.get("/api/admin/today", async (c) => {
  const u = me(c);
  const t = now();
  const start = malaysiaDayStart(t);
  const mine = u.role === "interviewer" ? " AND i.id IN (SELECT interview_id FROM interview_interviewers WHERE staff_id=?)" : "";
  const mineArgs = u.role === "interviewer" ? [u.id] : [];
  const today = await c.env.DB.prepare(
    `${INTERVIEW_ROW} WHERE i.start_at>=? AND i.start_at<? AND i.status!='cancelled'${mine} ORDER BY i.start_at`,
  )
    .bind(start, start + DAY, ...mineArgs)
    .all();
  const week = await c.env.DB.prepare(
    `SELECT COUNT(*) n FROM interviews i WHERE i.start_at>=? AND i.start_at<? AND i.status!='cancelled'${mine}`,
  )
    .bind(start + DAY, start + 8 * DAY, ...mineArgs)
    .first<{ n: number }>();
  const upcoming = await c.env.DB.prepare(
    `${INTERVIEW_ROW} WHERE i.start_at>=? AND i.start_at<? AND i.status!='cancelled'${mine} ORDER BY i.start_at LIMIT 10`,
  )
    .bind(start + DAY, start + 8 * DAY, ...mineArgs)
    .all();
  const result: Record<string, unknown> = { today: today.results, week_upcoming: week?.n || 0, upcoming: upcoming.results, day_start: start };
  if (u.role !== "interviewer") {
    result.whatsapp_pending = (
      await c.env.DB.prepare(
        `${INTERVIEW_ROW} WHERE i.status='scheduled' AND i.sync_status='synced' AND i.whatsapp_sent_at IS NULL AND i.start_at>?
           AND c.whatsapp_consent=1 AND c.whatsapp_opt_out=0
           AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.interview_id=i.id AND m.channel='whatsapp' AND m.status IN ('queued','sending','sent'))
         ORDER BY i.start_at LIMIT 20`,
      )
        .bind(t)
        .all()
    ).results;
    result.reschedule = (
      await c.env.DB.prepare(`${INTERVIEW_ROW} WHERE i.status='reschedule_requested' ORDER BY i.start_at LIMIT 20`).all()
    ).results;
    result.sync_failed = (
      await c.env.DB.prepare(`${INTERVIEW_ROW} WHERE i.sync_status='failed' ORDER BY i.start_at LIMIT 20`).all()
    ).results;
    const fresh = await c.env.DB.prepare(
      `SELECT a.id, a.submitted_at, COALESCE(a.applicant_name, c.name) AS name, j.title AS job_title
       FROM applications a JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id
       WHERE a.status='new' ORDER BY a.submitted_at DESC LIMIT 8`,
    ).all();
    const count = await c.env.DB.prepare("SELECT COUNT(*) n FROM applications WHERE status='new'").first<{ n: number }>();
    result.new_applications = fresh.results;
    result.whatsapp_replies = await openWhatsappReplies(c.env);
    result.booking_notes = await openBookingNotes(c.env);
    result.new_count = count?.n || 0;
  }
  if (u.role === "admin") {
    const pending = await c.env.DB.prepare("SELECT COUNT(*) n FROM access_requests WHERE status='pending'").first<{ n: number }>();
    result.pending_access = pending?.n || 0;
  }
  return c.json(result);
});

// Jobs, careers pages, talent pool

registerCareerRoutes(app, body);
registerJdRoutes(app, body);
registerSummaryRoutes(app, body);
registerEmailRoutes(app, body);
registerInterviewSummaryRoutes(app, body, { loadInterview, enableAutoRecording, deleteGeminiFile });
registerWhatsappRoutes(app, body, { loadInterview, rescheduleLink });
registerMessageRoutes(app, body);
registerBookingRoutes(app, body, { createInterview, updateInterview, loadInterview, rateLimitPublic: bookingRateLimit });

// Applications

/** WHERE clause shared by the application list and the export. `ignoreStatus` builds the same filter without the status, for the per-status counts on the list. */
function applicationFilter(c: C, u: Staff, ignoreStatus = false) {
  const q = (c.req.query("q") || "").trim().toLowerCase();
  const job = c.req.query("job") || "";
  const status = ignoreStatus ? "" : c.req.query("status") || "";
  const heard = c.req.query("heard") || "";
  const track = c.req.query("track") || "";
  const emp = c.req.query("emp") || "";
  const from = c.req.query("from") || "";
  const to = c.req.query("to") || "";
  const where: string[] = [];
  const args: unknown[] = [];
  if (u.role === "interviewer") {
    where.push(
      "a.id IN (SELECT i.application_id FROM interviews i JOIN interview_interviewers p ON p.interview_id=i.id WHERE p.staff_id=?)",
    );
    args.push(u.id);
  }
  if (job) {
    where.push("a.job_id=?");
    args.push(job);
  }
  if (status) {
    where.push("a.status=?");
    args.push(status);
  }
  if (heard) {
    where.push("EXISTS (SELECT 1 FROM json_each(NULLIF(a.details_json,''), '$.heard_from') h WHERE h.value=?)");
    args.push(heard);
  }
  if (track) {
    where.push("json_extract(NULLIF(a.details_json,''), '$.track')=?");
    args.push(track);
  }
  if (emp) {
    where.push("json_extract(NULLIF(a.details_json,''), '$.employment_status')=?");
    args.push(emp);
  }
  // Dates are local calendar days (YYYY-MM-DD), inclusive.
  if (/^\d{4}-\d{2}-\d{2}$/.test(from)) {
    where.push("a.submitted_at>=?");
    args.push(Date.parse(`${from}T00:00:00${TZ_ISO}`));
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    where.push("a.submitted_at<?");
    args.push(Date.parse(`${to}T00:00:00${TZ_ISO}`) + 86400000);
  }
  if (q) {
    const digits = q.replace(/\D/g, "");
    where.push(`(lower(COALESCE(a.applicant_name, c.name)) LIKE ? OR lower(c.email) LIKE ?${digits.length >= 3 ? " OR COALESCE(a.applicant_phone, c.phone) LIKE ?" : ""})`);
    args.push(`%${q}%`, `%${q}%`);
    if (digits.length >= 3) args.push(`%${digits}%`);
  }
  return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", args };
}

app.get("/api/admin/applications", async (c) => {
  const u = me(c);
  const page = Math.max(1, Number(c.req.query("page") || 1) || 1);
  const { clause, args } = applicationFilter(c, u);
  const total = await c.env.DB.prepare(
    `SELECT COUNT(*) n FROM applications a JOIN candidates c ON c.id=a.candidate_id ${clause}`,
  )
    .bind(...args)
    .first<{ n: number }>();
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.status, a.submitted_at, a.updated_at, a.ai_status, j.title AS job_title, j.id AS job_id,
            COALESCE(a.applicant_name, c.name) AS name, c.email, COALESCE(a.applicant_phone, c.phone) AS phone,
            (SELECT s.name FROM staff s WHERE s.email=a.updated_by) AS updated_by_name,
            json_extract(NULLIF(a.details_json,''), '$.track') AS track,
            json_extract(NULLIF(a.details_json,''), '$.heard_from') AS heard_from,
            json_extract(NULLIF(a.source_json,''), '$.utm_source') AS utm_source,
            json_extract(NULLIF(a.source_json,''), '$.utm_campaign') AS utm_campaign
     FROM applications a JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id
     ${clause} ORDER BY a.submitted_at DESC LIMIT 50 OFFSET ?`,
  )
    .bind(...args, (page - 1) * 50)
    .all<Record<string, any>>();
  const applications = results.map((r) => ({ ...r, heard_from: parseArr(r.heard_from) }));
  // How many match each status with the other filters applied, for the status buttons above the list.
  const all = applicationFilter(c, u, true);
  const { results: counts } = await c.env.DB.prepare(
    `SELECT a.status, COUNT(*) n FROM applications a JOIN candidates c ON c.id=a.candidate_id ${all.clause} GROUP BY a.status`,
  )
    .bind(...all.args)
    .all<{ status: string; n: number }>();
  const status_counts = Object.fromEntries(counts.map((r) => [r.status, r.n]));
  return c.json({ applications, total: total?.n || 0, page, page_size: 50, status_counts });
});

app.get("/api/admin/applications/export", async (c) => {
  const u = me(c);
  requireRole(u, ["admin"]);
  const { clause, args } = applicationFilter(c, u);
  const results = await allPaged(c.env, exportSql(clause), args);
  const csv = exportCsv(results, c.env.ADMIN_ORIGIN.replace(/\/$/, ""));
  await logStatement(c.env, u.email, "applications.exported", "", null, { rows: results.length }).run();
  const day = new Date(now() + TZ_OFFSET_MS).toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="applications-${day}.csv"`,
      "Cache-Control": "no-store",
    },
  });
});

async function loadTemplates(env: Env) {
  const out = { en: { ...DEFAULT_TEMPLATES }, zh: { ...DEFAULT_TEMPLATES_ZH } };
  const { results } = await env.DB.prepare("SELECT key,value FROM settings WHERE key LIKE 'wa_template_%'").all<{
    key: string;
    value: string;
  }>();
  for (const r of results) {
    const rest = r.key.replace("wa_template_", "");
    const [lang, k] = rest.startsWith("zh_") ? (["zh", rest.slice(3)] as const) : (["en", rest] as const);
    if (TEMPLATE_KEYS.includes(k as TemplateKey) && r.value.trim()) out[lang][k as TemplateKey] = r.value;
  }
  return out;
}

function parseObj(raw: unknown): Record<string, any> {
  try {
    const v = typeof raw === "string" && raw ? JSON.parse(raw) : {};
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}
function parseArr(raw: unknown): any[] {
  try {
    const v = typeof raw === "string" && raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}


async function loadInterviews(env: Env, applicationId: string) {
  const { results: interviews } = await env.DB.prepare(
    `SELECT i.*, s.name AS owner_name FROM interviews i JOIN staff s ON s.id=i.owner_staff_id
     WHERE i.application_id=? ORDER BY i.start_at DESC`,
  )
    .bind(applicationId)
    .all<Interview & { owner_name: string }>();
  const out = [];
  for (const i of interviews) {
    const { results: interviewers } = await env.DB.prepare(
      "SELECT s.id, s.name, s.email FROM interview_interviewers p JOIN staff s ON s.id=p.staff_id WHERE p.interview_id=? ORDER BY s.name",
    )
      .bind(i.id)
      .all();
    const { results: feedback } = await env.DB.prepare(
      "SELECT f.staff_id, s.name, f.recommendation, f.comment, f.values_score, f.mindset, f.updated_at FROM interview_feedback f JOIN staff s ON s.id=f.staff_id WHERE f.interview_id=?",
    )
      .bind(i.id)
      .all();
    out.push({ ...i, interviewers, feedback, recording: recordingView(await getRecording(env, i.id)), sync_message: i.sync_status === "failed" ? calendarErrorText(i.sync_error) : "" });
  }
  return out;
}

app.get("/api/admin/applications/:id", async (c) => {
  const u = me(c);
  const id = c.req.param("id");
  await assertCanReadApplication(c.env, u, id);
  let application = await loadApplication(c.env, id);
  const staffView = u.role !== "interviewer";
  if (u.role === "admin" && application.status === "new") {
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE applications SET status='reviewing', updated_at=?, updated_by=? WHERE id=? AND status='new'").bind(now(), u.email, id),
      logStatement(c.env, u.email, "application.status", id, id, { from: "new", to: "reviewing", auto: true }),
    ]);
    application = await loadApplication(c.env, id);
  }
  const { resume_text: _t, ai_summary: _s, ai_evidence: _e, details_json, answers_json, source_json, screen_json, ...publicFields } = application;
  const details = parseObj(details_json);
  const screen = parseObj(screen_json);
  if (!staffView) {
    // Pay expectations stay with HR.
    delete details.salary_monthly;
    delete details.salary_hourly;
    delete screen.expected_salary;
  }
  const result: Record<string, unknown> = {
    application: {
      ...publicFields,
      details,
      answers: parseArr(answers_json),
      source: parseObj(source_json),
      screen: Object.keys(screen).length ? screen : null,
      ai_summary: readSummary(application.ai_summary),
      ai_enabled: aiConfigured(c.env),
    },
    // Interviewers see the recording summary, feedback and private notes only for Interviews they are on.
    interviews: (await loadInterviews(c.env, id)).map((i) =>
      u.role === "interviewer" && !(i.interviewers as { id: string }[]).some((p) => p.id === u.id)
        ? { ...i, recording: null, feedback: [], notes_for_interviewers: "" }
        : i,
    ),
  };
  if (staffView) {
    result.notes = (
      await c.env.DB.prepare(
        "SELECT n.id, n.body, n.created_at, s.name AS author FROM notes n JOIN staff s ON s.id=n.staff_id WHERE n.application_id=? ORDER BY n.created_at DESC",
      )
        .bind(id)
        .all()
    ).results;
    result.activity = (
      await c.env.DB.prepare(
        "SELECT l.action, l.detail, l.created_at, COALESCE(s.name, l.actor) AS actor FROM activity_log l LEFT JOIN staff s ON s.email=l.actor WHERE l.application_id=? ORDER BY l.created_at DESC LIMIT 100",
      )
        .bind(id)
        .all()
    ).results;
    result.whatsapp_log = (
      await c.env.DB.prepare(
        "SELECT w.template, w.clicked_at, w.interview_id, s.name AS staff_name FROM whatsapp_log w JOIN staff s ON s.id=w.staff_id WHERE w.application_id=? ORDER BY w.clicked_at DESC",
      )
        .bind(id)
        .all()
    ).results;
    result.other_applications = (
      await c.env.DB.prepare(
        "SELECT a.id, a.status, a.submitted_at, j.title AS job_title FROM applications a JOIN jobs j ON j.id=a.job_id WHERE a.candidate_id=? AND a.id!=? ORDER BY a.submitted_at DESC",
      )
        .bind(application.candidate_id, id)
        .all()
    ).results;
    result.messages = await applicationMessages(c.env, id);
    result.whatsapp = await applicationWhatsapp(c.env, id);
  }
  if (u.role === "admin") {
    result.whatsapp_reply = await waReplyWindow(c.env, id);
    result.rejection = await rejectionState(c.env, id);
    // Booking links carry a live token that lets the holder book as the candidate; only HR sends them.
    result.booking_links = await applicationBookingLinks(c.env, id);
    result.templates = await loadTemplates(c.env);
    result.phone_script = (await getSetting(c.env, "phone_script")) || "";
  }
  return c.json(result);
});

app.patch("/api/admin/applications/:id", async (c) => {
  const u = me(c);
  requireRole(u, ["admin"]);
  const { status } = await body(c, z.object({ status: z.enum(APPLICATION_STATUSES) }));
  const id = c.req.param("id");
  const current = await loadApplication(c.env, id);
  await changeStatus(c.env, u, { id, status: current.status }, status);
  return c.json({ ok: true });
});

/** One status change: save, log, then queue or cancel the emails that go with it. Shared by single and bulk changes. */
async function changeStatus(env: Env, u: Staff, current: { id: string; status: string }, status: (typeof APPLICATION_STATUSES)[number], bulk = false) {
  if (current.status === status) return false;
  await env.DB.batch([
    env.DB.prepare("UPDATE applications SET status=?, updated_at=?, updated_by=? WHERE id=?").bind(status, now(), u.email, current.id),
    logStatement(env, u.email, "application.status", current.id, current.id, { from: current.status, to: status, ...(bulk ? { bulk: true } : {}) }),
  ]);
  await onStatusChanged(env, current.id, current.status, status, u.email).catch((e) => console.error("Email queue failed", String(e)));
  return true;
}

/** Change several applications at once (ticked on the list). Each one goes through the same steps as a single change. */
app.post("/api/admin/applications/bulk-status", async (c) => {
  const u = me(c);
  requireRole(u, ["admin"]);
  const { ids, status } = await body(c, z.object({ ids: z.array(z.string().min(1).max(64)).min(1).max(50), status: z.enum(APPLICATION_STATUSES) }));
  let changed = 0;
  let missing = 0;
  for (const id of [...new Set(ids)]) {
    const current = await c.env.DB.prepare("SELECT id, status FROM applications WHERE id=?").bind(id).first<{ id: string; status: string }>();
    if (!current) {
      missing++;
      continue;
    }
    if (await changeStatus(c.env, u, current, status, true)) changed++;
  }
  return c.json({ ok: true, changed, missing });
});

app.post("/api/admin/applications/:id/notes", async (c) => {
  const u = me(c);
  requireRole(u, ["admin"]);
  const { body: text } = await body(c, z.object({ body: z.string().trim().min(1).max(5000) }));
  const id = c.req.param("id");
  await loadApplication(c.env, id);
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO notes(id,application_id,staff_id,body,created_at) VALUES (?,?,?,?,?)").bind(uid(), id, u.id, text, now()),
    logStatement(c.env, u.email, "note.added", id, id),
  ]);
  return c.json({ ok: true }, 201);
});

// Phone screen: HR's notes from the first call (replaces the old "Candidate Details" sheet).
const screenSchema = z.object({
  expected_salary: z.number().int().min(0).max(100000).nullable().default(null),
  start_when: z.string().trim().max(60).default(""),
  reason_leaving: z.string().trim().max(2000).default(""),
  their_questions: z.string().trim().max(2000).default(""),
  result: z.enum(["", "pass", "hold", "fail"]).default(""),
  summary: z.string().trim().max(2000).default(""),
});

app.put("/api/admin/applications/:id/screen", async (c) => {
  const u = me(c);
  requireRole(u, ["admin"]);
  const data = await body(c, screenSchema);
  const id = c.req.param("id");
  await loadApplication(c.env, id);
  const screen = { ...data, by: u.name, at: now() };
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE applications SET screen_json=?, updated_at=?, updated_by=? WHERE id=?").bind(JSON.stringify(screen), now(), u.email, id),
    logStatement(c.env, u.email, "screen.saved", id, id, { result: data.result }),
  ]);
  return c.json({ screen });
});

app.get("/api/admin/applications/:id/resume", async (c) => {
  const id = c.req.param("id");
  await assertCanReadApplication(c.env, me(c), id);
  const a = await loadApplication(c.env, id);
  if (!a.resume_key) throw new Problem(404, "RESUME_IS_LINK", "Open the Google Drive resume link in a new tab.");
  const obj = await c.env.RESUMES.get(a.resume_key);
  if (!obj) throw new Problem(404, "RESUME_MISSING", "Resume file not found.");
  const inline = a.resume_type === "application/pdf" && c.req.query("download") !== "1";
  return new Response(obj.body, {
    headers: {
      "Content-Type": a.resume_type,
      "Content-Disposition": `${inline ? "inline" : "attachment"}; ${contentDispositionName(a.resume_filename)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "SAMEORIGIN",
    },
  });
});

app.get("/api/admin/applications/:id/portfolio", async (c) => {
  const id = c.req.param("id");
  await assertCanReadApplication(c.env, me(c), id);
  const a = await loadApplication(c.env, id);
  if (!a.portfolio_key) throw new Problem(404, "PORTFOLIO_IS_LINK", "This portfolio is a link, not a file.");
  const obj = await c.env.RESUMES.get(a.portfolio_key);
  if (!obj) throw new Problem(404, "PORTFOLIO_MISSING", "Portfolio file not found.");
  const inline = a.portfolio_type === "application/pdf" && c.req.query("download") !== "1";
  return new Response(obj.body, {
    headers: {
      "Content-Type": a.portfolio_type,
      "Content-Disposition": `${inline ? "inline" : "attachment"}; ${contentDispositionName(a.portfolio_filename || "portfolio")}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "SAMEORIGIN",
    },
  });
});

app.patch("/api/admin/candidates/:id", async (c) => {
  const u = me(c);
  requireRole(u, ["admin"]);
  const data = await body(c, z.object({ whatsapp_opt_out: z.boolean().optional(), email_opt_out: z.boolean().optional() }));
  const id = c.req.param("id");
  if (data.whatsapp_opt_out === undefined && data.email_opt_out === undefined) throw new Problem(400, "VALIDATION", "Nothing to change.");
  const r = await c.env.DB.prepare(
    "UPDATE candidates SET whatsapp_opt_out=COALESCE(?, whatsapp_opt_out), email_opt_out=COALESCE(?, email_opt_out), updated_at=? WHERE id=?",
  )
    .bind(data.whatsapp_opt_out === undefined ? null : data.whatsapp_opt_out ? 1 : 0, data.email_opt_out === undefined ? null : data.email_opt_out ? 1 : 0, now(), id)
    .run();
  if (!r.meta.changes) throw new Problem(404, "NOT_FOUND", "Candidate not found.");
  if (data.whatsapp_opt_out !== undefined) await logStatement(c.env, u.email, "candidate.whatsapp_opt_out", id, null, { value: data.whatsapp_opt_out }).run();
  if (data.email_opt_out !== undefined) await logStatement(c.env, u.email, "candidate.email_opt_out", id, null, { value: data.email_opt_out }).run();
  return c.json({ ok: true });
});

app.delete("/api/admin/candidates/:id", async (c) => {
  const u = me(c);
  requireRole(u, ["admin"]);
  const id = c.req.param("id");
  const force = c.req.query("force") === "1";
  const cand = await c.env.DB.prepare("SELECT id FROM candidates WHERE id=?").bind(id).first();
  if (!cand) throw new Problem(404, "NOT_FOUND", "Candidate not found.");
  const { results: apps } = await c.env.DB.prepare("SELECT id, resume_key, portfolio_key FROM applications WHERE candidate_id=?")
    .bind(id)
    .all<{ id: string; resume_key: string; portfolio_key: string }>();
  const appIds = apps.map((a) => a.id);
  const marks = appIds.map(() => "?").join(",") || "''";
  const { results: interviews } = await c.env.DB.prepare(
    `SELECT * FROM interviews WHERE application_id IN (${marks}) AND (status!='cancelled' OR sync_status!='synced')`,
  )
    .bind(...appIds)
    .all<Interview>();
  const failures: string[] = [];
  for (const i of interviews) {
    try {
      await cancelEvent(c.env, i);
    } catch (e) {
      failures.push(e instanceof CalendarError ? e.code : "UNKNOWN");
    }
    // The candidate's own invitation too (best effort; it carries no interviewer details).
    await cancelCandidateEvent(c.env, i).catch(() => undefined);
  }
  if (failures.length && !force)
    throw new Problem(502, "CALENDAR_CANCEL_FAILED", `Calendar events that could not be cancelled: ${failures.length}. Try again later, or select Delete anyway and remove those events in Google Calendar yourself.`, {
      failures,
    });
  const allIv = (
    await c.env.DB.prepare(`SELECT id FROM interviews WHERE application_id IN (${marks})`).bind(...appIds).all<{ id: string }>()
  ).results.map((x) => x.id);
  const allIvMarks = allIv.map(() => "?").join(",") || "''";
  const uploads = (
    await c.env.DB.prepare(`SELECT upload_key FROM interview_recordings WHERE upload_key!='' AND interview_id IN (${allIvMarks})`).bind(...allIv).all<{ upload_key: string }>()
  ).results.map((x) => x.upload_key);
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM interview_feedback WHERE interview_id IN (${allIvMarks})`).bind(...allIv),
    c.env.DB.prepare(`DELETE FROM interview_recordings WHERE interview_id IN (${allIvMarks})`).bind(...allIv),
    c.env.DB.prepare(`DELETE FROM interview_interviewers WHERE interview_id IN (${allIvMarks})`).bind(...allIv),
    c.env.DB.prepare(`DELETE FROM whatsapp_log WHERE application_id IN (${marks})`).bind(...appIds),
    c.env.DB.prepare(`DELETE FROM messages WHERE application_id IN (${marks})`).bind(...appIds),
    c.env.DB.prepare(`DELETE FROM whatsapp_inbox WHERE application_id IN (${marks})`).bind(...appIds),
    c.env.DB.prepare(`DELETE FROM booking_links WHERE application_id IN (${marks})`).bind(...appIds),
    c.env.DB.prepare(`DELETE FROM notes WHERE application_id IN (${marks})`).bind(...appIds),
    c.env.DB.prepare(`DELETE FROM interviews WHERE application_id IN (${marks})`).bind(...appIds),
    c.env.DB.prepare(`DELETE FROM activity_log WHERE application_id IN (${marks})`).bind(...appIds),
    c.env.DB.prepare(`DELETE FROM applications WHERE candidate_id=?`).bind(id),
    c.env.DB.prepare(`DELETE FROM candidates WHERE id=?`).bind(id),
    // No personal data in this record.
    logStatement(c.env, u.email, "candidate.deleted", "", null, {
      applications: appIds.length,
      interviews: allIv.length,
      calendar_cancel_failures: failures.length,
    }),
  ]);
  // Delete files only after the rows are gone, so a failed batch never leaves rows without resumes.
  // Files that fail to delete are retried by the daily job.
  await deleteFiles(c.env, [...uploads, ...apps.flatMap((a) => [a.resume_key, a.portfolio_key]).filter(Boolean)]);
  return c.json({ ok: true, deleted_applications: appIds.length, calendar_cancel_failures: failures.length });
});

// Interviews (worker/interviews.ts)

registerInterviewRoutes(app, body);

// Team and access requests (worker/team.ts)

registerTeamRoutes(app, body);

// Settings, Google, backup

app.get("/api/admin/settings", async (c) => {
  requireRole(me(c), ["admin"]);
  const google = await c.env.DB.prepare("SELECT updated_at FROM integrations WHERE key='google_refresh_token'").first<{ updated_at: number }>();
  const backup = await getSetting(c.env, "last_backup");
  return c.json({
    templates: await loadTemplates(c.env),
    default_templates: { en: DEFAULT_TEMPLATES, zh: DEFAULT_TEMPLATES_ZH },
    careers: await careerSettings(c.env),
    google: { configured: calendarConfigured(c.env), connected_at: google?.updated_at || null, email: (await getSetting(c.env, "google_email")) || "", calendar_id: c.env.GOOGLE_CALENDAR_ID || "" },
    backup: backup ? JSON.parse(backup) : null,
    sheet_sync: await sheetSyncStatus(c.env),
    emails: await emailStatus(c.env),
    whatsapp: await waStatus(c.env),
    booking: await bookingStatus(c.env),
    recordings: {
      gemini: Boolean(c.env.GEMINI_API_KEY),
      // Without Gemini, Meet's own transcript is summarised by the normal AI provider (OpenRouter / OpenAI).
      model: c.env.GEMINI_API_KEY ? geminiModel(c.env) : aiModel(c.env),
      google_ready: ((await getSetting(c.env, "google_scopes")) || "").includes("drive.meet.readonly"),
    },
    ai: { configured: aiConfigured(c.env), provider: aiProvider(c.env), model: aiModel(c.env), ...(await aiUsage(c.env)) },
    readiness: {
      access: Boolean(c.env.ACCESS_TEAM_DOMAIN && c.env.ACCESS_AUD) || isLocal(c.env),
      turnstile: Boolean(c.env.TURNSTILE_SITE_KEY && c.env.TURNSTILE_SECRET),
      encryption: Boolean(c.env.TOKEN_ENCRYPTION_KEY && c.env.TOKEN_ENCRYPTION_KEY.length >= 32),
      google_configured: calendarConfigured(c.env),
      google_connected: Boolean(google),
    },
    origins: { public: c.env.PUBLIC_ORIGIN, admin: c.env.ADMIN_ORIGIN },
    phone_script: (await getSetting(c.env, "phone_script")) || "",
  });
});

app.put("/api/admin/settings/phone-script", async (c) => {
  const u = me(c);
  requireRole(u, ["admin"]);
  const { script } = await body(c, z.object({ script: z.string().max(30000) }));
  await putSetting(c.env, "phone_script", script.trim());
  await logStatement(c.env, u.email, "settings.phone_script", "", null).run();
  return c.json({ phone_script: script.trim() });
});

app.put("/api/admin/settings/templates", async (c) => {
  const u = me(c);
  requireRole(u, ["admin"]);
  const one = z.object(Object.fromEntries(TEMPLATE_KEYS.map((k) => [k, z.string().max(2000)])) as Record<TemplateKey, z.ZodString>);
  const data = await body(c, z.object({ en: one, zh: one }));
  await c.env.DB.batch([
    ...(["en", "zh"] as const).flatMap((lang) =>
      TEMPLATE_KEYS.map((k) =>
        c.env.DB.prepare("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(
          lang === "en" ? `wa_template_${k}` : `wa_template_zh_${k}`,
          data[lang][k].trim(),
        ),
      ),
    ),
    logStatement(c.env, u.email, "settings.templates", "", null),
  ]);
  return c.json({ templates: await loadTemplates(c.env) });
});

app.get("/api/admin/google/connect", async (c) => {
  const u = me(c);
  requireRole(u, ["admin"]);
  if (!calendarConfigured(c.env)) throw new Problem(503, "GOOGLE_NOT_CONFIGURED", "Google Calendar setup is incomplete. Check the client ID, client secret, calendar ID and encryption key.");
  const state = uid();
  await c.env.DB.prepare("INSERT INTO oauth_states(hash,actor,expires_at) VALUES (?,?,?)").bind(await sha256(state), u.email, now() + 600000).run();
  return c.redirect(googleAuthUrl(c.env, state));
});

app.get("/api/admin/google/callback", async (c) => {
  const u = me(c);
  requireRole(u, ["admin"]);
  const state = c.req.query("state") || "";
  const row = await c.env.DB.prepare("DELETE FROM oauth_states WHERE hash=? AND actor=? AND expires_at>? RETURNING hash")
    .bind(await sha256(state), u.email, now())
    .first();
  if (!row || !c.req.query("code")) {
    // Cancelled or expired sign-in: send the message back to the card that started it.
    const reason = encodeURIComponent(c.req.query("error") || (row ? "CANCELLED" : "EXPIRED"));
    return c.redirect(state.startsWith("gmail:") ? `/admin/settings?gmail=failed&reason=${reason}` : `/admin/settings?google=failed&reason=${reason}`);
  }
  if (state.startsWith("gmail:")) {
    // Connecting the HR mailbox for candidate emails (see worker/gmail.ts).
    try {
      const { refreshToken, email } = await exchangeGmailCode(c.env, c.req.query("code")!);
      if (email !== emailFrom(c.env)) {
        await revokeToken(refreshToken);
        return c.redirect(`/admin/settings?gmail=wrong&as=${encodeURIComponent(email)}`);
      }
      await c.env.DB.batch([
        c.env.DB.prepare(
          "INSERT INTO integrations(key,encrypted_value,updated_at) VALUES ('gmail_refresh_token',?,?) ON CONFLICT(key) DO UPDATE SET encrypted_value=excluded.encrypted_value, updated_at=excluded.updated_at",
        ).bind(await encrypt(c.env, refreshToken), now()),
        c.env.DB.prepare("INSERT INTO settings(key,value) VALUES ('gmail_email',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(email),
        logStatement(c.env, u.email, "gmail.connected", "", null, { email }),
      ]);
    } catch (e) {
      const code = e instanceof Problem ? e.code : "OAUTH_FAILED";
      return c.redirect(`/admin/settings?gmail=failed&reason=${encodeURIComponent(code)}`);
    }
    return c.redirect("/admin/settings?gmail=connected");
  }
  try {
    const { refresh, scope, email } = await exchangeCode(c.env, c.req.query("code")!);
    await c.env.DB.batch([
      c.env.DB.prepare(
        "INSERT INTO integrations(key,encrypted_value,updated_at) VALUES ('google_refresh_token',?,?) ON CONFLICT(key) DO UPDATE SET encrypted_value=excluded.encrypted_value, updated_at=excluded.updated_at",
      ).bind(await encrypt(c.env, refresh), now()),
      // Remembered so Settings can tell when a reconnect is needed for new features (free/busy for F4).
      c.env.DB.prepare("INSERT INTO settings(key,value) VALUES ('google_scopes',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(scope),
      c.env.DB.prepare("INSERT INTO settings(key,value) VALUES ('google_email',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(email),
      logStatement(c.env, u.email, "google.connected", "", null, email ? { email } : undefined),
    ]);
  } catch (e) {
    const code = e instanceof Problem ? e.code : "OAUTH_FAILED";
    return c.redirect(`/admin/settings?google=failed&reason=${encodeURIComponent(code)}`);
  }
  return c.redirect("/admin/settings?google=connected");
});

app.post("/api/admin/settings/recordings/test", async (c) => {
  const u = me(c);
  requireRole(u, ["admin"]);
  if (!c.env.GEMINI_API_KEY) throw new Problem(409, "GEMINI_NOT_CONFIGURED", "Add the GEMINI_API_KEY secret first.");
  try {
    const result = await testGemini(c.env);
    await logStatement(c.env, u.email, "recording.gemini_test", "", null, result).run();
    return c.json(result);
  } catch (e) {
    throw new Problem(502, e instanceof MeetError ? e.code : "GEMINI_ERROR", e instanceof MeetError ? e.message : "Gemini did not answer.");
  }
});

app.post("/api/admin/google/disconnect", async (c) => {
  const u = me(c);
  requireRole(u, ["admin"]);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM integrations WHERE key='google_refresh_token'"),
    c.env.DB.prepare("DELETE FROM settings WHERE key IN ('google_email','google_scopes')"),
    logStatement(c.env, u.email, "google.disconnected", "", null),
  ]);
  return c.json({ ok: true });
});

app.post("/api/admin/backup/run", async (c) => {
  requireRole(me(c), ["admin"]);
  return c.json({ backup: await runBackupSafely(c.env) });
});

async function runBackupSafely(env: Env) {
  try {
    return await runBackup(env);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("Backup failed", message);
    await putSetting(env, "last_backup", JSON.stringify({ ok: false, finished_at: now(), error: message.slice(0, 300) }));
    await notifyOps(env, "Daily backup failed", message.slice(0, 300));
    throw new Problem(500, "BACKUP_FAILED", "Backup failed. Please try again later.");
  }
}

app.put("/api/admin/settings/ai", async (c) => {
  const u = me(c);
  requireRole(u, ["admin"]);
  const { monthly_limit } = await body(c, z.object({ monthly_limit: z.number().int().min(0).max(100000) }));
  await putSetting(c.env, "ai_monthly_limit", String(monthly_limit));
  await logStatement(c.env, u.email, "settings.ai_limit", "", null, { monthly_limit }).run();
  return c.json({ ai: { configured: aiConfigured(c.env), provider: aiProvider(c.env), model: aiModel(c.env), ...(await aiUsage(c.env)) } });
});

// Editors can see whether the AI helpers are available (no usage numbers).
app.get("/api/admin/ai/status", (c) => {
  requireRole(me(c), ["admin", "hod"]);
  return c.json({ configured: aiConfigured(c.env), default_limit: DEFAULT_AI_MONTHLY_LIMIT });
});

app.post("/api/admin/sheet-sync/run", async (c) => {
  const u = me(c);
  requireRole(u, ["admin"]);
  const result = await syncToSheetSafely(c.env);
  await logStatement(c.env, u.email, "sheet.synced", "", null, result.ok ? { rows: result.rows } : { error: result.code }).run();
  return c.json({ sheet_sync: await sheetSyncStatus(c.env) });
});

app.all("/api/*", () => {
  throw new Problem(404, "NOT_FOUND", "Not found.");
});

// Must match the 10-minute entry in wrangler.jsonc "triggers.crons" (emails + Sheet). Any other trigger runs the daily jobs.
// Must match "triggers.crons" in wrangler.jsonc.
const SHEET_CRON = "*/10 * * * *";
const DAILY_CRON = "0 18 * * *";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api" || pathname.startsWith("/api/")) return app.fetch(request, env, ctx);
    return handlePage(request, env);
  },
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    if (event.cron === SHEET_CRON) {
      // Every 10 minutes: send due candidate emails, then copy changes to the Google Sheet.
      ctx.waitUntil(processDueEmails(env).then(() => undefined, (e) => console.error("Email sender failed", String(e))));
      ctx.waitUntil(processRecordings(env).then(() => undefined, (e) => console.error("Recording pipeline failed", String(e))));
      ctx.waitUntil(syncToSheetIfChanged(env).then(() => undefined, (e) => console.error("Sheet sync failed", String(e))));
      return;
    }
    if (event.cron !== DAILY_CRON) {
      console.error("Unknown cron trigger, ignored", event.cron);
      return;
    }
    ctx.waitUntil(
      (async () => {
        await closeExpiredJobs(env).catch((e) => console.error("Auto-close failed", String(e)));
        await runBackupSafely(env).catch(() => undefined);
        await retryPendingDeletes(env).catch((e) => console.error("File delete retry failed", String(e)));
        await env.DB.prepare("DELETE FROM rate_limits WHERE expires_at<?").bind(now()).run();
        await env.DB.prepare("DELETE FROM oauth_states WHERE expires_at<?").bind(now()).run();
      })(),
    );
  },
} satisfies ExportedHandler<Env>;

