// Checks the v2 application fields (details, per-job answers, ad source) and returns clean values,
// or the names of the fields that need fixing.

import {
  AFTER_INTERN,
  AGE_RANGES,
  EMPLOYMENT_STATUS,
  HEARD_FROM,
  PT_DAYS,
  PT_SLOTS,
  START_WHEN,
  STATES,
  WHY_MIN,
  YES_NO,
  jobTypes,
  pick,
  sectionsFor,
  trackChoices,
  type ApplicationDetails,
  type Option,
  type Question,
  type SavedAnswer,
} from "../shared/form";
import type { Lang } from "../shared/jobs";

const SOURCE_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "ref"] as const;

function parseJson(raw: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

const text = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, max) : "";
const line = (v: unknown, max: number) => text(v, max).replace(/\s+/g, " ");
const oneOf = (v: unknown, list: Option[]) => (typeof v === "string" && list.some(([x]) => x === v) ? v : "");
const manyOf = (v: unknown, list: Option[]) =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && list.some(([o]) => o === x)))] : [];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (v: string) => DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

function money(v: unknown, max: number): number | null {
  if (v === "" || v === null || v === undefined) return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n) : NaN;
}

/** Only the ad parameters we expect, each short and plain. Nothing else is kept. */
export function cleanSource(raw: string) {
  const r = parseJson(raw);
  const out: Record<string, string> = {};
  for (const k of SOURCE_KEYS) {
    const v = line(r[k], 200);
    if (v) out[k] = v;
  }
  return out;
}

export function checkDetails(
  raw: string,
  job: { employment_type: string; employment_types?: string | null; kind: string },
): { details: ApplicationDetails; bad: string[] } {
  const r = parseJson(raw);
  const bad: string[] = [];
  const types = jobTypes(job);
  const choices = trackChoices(types);
  const track = choices.length ? (choices.includes(r.track as never) ? String(r.track) : "") : types[0];
  if (!track) bad.push("track");
  const sec = sectionsFor(types, track);

  const d: ApplicationDetails = {
    preferred_name: line(r.preferred_name, 60),
    age_range: oneOf(r.age_range, AGE_RANGES),
    state: oneOf(r.state, STATES),
    area: line(r.area, 80),
    track,
    why_join: text(r.why_join, 3000),
    heard_from: manyOf(r.heard_from, HEARD_FROM),
    referred_by: "",
  };
  if (!d.age_range) bad.push("age_range");
  if (!d.state) bad.push("state");
  if (!d.area) bad.push("area");
  if ([...(d.why_join || "")].length < WHY_MIN) bad.push("why_join");
  if (!d.heard_from!.length) bad.push("heard_from");
  if (d.heard_from!.includes("friend")) d.referred_by = line(r.referred_by, 120);

  if (sec.work) {
    d.employment_status = oneOf(r.employment_status, EMPLOYMENT_STATUS);
    d.start_when = oneOf(r.start_when, START_WHEN);
    if (!d.employment_status) bad.push("employment_status");
    if (!d.start_when) bad.push("start_when");
  }
  if (sec.monthly) {
    d.salary_monthly = money(r.salary_monthly, 100000);
    if (Number.isNaN(d.salary_monthly)) bad.push("salary_monthly");
  }
  if (sec.partTime) {
    d.pt_days = oneOf(r.pt_days, PT_DAYS);
    d.pt_slots = manyOf(r.pt_slots, PT_SLOTS);
    d.salary_hourly = money(r.salary_hourly, 2000);
    if (!d.pt_days) bad.push("pt_days");
    if (!d.pt_slots.length) bad.push("pt_slots");
    if (Number.isNaN(d.salary_hourly)) bad.push("salary_hourly");
  }
  if (sec.intern) {
    d.school = line(r.school, 160);
    d.course = line(r.course, 160);
    d.intern_start = line(r.intern_start, 10);
    d.intern_end = line(r.intern_end, 10);
    d.after_intern = oneOf(r.after_intern, AFTER_INTERN);
    if (!d.school) bad.push("school");
    if (!d.course) bad.push("course");
    if (!isDate(d.intern_start)) bad.push("intern_start");
    if (!isDate(d.intern_end) || (isDate(d.intern_start) && d.intern_end < d.intern_start)) bad.push("intern_end");
    if (!d.after_intern) bad.push("after_intern");
  }
  return { details: d, bad };
}

/** Answers to the job's own questions, saved together with the question text (Chinese first). */
export function checkAnswers(raw: string, questions: Question[], lang: Lang): { answers: SavedAnswer[]; bad: string[] } {
  const r = parseJson(raw);
  const answers: SavedAnswer[] = [];
  const bad: string[] = [];
  for (const q of questions) {
    const v = r[q.id];
    let answer: string | string[] = "";
    if (q.type === "short") answer = line(v, 300);
    else if (q.type === "long") answer = text(v, 3000);
    else {
      const opts = (q.type === "yes_no" ? YES_NO : q.options).map((x) => pick(x, "zh"));
      if (q.type === "multi") answer = Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && opts.includes(x)))] : [];
      else answer = typeof v === "string" && opts.includes(v) ? v : "";
    }
    const empty = Array.isArray(answer) ? !answer.length : !answer;
    if (q.required && empty) bad.push(`q_${q.id}`);
    if (!empty) answers.push({ id: q.id, type: q.type, label: pick(q.label, "zh") || pick(q.label, lang), answer });
  }
  return { answers, bad };
}
