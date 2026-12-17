import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { applicationForm, harness } from "./harness";
import { runBackup } from "../worker/backup";

const ADMIN = "admin@example.test";
let h: ReturnType<typeof harness>;
beforeEach(() => {
  h = harness();
});
afterEach(() => h.close());

const apply = (o: Record<string, string | File | null> = {}) => h.call("/api/public/applications", { method: "POST", body: applicationForm(o) });
const row = () => h.sql.prepare("SELECT * FROM applications").get() as any;
const bucket = () => (h.env.RESUMES as any).objects as Map<string, any>;
const pdf = (name = "portfolio.pdf") => new File(["%PDF-1.4\nPortfolio\n%%EOF"], name, { type: "application/pdf" });
const png = (name = "work.png") => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])], name, { type: "image/png" });
const pptx = () =>
  new File(
    [zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "ppt/presentation.xml": strToU8("<p:presentation/>") })],
    "deck.pptx",
  );

describe("portfolio: upload or link", () => {
  it("still takes a portfolio link, and the file columns stay empty", async () => {
    expect((await apply({ portfolio: "https://behance.net/someone" })).status).toBe(201);
    expect(row()).toMatchObject({ applicant_portfolio: "https://behance.net/someone", portfolio_key: "", portfolio_size: 0 });
  });
  it("takes no portfolio at all", async () => {
    expect((await apply()).status).toBe(201);
    expect(row()).toMatchObject({ applicant_portfolio: "", portfolio_key: "" });
  });
  it("stores an uploaded PDF, PNG and PPTX privately", async () => {
    for (const [i, f] of [pdf(), png(), pptx()].entries()) {
      const r = await apply({ portfolio_file: f, email: `p${i}@example.test` });
      expect(r.status).toBe(201);
    }
    const rows = h.sql.prepare("SELECT * FROM applications ORDER BY submitted_at, rowid").all() as any[];
    expect(rows.map((r) => r.portfolio_type)).toEqual([
      "application/pdf",
      "image/png",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ]);
    for (const r of rows) {
      expect(r.portfolio_key).toMatch(/^portfolios\//);
      expect(bucket().has(r.portfolio_key)).toBe(true);
      expect(r.applicant_portfolio).toBe("");
    }
  });
  it("refuses a file and a link together", async () => {
    const r = await apply({ portfolio: "https://example.test/me", portfolio_file: pdf() });
    expect(r.status).toBe(400);
    expect(r.data.error.fields).toEqual(["portfolio"]);
    expect(h.sql.prepare("SELECT COUNT(*) n FROM applications").get()).toMatchObject({ n: 0 });
  });
  it("refuses renamed files, unknown types and big files, and leaves no resume behind", async () => {
    const fake = new File(["not a pdf"], "work.pdf");
    const exe = new File([new Uint8Array([0x4d, 0x5a, 1, 2])], "run.exe");
    const fakeDeck = new File([zipSync({ "hello.txt": strToU8("hi") })], "deck.pptx");
    const bomb = new File([zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "ppt/presentation.xml": new Uint8Array(6 * 1024 * 1024) })], "bomb.pptx");
    const huge = new File([new Uint8Array(25 * 1024 * 1024 + 1)], "huge.pdf");
    const zip = new File([zipSync({ "work.pdf": strToU8("%PDF-1.4") })], "work.zip");
    const macros = new File([zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "ppt/presentation.xml": strToU8("<p/>"), "ppt/vbaProject.bin": strToU8("x") })], "deck.pptx");
    for (const f of [fake, exe, fakeDeck, bomb, huge, zip, macros]) {
      const r = await apply({ portfolio_file: f });
      expect(r.status).toBe(400);
      expect(r.data.error.fields).toEqual(["portfolio"]);
    }
    expect(h.sql.prepare("SELECT COUNT(*) n FROM applications").get()).toMatchObject({ n: 0 });
    expect(bucket().size).toBe(0);
  });
  it("lets an admin open the file, and refuses it for a link-only application", async () => {
    await apply({ portfolio_file: pdf("My Work.pdf") });
    const id = row().id;
    const r = await h.call(`/api/admin/applications/${id}/portfolio`, { user: ADMIN });
    expect(r.status).toBe(200);
    const detail = await h.call(`/api/admin/applications/${id}`, { user: ADMIN });
    expect(detail.data.application.portfolio_filename).toBe("My Work.pdf");
    await apply({ portfolio: "https://example.test/me", email: "other@example.test" });
    const other = (h.sql.prepare("SELECT id FROM applications WHERE applicant_portfolio!=''").get() as any).id;
    expect((await h.call(`/api/admin/applications/${other}/portfolio`, { user: ADMIN })).status).toBe(404);
  });
  it("deletes the file with the candidate and copies it into the daily backup", async () => {
    await apply({ portfolio_file: png() });
    const { portfolio_key, candidate_id } = row();
    const r = await runBackup(h.env, Date.UTC(2026, 11, 7, 18));
    expect(((h.env.BACKUPS as any).objects as Map<string, any>).has(portfolio_key)).toBe(true);
    expect(r.resumesTotal).toBe(2);
    expect((await h.call(`/api/admin/candidates/${candidate_id}`, { method: "DELETE", user: ADMIN })).status).toBe(200);
    expect(bucket().has(portfolio_key)).toBe(false);
    expect(((h.env.BACKUPS as any).objects as Map<string, any>).has(portfolio_key)).toBe(false);
  });
});
