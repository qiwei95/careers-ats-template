import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applicationForm, harness } from "./harness";
import workerDefault from "../worker/index";
import { syncToSheetIfChanged } from "../worker/sheets";

const SHEET = "sheet-123";

async function serviceAccountKey() {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
  const b64 = btoa(String.fromCharCode(...der)).replace(/(.{64})/g, "$1\n");
  return JSON.stringify({ client_email: "sync@test-project.iam.gserviceaccount.com", private_key: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n` });
}

type Tab = { sheetId: number; title: string; rows: number; cols: number; values: unknown[][]; filter: boolean; boldHeader: boolean; note: string };
const newTab = (sheetId: number, title: string, values: unknown[][] = []): Tab => ({ sheetId, title, rows: 1000, cols: 26, values, filter: false, boldHeader: false, note: "" });

/** Fake Google token endpoint + Sheets API, strict like Google: unique tab names, grid limits, at least one tab. */
function fakeSheets() {
  const state = { tabs: [newTab(0, "Sheet1")], requests: [] as { method: string; url: string; body: any }[], deny: false };
  const tab = (title: string) => state.tabs.find((t) => t.title === title);
  const byRange = (r: string) => {
    const m = /^'((?:[^']|'')*)'(?:!|$)/.exec(r)!;
    const t = tab(m[1].replace(/''/g, "'"));
    if (!t) throw new Error(`No tab for range ${r}`);
    return t;
  };
  const byId = (id: number) => {
    const t = state.tabs.find((x) => x.sheetId === id);
    if (!t) throw new Error(`No tab ${id}`);
    return t;
  };
  const bad = (message: string) => Response.json({ error: { message } }, { status: 400 });
  const fetchMock = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = (init.method || "GET").toUpperCase();
    const body = typeof init.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : init.body;
    state.requests.push({ method, url, body });
    if (url === "https://oauth2.googleapis.com/token") {
      expect(String(body)).toContain("grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer");
      return Response.json({ access_token: "sa-token" });
    }
    if (!url.startsWith(`https://sheets.googleapis.com/v4/spreadsheets/${SHEET}`)) throw new Error(`Unexpected fetch ${url}`);
    if (state.deny) return Response.json({ error: { message: "The caller does not have permission" } }, { status: 403 });
    const path = decodeURIComponent(new URL(url).pathname);
    if (method === "GET" && path.includes("/values/")) {
      const r = path.split("/values/")[1];
      const t = byRange(r);
      // A bare tab name reads the whole tab; "A1:B2" only the corner.
      if (!r.includes("!")) return Response.json({ values: t.values.length ? t.values : undefined });
      return Response.json({ values: t.values.length ? t.values.slice(0, 2).map((x) => x.slice(0, 2)) : undefined });
    }
    if (method === "GET")
      return Response.json({
        sheets: state.tabs.map((t) => ({
          properties: { sheetId: t.sheetId, title: t.title, gridProperties: { rowCount: t.rows, columnCount: t.cols } },
          ...(t.filter ? { basicFilter: { range: { sheetId: t.sheetId } } } : {}),
        })),
      });
    if (url.endsWith("/values:batchUpdate")) {
      expect(body.valueInputOption).toBe("RAW");
      for (const d of body.data) {
        const t = byRange(d.range);
        t.rows = Math.max(t.rows, d.values.length);
        t.cols = Math.max(t.cols, ...d.values.map((r: unknown[]) => r.length));
        const next = t.values.slice();
        d.values.forEach((row: unknown[], i: number) => (next[i] = [...row, ...((t.values[i] || []) as unknown[]).slice(row.length)]));
        t.values = next;
      }
      return Response.json({});
    }
    if (url.endsWith(":batchUpdate")) {
      for (const req of body.requests) {
        if (req.addSheet) {
          const p = req.addSheet.properties;
          if (state.tabs.some((t) => t.title.toLowerCase() === p.title.toLowerCase())) return bad(`A sheet with the name "${p.title}" already exists.`);
          if (state.tabs.some((t) => t.sheetId === p.sheetId)) return bad("duplicate id");
          state.tabs.push(newTab(p.sheetId, p.title));
        } else if (req.updateSheetProperties) {
          const p = req.updateSheetProperties.properties;
          const t = byId(p.sheetId);
          if (req.updateSheetProperties.fields === "title") {
            if (state.tabs.some((x) => x !== t && x.title.toLowerCase() === p.title.toLowerCase())) return bad("name exists");
            t.title = p.title;
          }
          if (req.updateSheetProperties.fields === "index") {
            state.tabs.splice(state.tabs.indexOf(t), 1);
            state.tabs.splice(p.index, 0, t);
          }
        } else if (req.deleteSheet) {
          if (state.tabs.length === 1) return bad("You can't remove all the sheets in a document.");
          state.tabs = state.tabs.filter((t) => t.sheetId !== req.deleteSheet.sheetId);
        } else if (req.updateCells || req.repeatCell || req.setBasicFilter || req.updateDimensionProperties) {
          const r = (req.updateCells || req.repeatCell || req.setBasicFilter?.filter || req.updateDimensionProperties).range;
          const t = byId(r.sheetId);
          if (req.updateDimensionProperties) {
            if (r.endIndex > t.cols) return bad("Range exceeds grid limits");
            continue;
          }
          const r0 = r.startRowIndex ?? 0;
          const c0 = r.startColumnIndex ?? 0;
          if ((r.endRowIndex ?? t.rows) > t.rows || (r.endColumnIndex ?? t.cols) > t.cols || r0 >= t.rows || c0 >= t.cols)
            return bad("Range exceeds grid limits");
          if (req.updateCells?.fields === "userEnteredValue") {
            const r1 = r.endRowIndex ?? t.rows;
            t.values = t.values
              .map((row, i) => (i >= r0 && i < r1 ? (c0 > 0 ? (row as unknown[]).slice(0, c0) : []) : row))
              .filter((row, i) => i < r0 || (row as unknown[]).length);
          }
          if (req.updateCells?.fields === "note") t.note = req.updateCells.rows[0].values[0].note;
          if (req.repeatCell) t.boldHeader = Boolean(req.repeatCell.cell.userEnteredFormat.textFormat.bold);
          if (req.setBasicFilter) t.filter = true;
        } else throw new Error(`Unhandled request ${JSON.stringify(req)}`);
      }
      return Response.json({ replies: [] });
    }
    throw new Error(`Unhandled ${method} ${url}`);
  };
  return { state, tab, fetchMock };
}

let h: ReturnType<typeof harness>;
let s: ReturnType<typeof fakeSheets>;
beforeEach(async () => {
  h = harness({ GOOGLE_SHEETS_SA_KEY: await serviceAccountKey(), SHEET_SYNC_SPREADSHEET_ID: SHEET });
  s = fakeSheets();
  vi.stubGlobal("fetch", s.fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  h.close();
});

const ADMIN = "admin@example.test";
const run = () => h.call("/api/admin/sheet-sync/run", { method: "POST", user: ADMIN });
const titles = () => s.state.tabs.map((t) => t.title);
const appIds = () => (h.sql.prepare("SELECT id FROM applications ORDER BY submitted_at").all() as any[]).map((r) => r.id as string);
const header = (title: string) => s.tab(title)!.values[0] as string[];
const col = (title: string, name: string) => s.tab(title)!.values.slice(1).map((r) => (r as unknown[])[header(title).indexOf(name)]);

describe("Google Sheet sync", () => {
  it("builds a single All candidates tab (no tab per job), removes the empty Sheet1, and formats headers", async () => {
    h.insert("jobs", {
      id: "job-2", slug: "designer", title: "Graphic Designer", status: "open", created_at: 1, updated_at: 1,
      questions_json: JSON.stringify([{ id: "q1", type: "short", label: { zh: "Which design tool?", en: "Which design tool?" } }]),
    });
    await h.call("/api/public/applications", { method: "POST", body: applicationForm({ name: "=HYPERLINK(\"x\")" }) });
    await h.call("/api/public/applications", {
      method: "POST",
      body: applicationForm({ job_slug: "designer", email: "b@example.test", answers: JSON.stringify({ q1: "Figma" }) }),
    });
    const r = await run();
    expect(r.data.sheet_sync.last).toMatchObject({ ok: true, rows: 2, tabs: 1 });
    expect(titles()).toEqual(["All candidates"]);
    // Only the essentials (2026-12-02): everything else is behind the admin link.
    expect(header("All candidates")).toEqual(["Submitted", "Job", "Name", "Phone", "Status", "Interview", "Last updated", "Admin link"]);
    expect(col("All candidates", "Job").sort()).toEqual(["Graphic Designer", "Operations Executive"]);
    expect(col("All candidates", "Name")).toContain("=HYPERLINK(\"x\")");
    expect(col("All candidates", "Admin link")[0]).toMatch(/\/admin\/applications\//);
    // No email, answers or other personal details in the sheet.
    expect(JSON.stringify(s.state.tabs.map((t: any) => t.values))).not.toContain("example.test");
    expect(JSON.stringify(s.state.tabs.map((t: any) => t.values))).not.toContain("Figma");
    for (const t of s.state.tabs) {
      expect(t.boldHeader).toBe(true);
      expect(t.filter).toBe(true);
      expect(t.note).toContain("Do not edit");
    }
  });

  it("never deletes or takes over an HR tab whose data starts below the top-left corner", async () => {
    // HR's notes start on row 5, column D: the corner looks empty but the tab is not.
    const notes: unknown[][] = [[], [], [], [], ["", "", "", "Keep me"]];
    s.state.tabs = [newTab(0, "Sheet1", notes.map((r) => [...r])), newTab(7, "All candidates", notes.map((r) => [...r]))];
    await h.call("/api/public/applications", { method: "POST", body: applicationForm() });
    expect((await run()).data.sheet_sync.last).toMatchObject({ ok: true });
    expect(titles()).toEqual(expect.arrayContaining(["Sheet1", "All candidates", "All candidates (sync)"]));
    expect(s.tab("Sheet1")!.values[4]).toEqual(["", "", "", "Keep me"]);
    expect(s.tab("All candidates")!.values[4]).toEqual(["", "", "", "Keep me"]);
    expect(header("All candidates (sync)")[0]).toBe("Submitted");
  });

  it("does not trust tab ids saved for a different spreadsheet", async () => {
    // Saved while syncing another spreadsheet, whose tab 0 was ours. Here tab 0 is HR's.
    h.insert("settings", { key: "sheet_sync_tabs", value: JSON.stringify({ spreadsheet: "other-sheet", tabs: { all: 0 } }) });
    s.state.tabs = [newTab(0, "HR plan", [["Week", "Owner"], ["1", "Aina"]])];
    await h.call("/api/public/applications", { method: "POST", body: applicationForm() });
    await run();
    expect(s.tab("HR plan")!.values).toEqual([["Week", "Owner"], ["1", "Aina"]]);
    expect(titles()).toContain("All candidates");
    const saved = JSON.parse((h.sql.prepare("SELECT value FROM settings WHERE key='sheet_sync_tabs'").get() as any).value);
    expect(saved.spreadsheet).toBe(SHEET);
  });

  it("shows the Interview and the status", async () => {
    await h.call("/api/public/applications", { method: "POST", body: applicationForm() });
    const [id] = appIds();
    await h.call(`/api/admin/applications/${id}`, { method: "PATCH", user: ADMIN, json: { status: "shortlisted" } });
    h.insert("interviews", {
      id: "iv-1", application_id: id, start_at: Date.UTC(2030, 0, 7, 2, 0), duration_min: 60, mode: "online", status: "scheduled",
      owner_staff_id: "s-admin", calendar_event_id: "ev1", sync_status: "synced", created_by: ADMIN, created_at: 1, updated_at: 1,
    });
    h.insert("interview_interviewers", { interview_id: "iv-1", staff_id: "s-int" });
    await run();
    expect(col("All candidates", "Interview")).toEqual(["2030-01-07 10:00 · Online"]);
    expect(col("All candidates", "Status")).toEqual(["Shortlist"]);
  });

  it("skips unchanged runs, follows job renames and empties the tab when the last candidate is deleted", async () => {
    await h.call("/api/public/applications", { method: "POST", body: applicationForm() });
    expect((await syncToSheetIfChanged(h.env))?.ok).toBe(true);
    const calls = s.state.requests.length;
    expect(await syncToSheetIfChanged(h.env)).toBeNull();
    expect(s.state.requests.length).toBe(calls);

    h.sql.prepare("UPDATE jobs SET title='Ops Lead' WHERE id='job-1'").run();
    await syncToSheetIfChanged(h.env);
    expect(titles()).toEqual(["All candidates"]);
    expect(col("All candidates", "Job")).toEqual(["Ops Lead"]);

    const candidateId = (h.sql.prepare("SELECT candidate_id FROM applications").get() as any).candidate_id;
    expect((await h.call(`/api/admin/candidates/${candidateId}`, { method: "DELETE", user: ADMIN })).status).toBe(200);
    expect((await syncToSheetIfChanged(h.env))?.rows).toBe(0);
    expect(titles()).toEqual(["All candidates"]);
    expect(s.tab("All candidates")!.values).toHaveLength(1);
  });

  it("never touches tabs someone else made, even with the same name", async () => {
    s.state.tabs.push(newTab(7, "all candidates", [["Name", "Notes"], ["Mine", "keep"]]), newTab(8, "My pivot", [["x"]]));
    await h.call("/api/public/applications", { method: "POST", body: applicationForm() });
    expect((await run()).data.sheet_sync.last.ok).toBe(true);
    expect(s.tab("all candidates")!.values).toEqual([["Name", "Notes"], ["Mine", "keep"]]);
    expect(s.tab("My pivot")!.values).toEqual([["x"]]);
    expect(col("All candidates (sync)", "Name")).toHaveLength(1);
    expect(titles()).toEqual(["All candidates (sync)", "all candidates", "My pivot"]);
    await h.call(`/api/admin/applications/${appIds()[0]}`, { method: "PATCH", user: ADMIN, json: { status: "rejected" } });
    expect((await run()).data.sheet_sync.last.ok).toBe(true);
    expect(s.tab("all candidates")!.values).toEqual([["Name", "Notes"], ["Mine", "keep"]]);
    expect(col("All candidates (sync)", "Status")).toEqual(["Rejected"]);
  });

  it("keeps a non-empty Sheet1 and clears rows left from a longer earlier sync", async () => {
    s.state.tabs[0].values = [["notes"]];
    await h.call("/api/public/applications", { method: "POST", body: applicationForm() });
    await h.call("/api/public/applications", { method: "POST", body: applicationForm({ email: "b@example.test" }) });
    await run();
    expect(titles()).toContain("Sheet1");
    const candidateId = (h.sql.prepare("SELECT candidate_id FROM applications ORDER BY submitted_at LIMIT 1").get() as any).candidate_id;
    await h.call(`/api/admin/candidates/${candidateId}`, { method: "DELETE", user: ADMIN });
    expect((await run()).data.sheet_sync.last.ok).toBe(true);
    expect(s.tab("All candidates")!.values).toHaveLength(2);
    expect(s.tab("Sheet1")!.values).toEqual([["notes"]]);
  });

  it("in HR's workbook: adds its tab first once, leaves HR's tabs and tab order alone, and removes old per-job tabs it made", async () => {
    // HR's workbook, with a per-job tab this system made before 2026-12-09 (tracked) and HR's own tabs.
    s.state.tabs = [
      newTab(0, "Form responses 5", [["Timestamp", "Email"], ["1/1/2026", "x@example.test"]]),
      newTab(11, "AS - Hiring Form", [["Form Date", "Full Name"], ["10/7/2026", "Lim"]]),
      newTab(12, "Operations Executive", [["Submitted", "Name"]]),
    ];
    h.insert("settings", { key: "sheet_sync_tabs", value: JSON.stringify({ spreadsheet: SHEET, tabs: { "job:job-1": 12 } }) });
    await h.call("/api/public/applications", { method: "POST", body: applicationForm() });
    expect((await run()).data.sheet_sync.last).toMatchObject({ ok: true, rows: 1, tabs: 1 });
    expect(titles()).toEqual(["All candidates", "Form responses 5", "AS - Hiring Form"]);
    expect(s.tab("AS - Hiring Form")!.values).toEqual([["Form Date", "Full Name"], ["10/7/2026", "Lim"]]);
    expect(s.tab("Form responses 5")!.values).toEqual([["Timestamp", "Email"], ["1/1/2026", "x@example.test"]]);

    // HR drags "All candidates" to the end; later syncs keep it there.
    const ours = s.tab("All candidates")!;
    s.state.tabs = [...s.state.tabs.filter((t) => t !== ours), ours];
    await h.call("/api/public/applications", { method: "POST", body: applicationForm({ email: "b@example.test" }) });
    expect((await run()).data.sheet_sync.last).toMatchObject({ ok: true, rows: 2 });
    expect(titles()).toEqual(["Form responses 5", "AS - Hiring Form", "All candidates"]);
    expect(s.tab("All candidates")!.values).toHaveLength(3);
  });

  it("records a clear error when the sheet is not shared, and retries next time", async () => {
    s.state.deny = true;
    const r = await run();
    expect(r.data.sheet_sync.last).toMatchObject({ ok: false, code: "SHEETS_NO_ACCESS" });
    expect(r.data.sheet_sync.last.error).toContain("does not have permission");
    s.state.deny = false;
    expect((await syncToSheetIfChanged(h.env))?.ok).toBe(true);
  });

  it("does nothing until the key is set, only admins can run it, and the key never leaves the server", async () => {
    const bare = harness();
    try {
      expect(await syncToSheetIfChanged(bare.env)).toBeNull();
      const r = await bare.call("/api/admin/settings", { user: ADMIN });
      expect(r.data.sheet_sync).toMatchObject({ configured: false, has_key: false });
    } finally {
      bare.close();
    }
    expect((await h.call("/api/admin/sheet-sync/run", { method: "POST", user: "hod@example.test" })).status).toBe(403);
    const r = await h.call("/api/admin/settings", { user: ADMIN });
    expect(r.data.sheet_sync.service_account).toBe("sync@test-project.iam.gserviceaccount.com");
    expect(JSON.stringify(r.data)).not.toContain("PRIVATE KEY");
  });

  it("runs from the 10-minute cron without running the daily backup", async () => {
    const waits: Promise<unknown>[] = [];
    await workerDefault.scheduled!({ cron: "*/10 * * * *" } as any, h.env, { waitUntil: (p: Promise<unknown>) => waits.push(p) } as any);
    await Promise.all(waits);
    expect(h.sql.prepare("SELECT value FROM settings WHERE key='sheet_sync_last'").get()).toBeTruthy();
    expect(h.sql.prepare("SELECT value FROM settings WHERE key='last_backup'").get()).toBeUndefined();
  });
});
