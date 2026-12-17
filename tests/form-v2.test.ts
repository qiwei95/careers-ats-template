import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applicationForm, harness, validDetails } from "./harness";
import { cell } from "../worker/exportCsv";

let h: ReturnType<typeof harness>;
beforeEach(() => {
  h = harness();
});
afterEach(() => h.close());

const ADMIN = "admin@example.test";
const HR = "hr@example.test";
const INT = "int@example.test";

const content = {
  summary: { zh: "简介", en: "" },
  responsibilities: { zh: ["做事"], en: [] },
  requirements: { zh: ["有心"], en: [] },
};

async function makeJob(json: Record<string, unknown>) {
  const r = await h.call("/api/admin/jobs", { method: "POST", user: HR, json: { title: "测试岗位", status: "open", content, ...json } });
  return r;
}
const apply = (overrides: Record<string, string | File | null> = {}) =>
  h.call("/api/public/applications", { method: "POST", body: applicationForm(overrides) });
const lastApp = () => h.sql.prepare("SELECT * FROM applications ORDER BY rowid DESC LIMIT 1").get() as any;
const fieldsOf = (r: any) => (r.data?.error?.fields || []) as string[];

describe("Job types", () => {
  it("saves several types, refuses internship mixed with others, and keeps old jobs working", async () => {
    const a = await makeJob({ employment_types: ["full_time", "part_time"] });
    expect(a.status).toBe(201);
    expect(a.data.job.employment_types).toEqual(["full_time", "part_time"]);
    expect(a.data.job.employment_type).toBe("full_time");
    const bad = await makeJob({ employment_types: ["internship", "full_time"] });
    expect(bad.status).toBe(400);
    expect((await makeJob({ employment_types: [] })).status).toBe(400);
    // A job saved the old way (one type) still reads back as a list.
    const old = await makeJob({ employment_type: "contract" });
    expect(old.data.job.employment_types).toEqual(["contract"]);
    const pub = await h.call(`/api/public/jobs/${a.data.job.slug}?lang=zh`);
    expect(pub.data.job.employment_types).toEqual(["full_time", "part_time"]);
    const pool = await h.call("/api/public/jobs/talent-pool?lang=zh");
    expect(pool.data.job.employment_types).toEqual(["full_time", "part_time"]);
  });

  it("asks which type when a job has several, with part-time questions only for part-time", async () => {
    const j = (await makeJob({ slug: "teacher", employment_types: ["full_time", "part_time"] })).data.job;
    const noTrack = await apply({ job_slug: j.slug });
    expect(noTrack.status).toBe(400);
    expect(fieldsOf(noTrack)).toContain("track");
    const pt = await apply({ job_slug: j.slug, details: JSON.stringify(validDetails({ track: "part_time" })) });
    expect(fieldsOf(pt)).toEqual(expect.arrayContaining(["pt_days", "pt_slots"]));
    const ok = await apply({
      job_slug: j.slug,
      details: JSON.stringify(validDetails({ track: "part_time", pt_days: "1-2", pt_slots: ["weekend", "bogus"], salary_hourly: "45", salary_monthly: 9000 })),
    });
    expect(ok.status).toBe(201);
    const d = JSON.parse(lastApp().details_json);
    expect(d.track).toBe("part_time");
    expect(d.pt_slots).toEqual(["weekend"]);
    expect(d.salary_hourly).toBe(45);
    expect(d.salary_monthly).toBeUndefined();
  });
});

