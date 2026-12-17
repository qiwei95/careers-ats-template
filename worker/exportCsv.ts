// CSV export of applications, laid out close to the old "97 Hiring Candidate Database" sheet.

import {
  AFTER_INTERN,
  AGE_RANGES,
  EMPLOYMENT_STATUS,
  HEARD_FROM,
  PT_DAYS,
  PT_SLOTS,
  START_WHEN,
  STATES,
  adminAnswerText,
  optionLabel,
  trackLabel,
  type ApplicationDetails,
  type Option,
  type SavedAnswer,
} from "../shared/form";
import { APPLICATION_STATUS_LABELS, type ApplicationStatus } from "../shared/labels";
import { BRAND, TZ_OFFSET_MS } from "../shared/brand";

const SCREEN_RESULT: Record<string, string> = { pass: "Pass", hold: "On hold", fail: "Fail" };

function obj<T>(raw: unknown, fallback: T): T {
  try {
    return typeof raw === "string" && raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** One CSV cell. Text that Excel would run as a formula gets a leading apostrophe. */
export function cell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^\+\d{6,}$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const many = (list: Option[], values: string[] | undefined) => (values || []).map((v) => optionLabel(list, v, "en")).join(", ");
const malaysiaTime = (t: number) => new Date(t + TZ_OFFSET_MS).toISOString().slice(0, 16).replace("T", " ");

export const EXPORT_COLUMNS = [
  "Submitted on", "Status", "Job", "Employment type", "Full name", "Preferred name", "Email", "Phone", "Age range", "State", "Area",
  "How they heard about us", "Referred by", "Resume", "Portfolio", "Employment status", "Earliest start date", `Expected monthly salary (${BRAND.currency})`, `Expected hourly pay (${BRAND.currency})`,
  "Part-time days per week", "Part-time availability", "School", "Course", "Internship start date", "Internship end date", "Plans after internship", "Answers to job questions",
  "Why they want to join", "Candidate notes", "Ad platform", "Placement", "Campaign", "Ad set", "Ad", "Phone screen result", "Phone screen notes",
  "Average values score", "Admin link",
];

/** The query behind the CSV export. `clause` is a WHERE clause or "". */
export function exportSql(clause: string) {
  return `SELECT a.*, j.title AS job_title, COALESCE(a.applicant_name, c.name) AS name, c.email, COALESCE(a.applicant_phone, c.phone) AS phone,
            COALESCE(a.applicant_portfolio, c.portfolio_url) AS portfolio_url,
            (SELECT ROUND(AVG(f.values_score),1) FROM interview_feedback f JOIN interviews i ON i.id=f.interview_id
              WHERE i.application_id=a.id AND f.values_score IS NOT NULL) AS values_avg
     FROM applications a JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id
     ${clause} ORDER BY a.submitted_at DESC, a.id`;
}

export function exportCsv(rows: Record<string, any>[], adminOrigin: string): string {
  return "\uFEFF" + [EXPORT_COLUMNS, ...rows.map((r) => exportRow(r, adminOrigin))].map((line) => line.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** One application as plain cell values (no CSV escaping). */
export function exportRow(r: Record<string, any>, adminOrigin: string): (string | number)[] {
  {
    const d = obj<ApplicationDetails>(r.details_json, {});
    const answers = obj<SavedAnswer[]>(r.answers_json, []);
    const src = obj<Record<string, string>>(r.source_json, {});
    const screen = obj<Record<string, any>>(r.screen_json, {});
    const link = `${adminOrigin}/admin/applications/${r.id}`;
    const resume = r.resume_link || (r.resume_key ? `${adminOrigin}/api/admin/applications/${r.id}/resume` : "");
    return [
        malaysiaTime(r.submitted_at),
        APPLICATION_STATUS_LABELS[r.status as ApplicationStatus] || r.status,
        r.job_title,
        d.track ? trackLabel(d.track, "en") : "",
        r.name,
        d.preferred_name,
        r.email,
        r.phone,
        optionLabel(AGE_RANGES, d.age_range, "en"),
        optionLabel(STATES, d.state, "en"),
        d.area,
        many(HEARD_FROM, d.heard_from),
        d.referred_by,
        resume,
        r.portfolio_url || (r.portfolio_key ? `${adminOrigin}/api/admin/applications/${r.id}/portfolio` : ""),
        optionLabel(EMPLOYMENT_STATUS, d.employment_status, "en"),
        optionLabel(START_WHEN, d.start_when, "en"),
        d.salary_monthly ?? "",
        d.salary_hourly ?? "",
        optionLabel(PT_DAYS, d.pt_days, "en"),
        many(PT_SLOTS, d.pt_slots),
        d.school,
        d.course,
        d.intern_start,
        d.intern_end,
        optionLabel(AFTER_INTERN, d.after_intern, "en"),
        answers.map((a) => `${a.label}: ${adminAnswerText(a)}`).join("\n"),
        d.why_join,
        r.note_from_candidate,
        src.utm_source,
        src.utm_medium,
        src.utm_campaign,
        src.utm_term,
        src.utm_content,
        SCREEN_RESULT[screen.result] || "",
        screen.summary,
        r.values_avg ?? "",
        link,
      ].map((v) => (v === undefined || v === null ? "" : v));
  }
}
