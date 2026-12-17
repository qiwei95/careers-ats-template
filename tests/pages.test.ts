import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { harness } from "./harness";
import { headTags, metaFor, redirectFor, routeOf } from "../worker/pages";
import { splitToItems, localize, parseContent } from "../shared/jobs";

describe("page routes", () => {
  it("understands root-level job codes, /en and reserved paths", () => {
    expect(routeOf("/")).toMatchObject({ kind: "home", lang: "zh" });
    expect(routeOf("/en")).toMatchObject({ kind: "home", lang: "en" });
    expect(routeOf("/jobs")).toMatchObject({ kind: "jobs" });
    expect(routeOf("/en/marketing-intern")).toMatchObject({ kind: "job", slug: "marketing-intern", lang: "en" });
    expect(routeOf("/marketing-intern/apply")).toMatchObject({ kind: "apply", slug: "marketing-intern" });
    expect(routeOf("/talent-pool/apply")).toMatchObject({ kind: "apply", slug: "talent-pool" });
    expect(routeOf("/talent-pool")).toMatchObject({ kind: "other" });
    expect(routeOf("/admin/applications/x")).toMatchObject({ kind: "admin" });
    expect(routeOf("/privacy")).toMatchObject({ kind: "privacy" });
  });
  it("redirects old links", () => {
    expect(redirectFor("/apply/marketing-intern")).toBe("/marketing-intern/apply");
    expect(redirectFor("/jobs/marketing-intern")).toBe("/marketing-intern");
    expect(redirectFor("/en/jobs/marketing-intern")).toBe("/en/marketing-intern");
    expect(redirectFor("/jobs")).toBeNull();
    expect(redirectFor("/apply/apply")).toBeNull(); // no redirect loop
    expect(redirectFor("/apply/talent-pool")).toBe("/talent-pool/apply");
    expect(routeOf("/en/admin").kind).toBe("other");
  });
});

describe("share previews and search data", () => {
  let h: ReturnType<typeof harness>;
  beforeEach(() => {
    h = harness();
  });
  afterEach(() => h.close());
  it("builds job meta with JobPosting data, and marks closed/unknown jobs noindex", async () => {
    h.sql.prepare("UPDATE jobs SET title_en='Operations Executive', content_json=? WHERE id='job-1'").run(
      JSON.stringify({ summary: { zh: "负责营运 <b>", en: "Run operations" }, responsibilities: { zh: ["做报表"] }, requirements: { zh: ["一年经验"] } }),
    );
    const m = await metaFor(h.env, routeOf("/en/ops-exec"));
    expect(m.title).toContain("Operations Executive");
    expect(m.description).toBe("Run operations");
    expect((m.jsonLd as any)["@type"]).toBe("JobPosting");
    expect(m.noindex).toBe(false);
    const tags = headTags({ ...m, description: 'x"><script>' });
    expect(tags).not.toContain('"><script>');
    const zh = headTags(await metaFor(h.env, routeOf("/ops-exec")));
    expect(zh).not.toMatch(/<\/script>.*<b>/);
    expect((await metaFor(h.env, routeOf("/old-role"))).noindex).toBe(true);
    expect((await metaFor(h.env, routeOf("/no-such-job"))).status).toBe(404);
    expect((await metaFor(h.env, routeOf("/ops-exec/apply"))).noindex).toBe(true);
  });
});

describe("job content helpers", () => {
  it("splits pasted text into clean list items", () => {
    expect(splitToItems("- 做报表\n• 管理排班\n\n1. 跟进客户\n（2）开会\n  a) Excel")).toEqual(["做报表", "管理排班", "跟进客户", "开会", "Excel"]);
  });
  it("keeps numbers and abbreviations that are part of the text", () => {
    expect(splitToItems("13.5 个月薪资\n1.5x overtime\ne.g. Canva\nA.I. 工具\n2) 第二条")).toEqual(["13.5 个月薪资", "1.5x overtime", "e.g. Canva", "A.I. 工具", "第二条"]);
  });
  it("turns pre-v1.2 free text into sections", () => {
    const c = parseContent(null, "支持日常营运。\n\n安排时间表\n准备报表", "一年经验\nExcel");
    expect(c.summary.zh).toBe("支持日常营运。");
    expect(c.responsibilities.zh).toEqual(["安排时间表", "准备报表"]);
    expect(localize(c, "en").noEnglish).toBe(true);
  });
});