describe("Application details", () => {
  it("lists every missing field, and needs a real reason to join", async () => {
    const r = await apply({ details: JSON.stringify({ why_join: "想加入" }) });
    expect(r.status).toBe(400);
    expect(fieldsOf(r)).toEqual(expect.arrayContaining(["age_range", "state", "area", "why_join", "heard_from", "employment_status", "start_when"]));
    expect((await apply({ details: JSON.stringify(validDetails({ salary_monthly: "abc" })) })).status).toBe(400);
  });

  it("keeps the referrer only when a friend referred them, and salary is optional", async () => {
    expect((await apply({ details: JSON.stringify(validDetails({ referred_by: "Ali" })) })).status).toBe(201);
    expect(JSON.parse(lastApp().details_json).referred_by).toBe("");
    expect(
      (await apply({ email: "b@example.test", details: JSON.stringify(validDetails({ heard_from: ["friend"], referred_by: "Ali", salary_monthly: "3,500" })) })).status,
    ).toBe(201);
    const d = JSON.parse(lastApp().details_json);
    expect(d.referred_by).toBe("Ali");
    expect(d.salary_monthly).toBe(3500);
  });

  it("internships ask for school and dates instead of work status", async () => {
    const j = (await makeJob({ slug: "intern", employment_types: ["internship"] })).data.job;
    const intern = { school: "UM", course: "Marketing", intern_start: "2027-01-05", intern_end: "2027-04-30", after_intern: "returning" };
    const base = validDetails({ employment_status: undefined, start_when: undefined });
    expect(fieldsOf(await apply({ job_slug: j.slug, details: JSON.stringify(base) }))).toEqual(
      expect.arrayContaining(["school", "course", "intern_start", "intern_end", "after_intern"]),
    );
    expect(fieldsOf(await apply({ job_slug: j.slug, details: JSON.stringify({ ...base, ...intern, intern_end: "2026-12-01" }) }))).toEqual(["intern_end"]);
    expect((await apply({ job_slug: j.slug, details: JSON.stringify({ ...base, ...intern }) })).status).toBe(201);
    expect(JSON.parse(lastApp().details_json).school).toBe("UM");
  });

  it("keeps only known ad parameters", async () => {
    const source = JSON.stringify({ utm_source: "fb", utm_campaign: "Bofu｜图文", utm_content: "x".repeat(500), evil: "<script>" });
    expect((await apply({ source })).status).toBe(201);
    const s = JSON.parse(lastApp().source_json);
    expect(s).toEqual({ utm_source: "fb", utm_campaign: "Bofu｜图文", utm_content: "x".repeat(200) });
    expect((await apply({ email: "c@example.test", source: "not json" })).status).toBe(201);
    expect(lastApp().source_json).toBe("");
  });
});

describe("Per-job questions", () => {
  it("keeps at most 3 clean questions and saves answers with the question text", async () => {
    const questions = [
      { id: "sales", type: "long", required: true, label: { zh: "最好的销售战绩", en: "Best sales result" } },
      { id: "car", type: "yes_no", required: true, label: { zh: "有车吗", en: "" } },
      { id: "mods", type: "multi", required: false, label: { zh: "模块", en: "" }, options: [{ zh: "A", en: "" }, { zh: "B", en: "" }] },
      { id: "extra", type: "short", label: { zh: "第四题", en: "" } },
      { id: "empty", type: "single", label: { zh: "选项不够", en: "" }, options: [{ zh: "只有一个", en: "" }] },
    ];
    const j = (await makeJob({ slug: "sales", questions })).data.job;
    expect(j.questions.map((q: any) => q.id)).toEqual(["sales", "car", "mods"]);
    const pub = await h.call("/api/public/jobs/sales?lang=en");
    expect(pub.data.job.questions).toHaveLength(3);
    const missing = await apply({ job_slug: "sales" });
    expect(fieldsOf(missing)).toEqual(["q_sales", "q_car"]);
    const ok = await apply({ job_slug: "sales", answers: JSON.stringify({ sales: "卖了 100 个名额", car: "是", mods: ["A", "Z"] }) });
    expect(ok.status).toBe(201);
    expect(JSON.parse(lastApp().answers_json)).toEqual([
      { id: "sales", type: "long", label: "最好的销售战绩", answer: "卖了 100 个名额" },
      { id: "car", type: "yes_no", label: "有车吗", answer: "是" },
      { id: "mods", type: "multi", label: "模块", answer: ["A"] },
    ]);
    const exported = await h.call("/api/admin/applications/export", { user: HR });
    const csv = await exported.res.text();
    expect(csv).toContain("有车吗: Yes");
    expect(csv).toContain("最好的销售战绩: 卖了 100 个名额");
  });
});

