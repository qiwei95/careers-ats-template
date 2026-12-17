import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { strToU8, zipSync } from "fflate";
import { applicationForm, harness } from "./harness";
import { formText, verifySummary } from "../worker/resumeSummary";
import { docxText, maskContacts, resumeText } from "../worker/resumeText";

const ADMIN = "admin@example.test";

function docxFile(lines: string[]) {
  const body = lines.map((l) => `<w:p><w:r><w:t>${l.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</w:t></w:r></w:p>`).join("");
  const zip = zipSync({
    "[Content_Types].xml": strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>'),
    "word/document.xml": strToU8(`<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${body}</w:body></w:document>`),
  });
  return new File([zip], "resume.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}

/** A minimal, valid one-page PDF with real text. */
function pdfBytes(text: string) {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}

let h: ReturnType<typeof harness>;
let calls: any[];
let answer: (req: any) => unknown;
beforeEach(() => {
  h = harness({ OPENAI_API_KEY: "sk-test-not-real", OPENAI_MODEL: "test-model" });
  calls = [];
  answer = () => ({ highlights: [], requirements: [], follow_ups: [] });
  vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init: RequestInit = {}) => {
    const body = JSON.parse(String(init.body));
    calls.push(body);
    return Response.json({ choices: [{ message: { content: JSON.stringify(answer(body)) }, finish_reason: "stop" }] });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  h.close();
});
const appId = () => (h.sql.prepare("SELECT id FROM applications ORDER BY submitted_at DESC LIMIT 1").get() as any).id as string;

describe("F3 resume text", () => {
  it("reads text from a DOCX and a real PDF", async () => {
    const docx = new Uint8Array(await docxFile(["Marketing Executive at ABC Sdn Bhd", "Canva & Meta Ads"]).arrayBuffer());
    expect(docxText(docx)).toContain("Canva & Meta Ads");
    expect(await resumeText(pdfBytes("Three years of sales experience"), "application/pdf")).toContain("Three years of sales experience");
  });

  it("masks email addresses, IC and phone numbers, but keeps years and short numbers", () => {
    expect(maskContacts("Email a.b+c@gmail.com or call +60 12-345 6789. Worked 2019-2023, 3 years.")).toBe(
      "Email [email] or call [phone]. Worked 2019-2023, 3 years.",
    );
    // A date line right above a phone line must not hide the phone number.
    expect(maskContacts("2019 - 2023\n012-3456789\nIC: 900101-14-5678")).toBe("2019 - 2023\n[phone]\nIC: [IC]");
  });

  it("leaves age, area, pay and contact details out of the form text", () => {
    const text = formText({
      details_json: JSON.stringify({ age_range: "23-27", state: "selangor", area: "Cheras", salary_monthly: 3500, why_join: "I love teaching", start_when: "2w" }),
      answers_json: JSON.stringify([{ id: "q1", type: "short", label: "Design tool?", answer: "Figma" }]),
      note_from_candidate: "Thanks",
    });
    expect(text).toContain("I love teaching");
    expect(text).toContain("Design tool?\nFigma");
    expect(text).not.toMatch(/Cheras|3500|23-27|selangor/i);
  });
});

describe("F3 quote checking", () => {
  it("drops points whose quote is not in the source, and needs a real quote for 'mentioned'", () => {
    const r = verifySummary(
      {
        highlights: [
          { point: "Sales experience", source: "resume", quote: "three  years of SALES experience" },
          { point: "Invented", source: "resume", quote: "Harvard MBA" },
          { point: "Wrong source", source: "form", quote: "three years of sales experience" },
          { point: "Strongly recommended for hire", source: "resume", quote: "Diploma in Business" },
        ],
        requirements: [
          { requirement: "Diploma", mentioned: true, quotes: [{ source: "resume", quote: "Diploma in Business" }] },
          { requirement: "Mandarin", mentioned: true, quotes: [{ source: "resume", quote: "fluent Mandarin" }] },
        ],
        follow_ups: [],
      },
      { resume: "Three years of sales experience. Diploma in Business.", form: "Why join: growth" },
    );
    expect(r.highlights.map((p) => p.point)).toEqual(["Sales experience"]);
    expect(r.requirements).toEqual([
      { requirement: "Diploma", mentioned: true, quotes: [{ source: "resume", quote: "Diploma in Business" }] },
      { requirement: "Mandarin", mentioned: false, quotes: [] },
    ]);
    expect(r.dropped).toBe(4);
  });
});

describe("F3 summary endpoint", () => {
  it("reads a DOCX resume, masks contacts, sends the job requirements and keeps only checked quotes", async () => {
    h.sql
      .prepare("UPDATE jobs SET content_json=? WHERE id='job-1'")
      .run(JSON.stringify({ summary: { zh: "x", en: "" }, responsibilities: { zh: ["a"], en: [] }, requirements: { zh: ["大专以上", "会用 Canva"], en: [] } }));
    await h.call("/api/public/applications", {
      method: "POST",
      body: applicationForm({ resume: docxFile(["Contact: jane@example.com, +60 12-345 6789", "Diploma in Marketing, 2021", "Designed posters with Canva"]) }),
    });
    answer = () => ({
      highlights: [
        { point: "Marketing diploma (2021)", source: "resume", quote: "Diploma in Marketing, 2021" },
        { point: "Made up", source: "resume", quote: "Led a team of 50" },
      ],
      requirements: [
        { requirement: "大专以上", mentioned: true, quotes: [{ source: "resume", quote: "Diploma in Marketing" }] },
        { requirement: "会用 Canva", mentioned: true, quotes: [{ source: "resume", quote: "Designed posters with Canva" }] },
      ],
      follow_ups: [],
    });
    const r = await h.call(`/api/admin/applications/${appId()}/ai-summary`, { method: "POST", user: ADMIN });
    expect(r.status).toBe(200);
    const sent = calls[0].messages[1].content as string;
    expect(sent).toContain("1. 大专以上");
    expect(sent).toContain("Designed posters with Canva");
    expect(sent).not.toContain("jane@example.com");
    expect(sent).not.toContain("345 6789");
    expect(sent).not.toMatch(/Cheras|23-27/);
    expect(calls[0].response_format.json_schema.strict).toBe(true);
    expect(r.data.ai_summary.highlights).toHaveLength(1);
    expect(r.data.ai_summary.dropped).toBe(1);
    expect(r.data.ai_summary.resume_read).toBe(true);

    // Saved and shown on the applicant page; the resume text stays on the server.
    const page = await h.call(`/api/admin/applications/${appId()}`, { user: ADMIN });
    expect(page.data.application.ai_status).toBe("done");
    expect(page.data.application.ai_summary.requirements[1]).toMatchObject({ mentioned: true });
    expect(page.data.application.resume_text).toBeUndefined();
    expect((h.sql.prepare("SELECT resume_text FROM applications").get() as any).resume_text).toContain("Canva");
    // Counted as an AI use.
    expect((h.sql.prepare("SELECT COUNT(*) n FROM activity_log WHERE action='ai.resume_summary'").get() as any).n).toBe(1);
  });

  it("falls back to form answers when the resume has no text, and says so", async () => {
    await h.call("/api/public/applications", { method: "POST", body: applicationForm() }); // fake PDF without text
    answer = () => ({
      highlights: [{ point: "Wants to grow", source: "form", quote: "我想在一个快乐学习的环境里成长" }],
      requirements: [],
      follow_ups: [],
    });
    const r = await h.call(`/api/admin/applications/${appId()}/ai-summary`, { method: "POST", user: ADMIN });
    expect(r.status).toBe(200);
    expect(r.data.ai_summary.resume_read).toBe(false);
    expect(r.data.ai_summary.highlights).toHaveLength(1);
    expect(calls[0].messages[1].content).toContain("(no resume text available)");
  });

  it("does not call the AI when there is nothing to read", async () => {
    await h.call("/api/public/applications", { method: "POST", body: applicationForm() });
    h.sql.prepare("UPDATE applications SET details_json='{}', answers_json='', resume_link='https://drive.google.com/file/d/x', resume_key=''").run();
    const r = await h.call(`/api/admin/applications/${appId()}/ai-summary`, { method: "POST", user: ADMIN });
    expect(r.status).toBe(422);
    expect(r.data.error.code).toBe("AI_DRIVE_LINK");
    expect(calls).toHaveLength(0);
    expect((h.sql.prepare("SELECT ai_status FROM applications").get() as any).ai_status).toBe("drive_link");
  });

  it("keeps the old summary when a re-run fails", async () => {
    await h.call("/api/public/applications", { method: "POST", body: applicationForm() });
    answer = () => ({ highlights: [{ point: "Wants to grow", source: "form", quote: "我想在一个快乐学习的环境里成长" }], requirements: [], follow_ups: [] });
    expect((await h.call(`/api/admin/applications/${appId()}/ai-summary`, { method: "POST", user: ADMIN })).status).toBe(200);
    vi.stubGlobal("fetch", async () => Response.json({ error: { message: "down" } }, { status: 500 }));
    expect((await h.call(`/api/admin/applications/${appId()}/ai-summary`, { method: "POST", user: ADMIN })).status).toBe(502);
    const page = await h.call(`/api/admin/applications/${appId()}`, { user: ADMIN });
    expect(page.data.application.ai_status).toBe("done");
    expect(page.data.application.ai_summary.highlights).toHaveLength(1);
  });

  it("only Admin / HR can run it", async () => {
    await h.call("/api/public/applications", { method: "POST", body: applicationForm() });
    expect((await h.call(`/api/admin/applications/${appId()}/ai-summary`, { method: "POST", user: "hod@example.test" })).status).toBe(403);
    expect((await h.call(`/api/admin/applications/${appId()}/ai-summary`, { method: "POST", user: "int@example.test" })).status).toBe(403);
    expect(calls).toHaveLength(0);
  });
});
