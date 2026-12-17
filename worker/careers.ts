import type { Context, Hono } from "hono";
import { z } from "zod";
import { requireRole } from "./auth";
import { Problem, getSetting, logStatement, now, putSetting, slugify, uid } from "./lib";
import type { Env, Job, Staff } from "./types";
import {

  MAX_ITEMS,
  MAX_ITEM_LENGTH,
  RESERVED_SLUGS,
  WORK_ARRANGEMENTS,
  cleanItems,
  localize,
  normalizeContent,
  openingProblems,
  parseContent,
  type JobContent,
  type Lang,
} from "../shared/jobs";
import { EMPLOYMENT_TYPES, jobTypes, normalizeQuestions, parseQuestions, typeSetProblem } from "../shared/form";
import { TZ_OFFSET_MS } from "../shared/brand";

type App = { Bindings: Env; Variables: { user: Staff } };
type C = Context<App>;
type BodyFn = <T extends z.ZodTypeAny>(c: C, schema: T) => Promise<z.infer<T>>;

export const TALENT_POOL_ID = "talent-pool";

export const DEFAULT_DEPARTMENTS = ["Marketing", "Sales", "Operations", "Education", "HR & Admin", "Finance"];

/** Today's date in local time as YYYY-MM-DD. */
export function malaysiaToday(t = now()) {
  return new Date(t + TZ_OFFSET_MS).toISOString().slice(0, 10);
}

export function isPastClosing(job: Pick<Job, "closing_date">, t = now()) {
  return Boolean(job.closing_date) && job.closing_date < malaysiaToday(t);
}

export function isAccepting(job: Job, t = now()) {
  return job.status === "open" && !isPastClosing(job, t);
}

export async function careerSettings(env: Env) {
  const deps = await getSetting(env, "departments");
  const benefits = await getSetting(env, "default_benefits");
  let departments = DEFAULT_DEPARTMENTS;
  let defaultBenefits: Record<Lang, string[]> = { zh: [], en: [] };
  try {
    if (deps) departments = (JSON.parse(deps) as string[]).filter((x) => typeof x === "string" && x.trim());
  } catch {
    /* keep default */
  }
  try {
    if (benefits) {
      const b = JSON.parse(benefits);
      defaultBenefits = { zh: cleanItems(b.zh), en: cleanItems(b.en) };
    }
  } catch {
    /* keep empty */
  }
  return { departments, defaultBenefits };
}

export function langOf(v: string | undefined | null): Lang {
  return v === "en" ? "en" : "zh";
}

/** What a candidate sees for one job, in one language. */
export function publicJob(job: Job, lang: Lang, defaultBenefits: Record<Lang, string[]>, full: boolean) {
  const content = parseContent(job.content_json, job.description, job.requirements);
  const loc = localize(content, lang, job.use_default_benefits ? defaultBenefits : undefined);
  const base = {
    slug: job.slug,
    kind: job.kind,
    title: lang === "en" ? job.title_en || job.title : job.title,
    department: job.department,
    location: job.location,
    employment_type: job.employment_type,
    employment_types: jobTypes(job),
    work_arrangement: job.work_arrangement,
    salary: job.show_salary && (job.salary_min || job.salary_max) ? { min: job.salary_min, max: job.salary_max } : null,
    closing_date: job.closing_date || null,
    pinned: Boolean(job.pinned),
    opened_at: job.opened_at,
    summary: loc.summary,
    accepting: isAccepting(job),
  };
  if (!full) return base;
  return {
    ...base,
    responsibilities: loc.responsibilities,
    requirements: loc.requirements,
    nice_to_have: loc.nice_to_have,
    benefits: loc.benefits,
    fell_back: loc.fellBack,
    no_english: lang === "en" && loc.noEnglish && !job.title_en,
    questions: parseQuestions(job.questions_json),
  };
}

export async function closeExpiredJobs(env: Env, t = now()) {
  const r = await env.DB.prepare(
    "UPDATE jobs SET status='closed', updated_at=? WHERE status='open' AND kind='job' AND closing_date!='' AND closing_date<?",
  )
    .bind(t, malaysiaToday(t))
    .run();
  return r.meta.changes || 0;
}

const listSchema = z.array(z.string().max(MAX_ITEM_LENGTH)).max(MAX_ITEMS);
const contentSchema = z
  .object({
    summary: z.object({ zh: z.string().max(600), en: z.string().max(600) }).partial(),
    responsibilities: z.object({ zh: listSchema, en: listSchema }).partial(),
    requirements: z.object({ zh: listSchema, en: listSchema }).partial(),
    nice_to_have: z.object({ zh: listSchema, en: listSchema }).partial(),
    benefits: z.object({ zh: listSchema, en: listSchema }).partial(),
  })
  .partial();

const slugSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and hyphens only")
  .max(60)
  .refine((s) => !RESERVED_SLUGS.has(s), "This URL code is reserved. Choose another one");

const jobSchema = z.object({
  title: z.string().trim().min(2).max(120),
  title_en: z.string().trim().max(120).default(""),
  department: z.string().trim().max(80).default(""),
  location: z.string().trim().max(200).default(""),
  employment_type: z.enum(EMPLOYMENT_TYPES).default("full_time"),
  employment_types: z.array(z.enum(EMPLOYMENT_TYPES)).max(4).optional(),
  questions: z.array(z.unknown()).max(10).optional(),
  work_arrangement: z.enum(WORK_ARRANGEMENTS).default("onsite"),
  salary_min: z.number().int().min(0).max(1000000).nullable().default(null),
  salary_max: z.number().int().min(0).max(1000000).nullable().default(null),
  show_salary: z.boolean().default(false),
  closing_date: z
    .string()
    .regex(/^(\d{4}-\d{2}-\d{2})?$/, "Use the date format YYYY-MM-DD")
    .default(""),
  pinned: z.boolean().default(false),
  content: contentSchema.default({}),
  use_default_benefits: z.boolean().default(true),
  status: z.enum(["draft", "open", "closed"]).default("draft"),
  slug: slugSchema.optional(),
  /** HOD who gets a hidden copy of this job's candidate emails. */
  hod_staff_id: z.string().max(64).nullable().optional(),
});

/** Checks the HOD choice: an active HOD or Admin, or none. */
/** Checked before a job is saved, so a wrong HOD never leaves a half-saved job. */
async function checkJobHod(env: Env, staffId: string | null | undefined) {
  if (!staffId) return;
  const ok = await env.DB.prepare("SELECT 1 FROM staff WHERE id=? AND active=1 AND role IN ('hod','admin')").bind(staffId).first();
  if (!ok) throw new Problem(400, "INVALID_HOD", "Choose an active HOD or Admin / HR team member.", { fields: ["hod_staff_id"] });
}

async function setJobHod(env: Env, jobId: string, staffId: string | null | undefined) {
  if (staffId === undefined) return;
  await checkJobHod(env, staffId);
  await env.DB.prepare("UPDATE jobs SET hod_staff_id=? WHERE id=?").bind(staffId || null, jobId).run();
}

function adminJob(job: Job) {
  return {
    ...job,
    content: parseContent(job.content_json, job.description, job.requirements),
    content_json: undefined,
    employment_types: jobTypes(job),
    questions: parseQuestions(job.questions_json),
    questions_json: undefined,
  };
}

/** The types a save asks for: the new list when sent, else the single legacy field. */
function typesFrom(list: string[] | undefined, single: string | undefined, fallback: string[]) {
  const types = list ? EMPLOYMENT_TYPES.filter((t) => list.includes(t)) : single ? [single as (typeof EMPLOYMENT_TYPES)[number]] : fallback;
  const problem = typeSetProblem(types);
  if (problem) throw new Problem(400, "VALIDATION", problem, { fields: ["employment_types"] });
  return types;
}

async function loadJob(env: Env, id: string) {
  const job = await env.DB.prepare("SELECT * FROM jobs WHERE id=?").bind(id).first<Job>();
  if (!job) throw new Problem(404, "NOT_FOUND", "Job not found.");
  return job;
}

async function uniqueSlug(env: Env, wanted: string, exceptId = "") {
  let base = wanted;
  if (RESERVED_SLUGS.has(base)) base = `${base}-job`;
  let slug = base;
  for (let n = 2; await env.DB.prepare("SELECT 1 FROM jobs WHERE slug=? AND id!=?").bind(slug, exceptId).first(); n++) slug = `${base}-${n}`;
  return slug;
}

function assertSalary(min: number | null, max: number | null) {
  if (min != null && max != null && min > max) throw new Problem(400, "VALIDATION", "The minimum monthly salary cannot exceed the maximum.", { fields: ["salary_min"] });
}

function assertNotExpired(closingDate: string) {
  if (closingDate && closingDate < malaysiaToday())
    throw new Problem(400, "PAST_CLOSING", "The closing date has passed. Change or clear it before opening the job.", { fields: ["closing_date"] });
}

