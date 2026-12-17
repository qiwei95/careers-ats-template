// One-way copy of every application into HR's Google Sheet ("97 Hiring Candidate Database" since 2026-12-09,
// a workbook full of HR's own tabs). Layout (worker/sheetLayout.ts): one "All candidates" tab. The tracker is
// the source of truth: the tab it owns is rewritten, so edits there are overwritten and deleted candidates
// disappear. It only adds, renames, moves or deletes tabs it created itself (ids kept in settings
// "sheet_sync_tabs"); HR's tabs are never written, renamed, moved or deleted.
//
// Signs in with a Google service account (secret GOOGLE_SHEETS_SA_KEY, the JSON key file). Share the
// spreadsheet with the service account's email as an Editor.

import { SignJWT, importPKCS8 } from "jose";
import { loadSheetData, type SheetTab } from "./sheetLayout";
import { getSetting, now, putSetting, sha256 } from "./lib";
import type { Env } from "./types";
import { BRAND } from "../shared/brand";

const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
const TAB_NOTE =
  `Copied automatically from the ${BRAND.name} ${BRAND.systemName} about every 10 minutes. Do not edit this tab: changes are overwritten. Make changes in the Applicant Tracking System.`;
/** Even when nothing changed, rewrite once a day (fixes manual edits in the sheet). */
const FULL_SYNC_MS = 24 * 3600000;
/** Header text of the first column of every tab we write; used to recognise our own tabs. */
const FIRST_HEADER = "Submitted";

export class SheetError extends Error {
  constructor(public code: string, message = code) {
    super(message);
  }
}

interface ServiceAccount {
  client_email: string;
  private_key: string;
}

function serviceAccount(env: Env): ServiceAccount | null {
  if (!env.GOOGLE_SHEETS_SA_KEY) return null;
  try {
    const x = JSON.parse(env.GOOGLE_SHEETS_SA_KEY) as Partial<ServiceAccount>;
    return x.client_email && x.private_key ? { client_email: x.client_email, private_key: x.private_key } : null;
  } catch {
    return null;
  }
}

export function sheetSyncConfig(env: Env) {
  const sa = serviceAccount(env);
  return {
    configured: Boolean(sa && env.SHEET_SYNC_SPREADSHEET_ID),
    has_key: Boolean(env.GOOGLE_SHEETS_SA_KEY),
    key_valid: Boolean(sa),
    service_account: sa?.client_email || "",
    spreadsheet_id: env.SHEET_SYNC_SPREADSHEET_ID || "",
  };
}

async function accessToken(sa: ServiceAccount) {
  let key: CryptoKey;
  try {
    key = await importPKCS8(sa.private_key, "RS256");
  } catch {
    throw new SheetError("SHEETS_BAD_KEY", "The service account key could not be read. Set GOOGLE_SHEETS_SA_KEY again.");
  }
  const t = Math.floor(now() / 1000);
  const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/spreadsheets" })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(sa.client_email)
    .setAudience("https://oauth2.googleapis.com/token")
    .setIssuedAt(t)
    .setExpirationTime(t + 3600)
    .sign(key);
  const r = await call("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  if (!r.ok) throw new SheetError("SHEETS_AUTH_FAILED", `Google refused the service account (HTTP ${r.status}).`);
  const x = (await r.json()) as { access_token?: string };
  if (!x.access_token) throw new SheetError("SHEETS_AUTH_FAILED", "Google did not return an access token.");
  return x.access_token;
}

async function call(url: string, init: RequestInit) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    throw new SheetError(timeout ? "SHEETS_TIMEOUT" : "SHEETS_NETWORK", timeout ? "Google Sheets did not respond in time." : "Could not reach Google Sheets.");
  }
}

/** Google's own error text (never contains our key), for the settings page. */
async function googleError(r: Response) {
  try {
    const x = (await r.json()) as { error?: { message?: string } };
    return x.error?.message ? ` Google says: ${x.error.message.slice(0, 200)}` : "";
  } catch {
    return "";
  }
}

