import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { harness } from "./harness";
import { applyJd } from "../shared/jdApply";
import { emptyContent } from "../shared/jobs";

const ADMIN = "admin@example.test";
const HOD = "hod@example.test";

function reply(over: Record<string, unknown> = {}) {
  return {
    title: { zh: "营运专员", en: "Operations Executive" },
    summary: { zh: "负责校园日常营运。", en: "Run daily campus operations." },
    responsibilities: { zh: ["• 做每周报表", "2. 管理排班"], en: ["Prepare weekly reports", "Manage rosters"] },
    requirements: { zh: ["大专以上"], en: ["Diploma or above"] },
    nice_to_have: { zh: ["会用 Canva 优先"], en: ["Canva is a plus"] },
    benefits: { zh: [], en: [] },
    unplaced: ["We are an equal opportunity employer."],
    hints: { salary: "RM3,000 – RM3,500", location: "Kuala Lumpur", closing_date: "", employment_type: "Full-time", how_to_apply: "" },
    ...over,
  };
}

let h: ReturnType<typeof harness>;
let calls: { url: string; body: any }[];
let next: () => Response;
beforeEach(() => {
  h = harness({ OPENAI_API_KEY: "sk-test-not-real", OPENAI_MODEL: "test-model" });
  calls = [];
  next = () =>
    Response.json({ choices: [{ message: { content: JSON.stringify(reply()) } }], usage: { prompt_tokens: 120, completion_tokens: 340 } });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (url !== "https://api.openai.com/v1/chat/completions") throw new Error(`Unexpected fetch ${url}`);
    calls.push({ url, body: JSON.parse(String(init.body)) });
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer sk-test-not-real");
    return next();
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  h.close();
});

const JD = "Operations Executive\nResponsibilities:\n- Prepare weekly reports\n- Manage rosters\nRequirements: Diploma\nSalary RM3,000";