function assertOpenable(title: string, content: JobContent) {
  const missing = openingProblems(title, content);
  if (missing.length) throw new Problem(400, "INCOMPLETE", `Complete these fields before opening the job: ${missing.join(", ")}`, { missing });
}

export function registerCareerRoutes(app: Hono<App>, body: BodyFn) {
  const me = (c: C) => c.get("user");

  // ---------------- Public

  app.get("/api/public/jobs", async (c) => {
    const lang = langOf(c.req.query("lang"));
    const { defaultBenefits, departments } = await careerSettings(c.env);
    const { results } = await c.env.DB.prepare("SELECT * FROM jobs WHERE status='open' ORDER BY pinned DESC, COALESCE(opened_at, updated_at) DESC").all<Job>();
    const open = results.filter((j) => isAccepting(j));
    const pool = open.find((j) => j.kind === "talent_pool");
    return c.json({
      jobs: open.filter((j) => j.kind === "job").map((j) => publicJob(j, lang, defaultBenefits, false)),
      talent_pool: pool ? publicJob(pool, lang, defaultBenefits, false) : null,
      departments,
    });
  });

  app.get("/api/public/jobs/:slug", async (c) => {
    const lang = langOf(c.req.query("lang"));
    const job = await c.env.DB.prepare("SELECT * FROM jobs WHERE slug=? AND status!='draft'").bind(c.req.param("slug")).first<Job>();
    if (!job) throw new Problem(404, "JOB_NOT_FOUND", lang === "en" ? "This position could not be found." : "找不到这个岗位。");
    const { defaultBenefits, departments } = await careerSettings(c.env);
    return c.json({ job: publicJob(job, lang, defaultBenefits, true), departments });
  });

  // ---------------- Admin: jobs

  app.get("/api/admin/careers", async (c) => {
    requireRole(me(c), ["admin", "hod"]);
    return c.json(await careerSettings(c.env));
  });

  app.get("/api/admin/jobs", async (c) => {
    requireRole(me(c), ["admin", "hod"]);
    const { results } = await c.env.DB.prepare(
      `SELECT j.*, (SELECT COUNT(*) FROM applications a WHERE a.job_id=j.id) AS application_count
       FROM jobs j ORDER BY CASE j.kind WHEN 'talent_pool' THEN 1 ELSE 0 END,
         CASE j.status WHEN 'open' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, j.pinned DESC, j.updated_at DESC`,
    ).all<Job & { application_count: number }>();
    return c.json({
      jobs: results.map((j) => ({ ...adminJob(j), past_closing: isPastClosing(j) })),
      public_origin: c.env.PUBLIC_ORIGIN.replace(/\/$/, ""),
    });
  });

  app.get("/api/admin/jobs/:id", async (c) => {
    requireRole(me(c), ["admin", "hod"]);
    const job = await loadJob(c.env, c.req.param("id"));
    let talentPoolMatches = 0;
    if (job.department && job.kind === "job") {
      const { results } = await c.env.DB.prepare(
        "SELECT interests FROM applications WHERE job_id=? AND status NOT IN ('rejected','withdrawn','hired')",
      )
        .bind(TALENT_POOL_ID)
        .all<{ interests: string }>();
      talentPoolMatches = results.filter((r) => {
        try {
          return (JSON.parse(r.interests || "{}").departments || []).includes(job.department);
        } catch {
          return false;
        }
      }).length;
    }
    return c.json({ job: adminJob(job), talent_pool_matches: talentPoolMatches });
  });

  app.post("/api/admin/jobs", async (c) => {
    const u = me(c);
    requireRole(u, ["admin", "hod"]);
    const data = await body(c, jobSchema);
    const content = normalizeContent(data.content);
    assertSalary(data.salary_min, data.salary_max);
    if (data.status === "open") {
      assertOpenable(data.title, content);
      assertNotExpired(data.closing_date);
    }
    const types = typesFrom(data.employment_types, data.employment_type, ["full_time"]);
    const questions = normalizeQuestions(data.questions || []);
    await checkJobHod(c.env, data.hod_staff_id);
    const slug = await uniqueSlug(c.env, data.slug || slugify(data.title_en || data.title));
    const id = uid();
    const t = now();
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO jobs(id,slug,title,title_en,department,location,employment_type,employment_types,questions_json,work_arrangement,salary_min,salary_max,show_salary,
           closing_date,pinned,content_json,use_default_benefits,status,kind,opened_at,description,requirements,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'job',?,'','',?,?)`,
      ).bind(
        id, slug, data.title, data.title_en, data.department, data.location, types[0], types.join(","), JSON.stringify(questions), data.work_arrangement,
        data.salary_min, data.salary_max, data.show_salary ? 1 : 0, data.closing_date, data.pinned ? 1 : 0,
        JSON.stringify(content), data.use_default_benefits ? 1 : 0, data.status, data.status === "open" ? t : null, t, t,
      ),
      logStatement(c.env, u.email, "job.created", id, null, { status: data.status }),
    ]);
    await setJobHod(c.env, id, data.hod_staff_id);
    return c.json({ job: adminJob(await loadJob(c.env, id)) }, 201);
  });

  app.patch("/api/admin/jobs/:id", async (c) => {
    const u = me(c);
    requireRole(u, ["admin", "hod"]);
    const job = await loadJob(c.env, c.req.param("id"));
    const parsed = await body(c, jobSchema.partial());
    // Zod fills in defaults for missing keys; only apply fields the client actually sent.
    const sent = new Set(Object.keys(((await c.req.json().catch(() => ({}))) || {}) as object));
    const data = Object.fromEntries(Object.entries(parsed).filter(([k]) => sent.has(k))) as typeof parsed;
    if (job.kind === "job") await checkJobHod(c.env, data.hod_staff_id);
    if (job.kind === "talent_pool") {
      // Only the wording and open/closed can change; it never becomes a normal job.
      if (data.slug && data.slug !== job.slug) throw new Problem(400, "TALENT_POOL", "The talent pool link cannot be changed.");
      if (data.status === "draft") throw new Problem(400, "TALENT_POOL", "The talent pool can only be open or closed.");
    }
    const current = parseContent(job.content_json, job.description, job.requirements);
    const content = data.content
      ? normalizeContent(
          Object.fromEntries(
            Object.entries(current).map(([k, v]) => [k, { ...(v as object), ...((data.content as Record<string, object>)[k] || {}) }]),
          ),
        )
      : current;
    const next = {
      title: data.title ?? job.title,
      title_en: data.title_en ?? job.title_en,
      department: data.department ?? job.department,
      location: data.location ?? job.location,
      work_arrangement: data.work_arrangement ?? job.work_arrangement,
      salary_min: data.salary_min !== undefined ? data.salary_min : job.salary_min,
      salary_max: data.salary_max !== undefined ? data.salary_max : job.salary_max,
      show_salary: data.show_salary !== undefined ? (data.show_salary ? 1 : 0) : job.show_salary,
      closing_date: data.closing_date ?? job.closing_date,
      pinned: data.pinned !== undefined ? (data.pinned ? 1 : 0) : job.pinned,
      use_default_benefits: data.use_default_benefits !== undefined ? (data.use_default_benefits ? 1 : 0) : job.use_default_benefits,
      status: data.status ?? job.status,
      slug: data.slug ?? job.slug,
    };
    const types =
      data.employment_types || data.employment_type ? typesFrom(data.employment_types, data.employment_type, jobTypes(job)) : jobTypes(job);
    const questions = data.questions ? normalizeQuestions(data.questions) : parseQuestions(job.questions_json);
    assertSalary(next.salary_min, next.salary_max);
    if (next.status === "open" && job.kind === "job") {
      assertOpenable(next.title, content);
      assertNotExpired(next.closing_date);
    }
    if (next.slug !== job.slug && (await c.env.DB.prepare("SELECT 1 FROM jobs WHERE slug=? AND id!=?").bind(next.slug, job.id).first()))
      throw new Problem(409, "SLUG_TAKEN", "Another job already uses this URL code.");
    const t = now();
    const openedAt = next.status === "open" && job.status !== "open" ? t : job.opened_at;
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE jobs SET slug=?,title=?,title_en=?,department=?,location=?,employment_type=?,employment_types=?,questions_json=?,work_arrangement=?,salary_min=?,salary_max=?,
           show_salary=?,closing_date=?,pinned=?,content_json=?,use_default_benefits=?,status=?,opened_at=?,updated_at=? WHERE id=?`,
      ).bind(
        next.slug, next.title, next.title_en, next.department, next.location, types[0], types.join(","), JSON.stringify(questions), next.work_arrangement,
        next.salary_min, next.salary_max, next.show_salary, next.closing_date, next.pinned, JSON.stringify(content),
        next.use_default_benefits, next.status, openedAt, t, job.id,
      ),
      logStatement(c.env, u.email, "job.updated", job.id, null, data.status && data.status !== job.status ? { status: [job.status, data.status] } : {}),
    ]);
    if (job.kind === "job") await setJobHod(c.env, job.id, data.hod_staff_id);
    return c.json({ job: adminJob(await loadJob(c.env, job.id)) });
  });

  app.post("/api/admin/jobs/:id/duplicate", async (c) => {
    const u = me(c);
    requireRole(u, ["admin", "hod"]);
    const job = await loadJob(c.env, c.req.param("id"));
    if (job.kind !== "job") throw new Problem(400, "TALENT_POOL", "The talent pool cannot be copied.");
    const id = uid();
    const t = now();
    const slug = await uniqueSlug(c.env, `${job.slug}-copy`);
    const content = parseContent(job.content_json, job.description, job.requirements);
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO jobs(id,slug,title,title_en,department,location,employment_type,employment_types,questions_json,work_arrangement,salary_min,salary_max,show_salary,
           closing_date,pinned,content_json,use_default_benefits,status,kind,opened_at,description,requirements,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'',0,?,?,'draft','job',NULL,'','',?,?)`,
      ).bind(
        id, slug, `${job.title}（副本）`, job.title_en ? `${job.title_en} (copy)` : "", job.department, job.location, job.employment_type,
        jobTypes(job).join(","), job.questions_json || "",
        job.work_arrangement, job.salary_min, job.salary_max, job.show_salary, JSON.stringify(content), job.use_default_benefits, t, t,
      ),
      logStatement(c.env, u.email, "job.duplicated", id, null, { from: job.id }),
    ]);
    return c.json({ job: adminJob(await loadJob(c.env, id)) }, 201);
  });

  // Delete a job. Only when nobody has applied: applications must never lose their job.
  app.delete("/api/admin/jobs/:id", async (c) => {
    const u = me(c);
    requireRole(u, ["admin", "hod"]);
    const job = await loadJob(c.env, c.req.param("id"));
    if (job.kind !== "job") throw new Problem(400, "TALENT_POOL", "The talent pool cannot be deleted. You can close it.");
    const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM applications WHERE job_id=?").bind(job.id).first<{ n: number }>();
    if ((n?.n || 0) > 0)
      throw new Problem(409, "HAS_APPLICATIONS", `Applications for this job: ${n!.n}. Close the job to stop applications. To delete it, move all applications to another job first.`, { applications: n!.n });
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM jobs WHERE id=?").bind(job.id),
      logStatement(c.env, u.email, "job.deleted", job.id, null, { title: job.title, slug: job.slug }),
    ]);
    return c.json({ ok: true });
  });

  // ---------------- Admin: move a (talent pool) application to a job

  app.post("/api/admin/applications/:id/move", async (c) => {
    const u = me(c);
    requireRole(u, ["admin"]);
    const { job_id } = await body(c, z.object({ job_id: z.string().min(1) }));
    const a = await c.env.DB.prepare("SELECT id, job_id FROM applications WHERE id=?").bind(c.req.param("id")).first<{ id: string; job_id: string }>();
    if (!a) throw new Problem(404, "NOT_FOUND", "Application not found.");
    const target = await loadJob(c.env, job_id);
    if (target.kind !== "job") throw new Problem(400, "INVALID_TARGET", "Select a job outside the talent pool.");
    if (target.id === a.job_id) throw new Problem(400, "SAME_JOB", "This application is already under that job.");
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE applications SET job_id=?, moved_from_job_id=?, updated_at=?, updated_by=? WHERE id=?").bind(target.id, a.job_id, now(), u.email, a.id),
      logStatement(c.env, u.email, "application.moved", a.id, a.id, { from: a.job_id, to: target.id, to_title: target.title }),
    ]);
    return c.json({ ok: true });
  });

  // ---------------- Admin: careers settings

  app.put("/api/admin/settings/careers", async (c) => {
    const u = me(c);
    requireRole(u, ["admin"]);
    const data = await body(
      c,
      z.object({
        departments: z.array(z.string().trim().min(1).max(80)).max(30),
        default_benefits: z.object({ zh: listSchema, en: listSchema }),
      }),
    );
    const departments = [...new Set(data.departments)];
    await putSetting(c.env, "departments", JSON.stringify(departments));
    await putSetting(c.env, "default_benefits", JSON.stringify({ zh: cleanItems(data.default_benefits.zh), en: cleanItems(data.default_benefits.en) }));
    await logStatement(c.env, u.email, "settings.careers", "", null).run();
    return c.json(await careerSettings(c.env));
  });
}