async function sheetsApi(token: string, path: string, method: string, body?: unknown) {
  const r = await call(`${SHEETS}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (r.status === 403 || r.status === 404)
    throw new SheetError(
      "SHEETS_NO_ACCESS",
      `The service account cannot open the spreadsheet. Check that the Google Sheets API is enabled and the sheet is shared with the service account email as an Editor.${await googleError(r)}`,
    );
  if (!r.ok) throw new SheetError(`SHEETS_HTTP_${r.status}`, `Google Sheets error (HTTP ${r.status}).${await googleError(r)}`);
  return r.json() as Promise<any>;
}

/** A1 range for a tab, with the tab name quoted. */
const range = (tab: string, cells: string) => `'${tab.replace(/'/g, "''")}'!${cells}`;

/** What the sheet should contain, and a hash of it (to skip syncs when nothing changed). */
async function sheetValues(env: Env) {
  const tabs = await loadSheetData(env);
  return { tabs, rows: tabs[0].rows.length - 1, hash: await sha256(JSON.stringify(tabs)) };
}

export interface SheetSyncResult {
  ok: boolean;
  finished_at: number;
  rows?: number;
  tabs?: number;
  error?: string;
  code?: string;
}

type Values = Awaited<ReturnType<typeof sheetValues>>;
interface Existing {
  sheetId: number;
  title: string;
  rows: number;
  cols: number;
  filtered: boolean;
}

const lower = (s: string) => s.toLowerCase();