describe("F2 job description help", () => {
  it("sorts a pasted JD with a strict JSON schema and returns cleaned sections and hints", async () => {
    const r = await h.call("/api/admin/jobs/ai/split", { method: "POST", user: ADMIN, json: { text: JD } });
    expect(r.status).toBe(200);
    const req = calls[0].body;
    expect(req.model).toBe("test-model");
    expect(req.response_format.type).toBe("json_schema");
    expect(req.response_format.json_schema.strict).toBe(true);
    expect(req.messages[1].content).toContain("Prepare weekly reports");
    expect(req.messages[0].content).toContain("faithful, natural translation");
    // Bullets and numbers are removed; hints and unplaced lines come back for HR to handle.
    expect(r.data.content.responsibilities.zh).toEqual(["做每周报表", "管理排班"]);
    expect(r.data.title).toEqual({ zh: "营运专员", en: "Operations Executive" });
    expect(r.data.hints.salary).toBe("RM3,000 – RM3,500");
    expect(r.data.unplaced).toEqual(["We are an equal opportunity employer."]);
    const log = h.sql.prepare("SELECT actor, detail FROM activity_log WHERE action='ai.jd_split'").get() as any;
    expect(log.actor).toBe(ADMIN);
    expect(JSON.parse(log.detail)).toMatchObject({ ok: true, model: "test-model", input: 120, output: 340 });
    expect(log.detail).not.toContain("weekly");
  });

  it("can leave the other language empty, and trims oversized replies", async () => {
    next = () =>
      Response.json({
        choices: [{ message: { content: JSON.stringify(reply({ requirements: { zh: Array.from({ length: 30 }, (_, i) => `要求 ${i}`), en: [] } })) } }],
      });
    const r = await h.call("/api/admin/jobs/ai/split", { method: "POST", user: HOD, json: { text: JD, translate: false } });
    expect(r.status).toBe(200);
    expect(calls[0].body.messages[0].content).toContain("Do not translate");
    expect(r.data.content.requirements.zh).toHaveLength(20);
  });

  it("drafts from a title and notes, with the job's department and type", async () => {
    const r = await h.call("/api/admin/jobs/ai/draft", {
      method: "POST",
      user: HOD,
      json: { title: "Marketing Executive", department: "Marketing", employment_types: ["full_time"], notes: "Run Meta ads" },
    });
    expect(r.status).toBe(200);
    const msg = calls[0].body.messages[1].content;
    expect(msg).toContain("Marketing Executive");
    expect(msg).toContain("Department: Marketing");
    expect(msg).toContain("Full-time");
    expect(msg).toContain("Run Meta ads");
    expect(calls[0].body.messages[0].content).toContain("Do not invent facts");
  });

  it("is only for Admin / HR and HOD, and needs enough text", async () => {
    expect((await h.call("/api/admin/jobs/ai/split", { method: "POST", user: "int@example.test", json: { text: JD } })).status).toBe(403);
    expect((await h.call("/api/admin/jobs/ai/split", { method: "POST", user: ADMIN, json: { text: "too short" } })).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("says clearly when the key is missing, refused, or the monthly limit is reached", async () => {
    const bare = harness();
    try {
      const r = await bare.call("/api/admin/jobs/ai/split", { method: "POST", user: ADMIN, json: { text: JD } });
      expect(r.status).toBe(503);
      expect(r.data.error.code).toBe("AI_NOT_CONFIGURED");
      expect((await bare.call("/api/admin/ai/status", { user: HOD })).data.configured).toBe(false);
    } finally {
      bare.close();
    }

    next = () => Response.json({ error: { message: "Incorrect API key" } }, { status: 401 });
    expect((await h.call("/api/admin/jobs/ai/split", { method: "POST", user: ADMIN, json: { text: JD } })).data.error.code).toBe("AI_KEY");

    next = () => Response.json({ choices: [{ message: { content: "{not json" } }] });
    expect((await h.call("/api/admin/jobs/ai/split", { method: "POST", user: ADMIN, json: { text: JD } })).data.error.code).toBe("AI_BAD_REPLY");

    // Limit: HOD cannot change it; Admin sets 2, and the two calls above already count.
    expect((await h.call("/api/admin/settings/ai", { method: "PUT", user: HOD, json: { monthly_limit: 2 } })).status).toBe(403);
    const s = await h.call("/api/admin/settings/ai", { method: "PUT", user: ADMIN, json: { monthly_limit: 2 } });
    expect(s.data.ai).toMatchObject({ configured: true, used: 2, limit: 2, model: "test-model" });
    const before = calls.length;
    const r = await h.call("/api/admin/jobs/ai/split", { method: "POST", user: ADMIN, json: { text: JD } });
    expect(r.status).toBe(429);
    expect(r.data.error.code).toBe("AI_LIMIT");
    expect(calls.length).toBe(before);
    // The key is never sent to the browser.
    expect(JSON.stringify((await h.call("/api/admin/settings", { user: ADMIN })).data)).not.toContain("sk-test");
  });
});

describe("F2 OpenAI edge cases", () => {
  it("sends reasoning_effort, and retries without it when the model rejects it", async () => {
    h.env.OPENAI_REASONING_EFFORT = "low";
    let n = 0;
    next = () =>
      n++ === 0
        ? Response.json({ error: { message: "Unsupported parameter: 'reasoning_effort'", param: "reasoning_effort" } }, { status: 400 })
        : Response.json({ choices: [{ message: { content: JSON.stringify(reply()) }, finish_reason: "stop" }] });
    const r = await h.call("/api/admin/jobs/ai/split", { method: "POST", user: ADMIN, json: { text: JD } });
    expect(r.status).toBe(200);
    expect(calls[0].body.reasoning_effort).toBe("low");
    expect(calls[1].body.reasoning_effort).toBeUndefined();
    expect(calls[0].body.max_completion_tokens).toBe(16000);
    // One use, not two.
    expect((h.sql.prepare("SELECT COUNT(*) n FROM activity_log WHERE action='ai.jd_split'").get() as any).n).toBe(1);
  });

  it("explains a cut-off reply, no credit and too-long text", async () => {
    next = () => Response.json({ choices: [{ message: { content: '{"title":' }, finish_reason: "length" }] });
    expect((await h.call("/api/admin/jobs/ai/split", { method: "POST", user: ADMIN, json: { text: JD } })).data.error.code).toBe("AI_TOO_LONG");
    next = () => Response.json({ error: { code: "insufficient_quota", message: "quota" } }, { status: 429 });
    expect((await h.call("/api/admin/jobs/ai/split", { method: "POST", user: ADMIN, json: { text: JD } })).data.error.code).toBe("AI_NO_CREDIT");
    next = () => Response.json({ error: { code: "context_length_exceeded", message: "too long" } }, { status: 400 });
    expect((await h.call("/api/admin/jobs/ai/split", { method: "POST", user: ADMIN, json: { text: JD } })).data.error.code).toBe("AI_TOO_LONG");
    const logs = (h.sql.prepare("SELECT detail FROM activity_log WHERE action='ai.jd_split'").all() as any[]).map((r) => JSON.parse(r.detail));
    expect(logs.map((l) => l.ok)).toEqual([true, false, false]);
  });
});

describe("F2 via OpenRouter (testing)", () => {
  it("uses the OpenRouter key, model and parameters when AI_PROVIDER is openrouter", async () => {
    vi.unstubAllGlobals();
    const seen: { url: string; auth: string | null; body: any }[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
      seen.push({ url: String(input), auth: new Headers(init.headers).get("Authorization"), body: JSON.parse(String(init.body)) });
      return Response.json({ choices: [{ message: { content: JSON.stringify(reply()) }, finish_reason: "stop" }] });
    });
    const or = harness({ AI_PROVIDER: "openrouter", OPENROUTER_API_KEY: "sk-or-test", OPENROUTER_MODEL: "openai/gpt-5.5", OPENAI_REASONING_EFFORT: "low" });
    try {
      const r = await or.call("/api/admin/jobs/ai/split", { method: "POST", user: ADMIN, json: { text: JD } });
      expect(r.status).toBe(200);
      expect(seen[0].url).toBe("https://openrouter.ai/api/v1/chat/completions");
      expect(seen[0].auth).toBe("Bearer sk-or-test");
      expect(seen[0].body).toMatchObject({ model: "openai/gpt-5.5", max_tokens: 16000, reasoning: { effort: "low" }, provider: { require_parameters: true } });
      expect(seen[0].body.max_completion_tokens).toBeUndefined();
      expect((await or.call("/api/admin/settings", { user: ADMIN })).data.ai).toMatchObject({ provider: "openrouter", configured: true, model: "openai/gpt-5.5" });
      // The OpenAI key alone does not count when OpenRouter is chosen.
      const noKey = harness({ AI_PROVIDER: "openrouter", OPENAI_API_KEY: "sk-x" });
      try {
        const e = await noKey.call("/api/admin/jobs/ai/split", { method: "POST", user: ADMIN, json: { text: JD } });
        expect(e.data.error.code).toBe("AI_NOT_CONFIGURED");
        expect(e.data.error.message).toContain("OpenRouter");
      } finally {
        noKey.close();
      }
    } finally {
      or.close();
    }
  });
});

describe("applyJd (editor)", () => {
  const result = {
    title: { zh: "营运专员", en: "Operations Executive" },
    content: { ...emptyContent(), summary: { zh: "新简介", en: "New summary" }, responsibilities: { zh: ["A", "B"], en: ["A1"] } },
    unplaced: [],
    hints: { salary: "", location: "", closing_date: "", employment_type: "", how_to_apply: "" },
  };
  const current = { title: "旧名", title_en: "", content: { ...emptyContent(), responsibilities: { zh: ["B", "C"], en: [] } } };

  it("adds only the ticked parts, without duplicates, or replaces lists", () => {
    const added = applyJd(current, result, { mode: "append", parts: [{ part: "responsibilities", lang: "zh" }, { part: "title", lang: "en" }] });
    expect(added.content.responsibilities.zh).toEqual(["B", "C", "A"]);
    expect(added.title).toBe("旧名");
    expect(added.title_en).toBe("Operations Executive");
    expect(added.content.summary.zh).toBe("");
    expect(current.content.responsibilities.zh).toEqual(["B", "C"]); // not mutated

    const replaced = applyJd(current, result, { mode: "replace", parts: [{ part: "responsibilities", lang: "zh" }, { part: "summary", lang: "zh" }] });
    expect(replaced.content.responsibilities.zh).toEqual(["A", "B"]);
    expect(replaced.content.summary.zh).toBe("新简介");
  });

  it("caps each list at 20 items and says how many were left out", () => {
    const many = { ...result, content: { ...result.content, responsibilities: { zh: Array.from({ length: 25 }, (_, i) => `x${i}`), en: [] } } };
    const out = applyJd(current, many, { mode: "append", parts: [{ part: "responsibilities", lang: "zh" }] });
    expect(out.content.responsibilities.zh).toHaveLength(20);
    expect(out.dropped).toBe(7);
  });
});