describe("Admin: details, phone screen, scores, filters, export", () => {
  async function seeded() {
    await apply({ details: JSON.stringify(validDetails({ salary_monthly: 4000, heard_from: ["facebook"] })), source: JSON.stringify({ utm_source: "fb" }) });
    return lastApp().id as string;
  }

  it("HR sees salary and saves a phone screen; interviewers never see pay", async () => {
    const id = await seeded();
    const screen = { expected_salary: 4200, start_when: "1 个月", reason_leaving: "想转行", their_questions: "有没有 WFH", result: "pass", summary: "沟通好" };
    expect((await h.call(`/api/admin/applications/${id}/screen`, { method: "PUT", user: INT, json: screen })).status).toBe(403);
    expect((await h.call(`/api/admin/applications/${id}/screen`, { method: "PUT", user: HR, json: { ...screen, result: "maybe" } })).status).toBe(400);
    expect((await h.call(`/api/admin/applications/${id}/screen`, { method: "PUT", user: HR, json: screen })).status).toBe(200);
    const hr = (await h.call(`/api/admin/applications/${id}`, { user: HR })).data.application;
    expect(hr.details.salary_monthly).toBe(4000);
    expect(hr.screen.expected_salary).toBe(4200);
    expect(hr.screen.by).toBe("Hana HR");
    expect(hr.source.utm_source).toBe("fb");
    expect(hr.details_json).toBeUndefined();

    const iv = await h.call(`/api/admin/applications/${id}/interviews`, {
      method: "POST",
      user: HR,
      json: { start_at: Date.UTC(2026, 11, 7, 2, 0), duration_min: 60, mode: "onsite", location: "Office", interviewer_ids: ["s-int"] },
    });
    const ivId = iv.data.interview.id;
    const int = (await h.call(`/api/admin/applications/${id}`, { user: INT })).data.application;
    expect(int.details.salary_monthly).toBeUndefined();
    expect(int.screen.expected_salary).toBeUndefined();
    expect(int.details.why_join).toBeTruthy();

    expect((await h.call(`/api/admin/interviews/${ivId}/feedback`, { method: "PUT", user: INT, json: { recommendation: "recommend", values_score: 11 } })).status).toBe(400);
    expect(
      (await h.call(`/api/admin/interviews/${ivId}/feedback`, { method: "PUT", user: INT, json: { recommendation: "recommend", values_score: 8, mindset: "积极" } })).status,
    ).toBe(200);
    const fb = (await h.call(`/api/admin/applications/${id}`, { user: HR })).data.interviews[0].feedback[0];
    expect(fb.values_score).toBe(8);
    expect(fb.mindset).toBe("积极");
  });

  it("filters by how they heard of us and by type, including old applications without details", async () => {
    await seeded();
    await apply({ email: "ig@example.test", details: JSON.stringify(validDetails({ heard_from: ["instagram", "website"] })) });
    h.sql.prepare("UPDATE applications SET details_json='' WHERE rowid=(SELECT MIN(rowid) FROM applications)").run();
    await apply({ email: "fb2@example.test", details: JSON.stringify(validDetails({ heard_from: ["facebook"] })) });
    const all = await h.call("/api/admin/applications", { user: HR });
    expect(all.data.total).toBe(3);
    const fb = await h.call("/api/admin/applications?heard=facebook", { user: HR });
    expect(fb.data.total).toBe(1);
    expect(fb.data.applications[0].heard_from).toEqual(["facebook"]);
    expect((await h.call("/api/admin/applications?heard=website", { user: HR })).data.total).toBe(1);
    expect((await h.call("/api/admin/applications?track=full_time", { user: HR })).data.total).toBe(2);
    expect((await h.call("/api/admin/applications?emp=seeking", { user: HR })).data.total).toBe(2);
  });

  it("exports a CSV for HR only, Excel-friendly and safe from formulas", async () => {
    await seeded();
    await apply({ email: "x@example.test", name: "=HYPERLINK(\"http://x\")", details: JSON.stringify(validDetails({ area: "@cheras" })) });
    expect((await h.call("/api/admin/applications/export", { user: INT })).status).toBe(403);
    const r = await h.call("/api/admin/applications/export?heard=instagram", { user: HR });
    expect(r.status).toBe(200);
    expect(r.res.headers.get("Content-Disposition")).toMatch(/attachment; filename="applications-\d{4}-\d{2}-\d{2}\.csv"/);
    const bytes = new Uint8Array(await r.res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const csv = new TextDecoder().decode(bytes);
    const lines = csv.trim().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("Why they want to join");
    expect(lines[1]).toContain(",New application,Operations Executive,Full-time,");
    expect(lines[1]).toContain(",Selangor,");
    expect(lines[1]).toContain(",Within 2 weeks,");
    expect(lines[1]).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(lines[1]).toContain("'@cheras");
    expect(lines[1]).toContain("+60123456789");
    const log = h.sql.prepare("SELECT action FROM activity_log WHERE action='applications.exported'").all();
    expect(log).toHaveLength(1);
  });

  it("csv cells escape quotes, line breaks and formulas", () => {
    expect(cell('a"b')).toBe('"a""b"');
    expect(cell("a\nb")).toBe('"a\nb"');
    expect(cell("-1+2")).toBe("'-1+2");
    expect(cell("+60123456789")).toBe("+60123456789");
    expect(cell(null)).toBe("");
  });
});

describe("New application alert", () => {
  it("posts name, role, type and source to Discord, never phone or email", async () => {
    const sent: any[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: any, init: any) => {
      sent.push({ url: String(url), body: JSON.parse(init.body) });
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    try {
      const hh = harness({ HIRING_DISCORD_WEBHOOK: "https://discord.com/api/webhooks/1/abc" });
      const r = await hh.call("/api/public/applications", {
        method: "POST",
        body: applicationForm({ source: JSON.stringify({ utm_source: "fb", utm_campaign: "Bofu" }) }),
      });
      expect(r.status).toBe(201);
      expect(sent).toHaveLength(1);
      expect(sent[0].url).toBe("https://discord.com/api/webhooks/1/abc");
      expect(sent[0].body.embeds[0]).toMatchObject({
        title: "📥 New application: Synthetic Candidate",
        fields: [
          { name: "Job", value: "Operations Executive" },
          { name: "Employment type", value: "Full-time" },
          { name: "Source", value: "fb · Bofu" },
        ],
      });
      const text = JSON.stringify(sent[0].body);
      expect(text).toContain("Synthetic Candidate");
      expect(text).toContain("fb · Bofu");
      expect(text).not.toContain("123456789");
      expect(text).not.toContain("example.test");
      hh.close();
      // No webhook (or a non-Discord address): nothing is sent, the application still saves.
      const h2 = harness({ HIRING_DISCORD_WEBHOOK: "https://evil.example/hook" });
      expect((await h2.call("/api/public/applications", { method: "POST", body: applicationForm() })).status).toBe(201);
      expect(sent).toHaveLength(1);
      h2.close();
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe("HOD role", () => {
  const HOD = "hod@example.test";
  it("can create and edit jobs and read every candidate, but not act on them", async () => {
    const job = await h.call("/api/admin/jobs", { method: "POST", user: HOD, json: { title: "HOD 开的岗位", status: "open", content } });
    expect(job.status).toBe(201);
    expect((await h.call(`/api/admin/jobs/${job.data.job.id}`, { method: "PATCH", user: HOD, json: { title: "改名" } })).status).toBe(200);
    await apply({ details: JSON.stringify(validDetails({ salary_monthly: 3000 })) });
    const id = lastApp().id as string;
    expect((await h.call("/api/admin/applications", { user: HOD })).data.total).toBe(1);
    const detail = await h.call(`/api/admin/applications/${id}`, { user: HOD });
    expect(detail.status).toBe(200);
    expect(detail.data.application.details.salary_monthly).toBe(3000);
    // Opening it doesn't move it out of "new" — that's HR's job.
    expect(lastApp().status).toBe("new");
    expect((await h.call(`/api/admin/applications/${id}`, { method: "PATCH", user: HOD, json: { status: "shortlisted" } })).status).toBe(403);
    expect((await h.call(`/api/admin/applications/${id}/screen`, { method: "PUT", user: HOD, json: { result: "pass" } })).status).toBe(403);
    expect((await h.call(`/api/admin/applications/${id}/notes`, { method: "POST", user: HOD, json: { body: "x" } })).status).toBe(403);
    expect((await h.call("/api/admin/applications/export", { user: HOD })).status).toBe(403);
    expect((await h.call("/api/admin/settings", { user: HOD })).status).toBe(403);
    expect((await h.call("/api/admin/staff", { user: HOD })).status).toBe(200);
    expect((await h.call("/api/admin/staff", { method: "POST", user: HOD, json: { email: "z@example.test", name: "Z", role: "admin" } })).status).toBe(403);
  });
  it("the database no longer accepts the old HR role", () => {
    expect((h.sql.prepare("SELECT role FROM staff WHERE id='s-hr'").get() as any).role).toBe("admin");
    expect(() => h.sql.prepare("UPDATE staff SET role='hr' WHERE id='s-int'").run()).toThrow();
  });
});