/** Rewrites every tab we own. Throws SheetError. */
export async function syncToSheet(env: Env, precomputed?: Values): Promise<SheetSyncResult> {
  const cfg = sheetSyncConfig(env);
  const sa = serviceAccount(env);
  if (!cfg.configured || !sa) throw new SheetError("SHEETS_NOT_CONFIGURED", "Google Sheet sync is not set up yet.");
  const { tabs, rows, hash } = precomputed || (await sheetValues(env));

  const token = await accessToken(sa);
  const id = encodeURIComponent(cfg.spreadsheet_id);
  const api = (path: string, method: string, body?: unknown) => sheetsApi(token, path, method, body);
  const meta = await api(`${id}?fields=sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)),basicFilter(range))`, "GET");
  const existing: Existing[] = (meta.sheets || []).map((s: any) => ({
    sheetId: s.properties.sheetId,
    title: s.properties.title,
    rows: s.properties.gridProperties?.rowCount || 0,
    cols: s.properties.gridProperties?.columnCount || 0,
    filtered: Boolean(s.basicFilter),
  }));
  // The tab ids we created, remembered per spreadsheet: tab ids are small numbers (Sheet1 is 0), so ids saved
  // for another spreadsheet must never be trusted here. The old format (a plain map) belongs to this spreadsheet.
  const savedRaw = await getSetting(env, "sheet_sync_tabs");
  const saved = savedRaw ? JSON.parse(savedRaw) : {};
  const tracked: Record<string, number> =
    saved && typeof saved.spreadsheet === "string" ? (saved.spreadsheet === cfg.spreadsheet_id ? saved.tabs || {} : {}) : saved || {};
  const ownedIds = new Set(Object.values(tracked).filter((sid) => existing.some((e) => e.sheetId === sid)));
  const firstRun = ownedIds.size === 0;
  const headOf = async (title: string) => {
    const r = await api(`${id}/values/${encodeURIComponent(range(title, "A1:B2"))}`, "GET");
    return (r.values || []) as string[][];
  };
  /** True only if the whole tab has no values at all (not just the top-left corner). */
  const isBlank = async (title: string) => {
    const r = await api(`${id}/values/${encodeURIComponent(`'${title.replace(/'/g, "''")}'`)}?majorDimension=ROWS`, "GET");
    return !((r.values || []) as string[][]).some((row) => row.some((v) => String(v ?? "").trim() !== ""));
  };

  // ---- Plan: which existing tab each wanted tab uses, which to add, rename and delete.
  const usedIds = new Set(existing.map((e) => e.sheetId));
  const newId = () => {
    let x: number;
    do x = 1 + Math.floor(Math.random() * 2_000_000_000);
    while (usedIds.has(x));
    usedIds.add(x);
    return x;
  };
  // Requests go out in safe phases (see below), so renames, adds and deletes never clash on a tab name.
  const renames: { sheetId: number; title: string }[] = [];
  const adds: unknown[] = [];
  const nextTracked: Record<string, number> = {};
  const plan: { tab: SheetTab; sheetId: number; title: string; grid: { rows: number; cols: number }; filtered: boolean; fresh: boolean }[] = [];
  // Titles of tabs we do not own: never take their name.
  const foreign = () => existing.filter((e) => !ownedIds.has(e.sheetId)).map((e) => lower(e.title));
  for (const tab of tabs) {
    let title = tab.title;
    const mine = existing.find((e) => e.sheetId === tracked[tab.key] && ownedIds.has(e.sheetId));
    if (mine) {
      while (lower(title) !== lower(mine.title) && foreign().includes(lower(title))) title = `${title} (sync)`;
      if (title !== mine.title) renames.push({ sheetId: mine.sheetId, title });
      plan.push({ tab, sheetId: mine.sheetId, title, grid: { rows: mine.rows, cols: mine.cols }, filtered: mine.filtered, fresh: false });
      nextTracked[tab.key] = mine.sheetId;
      continue;
    }
    // A tab with the same name that we don't own: adopt it only if it is one of ours from before (our header
    // in A1) or completely blank. Anything else is HR's, so ours gets a different name instead.
    const same = existing.find((e) => lower(e.title) === lower(title) && !ownedIds.has(e.sheetId) && !Object.values(nextTracked).includes(e.sheetId));
    if (same) {
      const head = await headOf(same.title);
      if (head[0]?.[0] === FIRST_HEADER || (await isBlank(same.title))) {
        ownedIds.add(same.sheetId);
        plan.push({ tab, sheetId: same.sheetId, title: same.title, grid: { rows: same.rows, cols: same.cols }, filtered: same.filtered, fresh: false });
        nextTracked[tab.key] = same.sheetId;
        continue;
      }
      while (foreign().includes(lower(title)) || plan.some((p) => lower(p.title) === lower(title))) title = `${title} (sync)`;
    }
    const sheetId = newId();
    adds.push({ addSheet: { properties: { sheetId, title, gridProperties: { frozenRowCount: 1 } } } });
    plan.push({ tab, sheetId, title, grid: { rows: 1000, cols: 26 }, filtered: false, fresh: true });
    nextTracked[tab.key] = sheetId;
  }
  // Tabs we own that are no longer wanted (job removed or no applications left).
  const keep = new Set(plan.map((p) => p.sheetId));
  const deletes = [...ownedIds].filter((sid) => !keep.has(sid));
  // First run on a new spreadsheet: remove the empty default "Sheet1".
  if (firstRun)
    for (const e of existing)
      if (!ownedIds.has(e.sheetId) && /^(sheet1|工作表1|工作表 1)$/i.test(e.title) && (await isBlank(e.title)))
        deletes.push(e.sheetId);
  // 1) park every owned tab that changes name or goes away under a unique temporary name, 2) add new tabs,
  // 3) give renamed tabs their final names, 4) put a newly added tab first (only once: if HR moves it later,
  // it stays where they put it), 5) delete (last, so the spreadsheet is never empty).
  const temp = (sid: number) => `__sync_tmp_${sid}`;
  const parked = [...renames.map((r) => r.sheetId), ...deletes.filter((sid) => ownedIds.has(sid))];
  const structure: unknown[] = [
    ...parked.map((sheetId) => ({ updateSheetProperties: { properties: { sheetId, title: temp(sheetId) }, fields: "title" } })),
    ...adds,
    ...renames.map(({ sheetId, title }) => ({ updateSheetProperties: { properties: { sheetId, title }, fields: "title" } })),
    ...plan.flatMap((p, index) => (p.fresh ? [{ updateSheetProperties: { properties: { sheetId: p.sheetId, index }, fields: "index" } }] : [])),
    ...deletes.map((sheetId) => ({ deleteSheet: { sheetId } })),
  ];

  if (structure.length) await api(`${id}:batchUpdate`, "POST", { requests: structure });
  await putSetting(env, "sheet_sync_tabs", JSON.stringify({ spreadsheet: cfg.spreadsheet_id, tabs: nextTracked }));

  // ---- Values. RAW: text is stored as typed, so a value starting with "=" never becomes a formula.
  await api(`${id}/values:batchUpdate`, "POST", {
    valueInputOption: "RAW",
    data: plan.map((p) => ({ range: range(p.title, "A1"), majorDimension: "ROWS", values: p.tab.rows })),
  });

  // ---- Clear leftovers (inside each tab's grid, by tab id) and format: bold frozen header, filter, note.
  const tidy: unknown[] = [];
  for (const p of plan) {
    const height = p.tab.rows.length;
    const width = Math.max(...p.tab.rows.map((r) => r.length));
    const rowsAfter = Math.max(p.grid.rows, height);
    if (height < p.grid.rows) tidy.push({ updateCells: { range: { sheetId: p.sheetId, startRowIndex: height, endRowIndex: p.grid.rows }, fields: "userEnteredValue" } });
    if (width < p.grid.cols)
      tidy.push({ updateCells: { range: { sheetId: p.sheetId, startRowIndex: 0, endRowIndex: rowsAfter, startColumnIndex: width, endColumnIndex: p.grid.cols }, fields: "userEnteredValue" } });
    tidy.push(
      {
        repeatCell: {
          range: { sheetId: p.sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: width },
          cell: { userEnteredFormat: { textFormat: { bold: true }, backgroundColor: { red: 0.91, green: 0.94, blue: 0.98 } } },
          fields: "userEnteredFormat(textFormat,backgroundColor)",
        },
      },
      // Google refuses to freeze every row of a one-row tab.
      ...(rowsAfter > 1
        ? [{ updateSheetProperties: { properties: { sheetId: p.sheetId, gridProperties: { frozenRowCount: 1 } }, fields: "gridProperties.frozenRowCount" } }]
        : []),
      {
        updateCells: {
          range: { sheetId: p.sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 1 },
          rows: [{ values: [{ note: TAB_NOTE }] }],
          fields: "note",
        },
      },
    );
    // Filter buttons on the header, once (re-setting would wipe the filters HR picked).
    if (!p.filtered) tidy.push({ setBasicFilter: { filter: { range: { sheetId: p.sheetId } } } });
    if (p.fresh)
      tidy.push({
        updateDimensionProperties: {
          range: { sheetId: p.sheetId, dimension: "COLUMNS", startIndex: 0, endIndex: width },
          properties: { pixelSize: 160 },
          fields: "pixelSize",
        },
      });
  }
  await api(`${id}:batchUpdate`, "POST", { requests: tidy });

  const result: SheetSyncResult = { ok: true, finished_at: now(), rows, tabs: plan.length };
  await putSetting(env, "sheet_sync_last", JSON.stringify(result));
  await putSetting(env, "sheet_sync_hash", hash);
  return result;
}

