// What the synced Google Sheet looks like: a single "All candidates" tab, one line per application, newest
// first (2026-12-09). Pure functions, no Google calls.

import { APPLICATION_STATUS_LABELS, type ApplicationStatus } from "../shared/labels";
import type { Env } from "./types";
import { allPaged } from "./lib";
import { TZ_OFFSET_MS } from "../shared/brand";

export type Cell = string | number;
export interface SheetTab {
  /** Stable id of the tab ("summary"), used to remember which sheet tab is ours. */
  key: string;
  title: string;
  rows: Cell[][];
}

export const SUMMARY_TITLE = "All candidates";

const klTime = (t: number | null | undefined) => (t ? new Date(t + TZ_OFFSET_MS).toISOString().slice(0, 16).replace("T", " ") : "");

interface Interview {
  application_id: string;
  start_at: number;
  mode: string;
  status: string;
}

/** Reads everything the sheet needs in three queries. */
export async function loadSheetData(env: Env, at = Date.now()): Promise<SheetTab[]> {
  const [apps, jobs, interviews] = await Promise.all([
    allPaged(
      env,
      `SELECT a.id, a.job_id, a.status, a.submitted_at, a.updated_at,
              COALESCE(a.applicant_name, c.name) AS name, COALESCE(a.applicant_phone, c.phone) AS phone
       FROM applications a JOIN candidates c ON c.id=a.candidate_id
       ORDER BY a.submitted_at DESC, a.id`,
    ),
    env.DB.prepare("SELECT id, title FROM jobs").all<{ id: string; title: string }>(),
    env.DB.prepare("SELECT application_id, start_at, mode, status FROM interviews WHERE status!='cancelled' ORDER BY start_at").all<Interview>(),
  ]);
  return buildTabs(apps, jobs.results, interviews.results, env.ADMIN_ORIGIN.replace(/\/$/, ""), at);
}

export function buildTabs(
  appRows: Record<string, any>[],
  jobRows: { id: string; title: string }[],
  interviewRows: Interview[],
  origin: string,
  at: number,
): SheetTab[] {
  const jobTitle = new Map(jobRows.map((j) => [j.id, j.title]));
  // Per application: the next upcoming Interview, otherwise the most recent one.
  const active = (i: Interview) => i.start_at >= at && ["scheduled", "confirmed", "reschedule_requested"].includes(i.status);
  const ivByApp = new Map<string, Interview>();
  for (const i of interviewRows) {
    const cur = ivByApp.get(i.application_id);
    const upcoming = active(i);
    const curUpcoming = cur && active(cur);
    if (!cur || (upcoming && (!curUpcoming || i.start_at < cur.start_at)) || (!upcoming && !curUpcoming && i.start_at > cur.start_at))
      ivByApp.set(i.application_id, i);
  }
  const interview = (id: string) => {
    const iv = ivByApp.get(id);
    if (!iv) return "";
    const note = iv.status === "completed" ? " (done)" : iv.status === "no_show" ? " (no show)" : "";
    return `${klTime(iv.start_at)} · ${iv.mode === "online" ? "Online" : "In person"}${note}`;
  };

  // Only what HR needs at a glance: everything else is one click away in the system.
  // Fewer personal details in a shared spreadsheet is also safer.
  type Col = [string, (a: Record<string, any>) => unknown];
  const cols: Col[] = [
    ["Submitted", (a) => klTime(a.submitted_at)],
    ["Job", (a) => jobTitle.get(a.job_id) || ""],
    ["Name", (a) => a.name],
    ["Phone", (a) => a.phone],
    ["Status", (a) => APPLICATION_STATUS_LABELS[a.status as ApplicationStatus] || a.status],
    ["Interview", (a) => interview(a.id)],
    ["Last updated", (a) => klTime(a.updated_at)],
    ["Admin link", (a) => `${origin}/admin/applications/${a.id}`],
  ];
  return [{ key: "summary", title: SUMMARY_TITLE, rows: [cols.map((c) => c[0]), ...appRows.map((a) => cols.map(([, f]) => clean(f(a))))] }];
}

function clean(v: unknown): Cell {
  if (v === undefined || v === null) return "";
  return typeof v === "number" ? v : String(v).slice(0, 49000);
}