/** Runs a sync and records failures instead of throwing. */
export async function syncToSheetSafely(env: Env, precomputed?: Values): Promise<SheetSyncResult> {
  try {
    return await syncToSheet(env, precomputed);
  } catch (e) {
    const code = e instanceof SheetError ? e.code : "SHEETS_FAILED";
    const message = e instanceof SheetError ? e.message : "Sync failed.";
    if (!(e instanceof SheetError)) console.error("Sheet sync failed", e instanceof Error ? e.message : String(e));
    const result: SheetSyncResult = { ok: false, finished_at: now(), code, error: message.slice(0, 300) };
    await putSetting(env, "sheet_sync_last", JSON.stringify(result));
    return result;
  }
}

/** Cron: sync only when something changed, or once a day. Does nothing until the sync is set up. */
export async function syncToSheetIfChanged(env: Env) {
  if (!sheetSyncConfig(env).configured) return null;
  const [current, saved, lastRaw] = await Promise.all([sheetValues(env), getSetting(env, "sheet_sync_hash"), getSetting(env, "sheet_sync_last")]);
  const last = lastRaw ? (JSON.parse(lastRaw) as SheetSyncResult) : null;
  const fresh = last?.ok && now() - last.finished_at < FULL_SYNC_MS;
  if (current.hash === saved && fresh) return null;
  return syncToSheetSafely(env, current);
}

export async function sheetSyncStatus(env: Env) {
  const raw = await getSetting(env, "sheet_sync_last");
  return { ...sheetSyncConfig(env), last: raw ? (JSON.parse(raw) as SheetSyncResult) : null };
}
