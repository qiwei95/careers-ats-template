// Application form v2: job types, option lists, per-job questions and the rules that decide
// which parts of the form a candidate sees. Shared by the Worker, the apply page and the admin.

import type { Lang } from "./jobs";

export type Bi = { zh: string; en: string };
export type Option = readonly [value: string, label: Bi];

export const EMPLOYMENT_TYPES = ["full_time", "part_time", "internship", "contract"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];
export const EMPLOYMENT_LABELS: Record<EmploymentType, Bi> = {
  full_time: { zh: "全职", en: "Full-time" },
  part_time: { zh: "兼职", en: "Part-time" },
  internship: { zh: "实习", en: "Internship" },
  contract: { zh: "合约", en: "Contract" },
};

/** All types a job is open for. Older rows only have the single `employment_type`. */
export function jobTypes(job: { employment_type?: string | null; employment_types?: string | string[] | null }): EmploymentType[] {
  const list = Array.isArray(job.employment_types) ? job.employment_types : (job.employment_types || "").split(",").filter(Boolean);
  const raw = list.length ? list : [job.employment_type || "full_time"];
  const out = EMPLOYMENT_TYPES.filter((t) => raw.includes(t));
  return out.length ? out : ["full_time"];
}

/** Why a set of types can't be saved, or "" when it's fine. */
export function typeSetProblem(types: string[]): string {
  if (!types.length) return "Select at least one employment type.";
  if (types.includes("internship") && types.length > 1) return "Create a separate job for internships. They cannot be combined with other employment types.";
  return "";
}

/** What the candidate is applying as. "either" = any of the job's types. */
export type Track = EmploymentType | "either";
export const EITHER_LABEL: Bi = { zh: "都可以", en: "Either is fine" };

export function trackChoices(types: EmploymentType[]): Track[] {
  return types.length > 1 ? [...types, "either"] : [];
}

export function trackLabel(track: string, lang: Lang) {
  return track === "either" ? EITHER_LABEL[lang] : EMPLOYMENT_LABELS[track as EmploymentType]?.[lang] || track;
}

/** Which parts of section ③ apply for this job and the candidate's choice. */
export function sectionsFor(types: EmploymentType[], track: string) {
  const picked: EmploymentType[] =
    types.length === 1 ? types : track === "either" ? types : types.includes(track as EmploymentType) ? [track as EmploymentType] : [];
  const intern = picked.includes("internship");
  return {
    intern,
    work: picked.length > 0 && !intern,
    monthly: picked.includes("full_time") || picked.includes("contract"),
    partTime: picked.includes("part_time"),
  };
}

const o = (value: string, zh: string, en: string): Option => [value, { zh, en }];

export const AGE_RANGES: Option[] = [
  o("18-22", "18–22 岁", "18–22"),
  o("23-27", "23–27 岁", "23–27"),
  o("28-35", "28–35 岁", "28–35"),
  o("36+", "36 岁以上", "36 and above"),
];

export const STATES: Option[] = [
  o("kl", "吉隆坡", "Kuala Lumpur"),
  o("selangor", "雪兰莪", "Selangor"),
  o("putrajaya", "布城", "Putrajaya"),
  o("n9", "森美兰", "Negeri Sembilan"),
  o("melaka", "马六甲", "Melaka"),
  o("johor", "柔佛", "Johor"),
  o("perak", "霹雳", "Perak"),
  o("penang", "槟城", "Penang"),
  o("kedah", "吉打", "Kedah"),
  o("perlis", "玻璃市", "Perlis"),
  o("pahang", "彭亨", "Pahang"),
  o("terengganu", "登嘉楼", "Terengganu"),
  o("kelantan", "吉兰丹", "Kelantan"),
  o("sabah", "沙巴", "Sabah"),
  o("sarawak", "砂拉越", "Sarawak"),
  o("labuan", "纳闽", "Labuan"),
  o("overseas", "海外", "Outside Malaysia"),
];

export const EMPLOYMENT_STATUS: Option[] = [
  o("employed", "在职", "Currently employed"),
  o("seeking", "在家待业 / 找工中", "Not working / looking for a job"),
  o("freelance", "自由职业", "Freelancing"),
];

export const START_WHEN: Option[] = [
  o("now", "马上", "Immediately"),
  o("2w", "2 周内", "Within 2 weeks"),
  o("1m", "1 个月", "In 1 month"),
  o("2m", "2 个月或以上", "2 months or more"),
];

export const PT_DAYS: Option[] = [o("1-2", "1–2 天", "1–2 days"), o("3-4", "3–4 天", "3–4 days"), o("5+", "5 天以上", "5 days or more")];

export const PT_SLOTS: Option[] = [
  o("weekday_day", "平日白天", "Weekday daytime"),
  o("weekday_night", "平日晚上", "Weekday evenings"),
  o("weekend", "周末", "Weekends"),
];

export const AFTER_INTERN: Option[] = [
  o("graduating", "毕业找正职", "Graduating and looking for a full-time job"),
  o("returning", "回校完成最后学期", "Going back to finish my final semester"),
  o("further_study", "继续深造", "Going on to further studies"),
];

export const HEARD_FROM: Option[] = [
  o("facebook", "Facebook", "Facebook"),
  o("instagram", "Instagram", "Instagram"),
  o("xiaohongshu", "小红书", "Xiaohongshu (RED)"),
  o("website", "官网", "Our website"),
  o("friend", "朋友介绍", "A friend referred me"),
  o("other", "其他", "Other"),
];

export function optionLabel(list: Option[], value: string | undefined | null, lang: Lang = "zh") {
  if (!value) return "";
  return list.find(([v]) => v === value)?.[1][lang] || value;
}

export const WHY_MIN = 30;

/** Everything the candidate tells us besides name, contact and resume. */
export interface ApplicationDetails {
  preferred_name?: string;
  age_range?: string;
  state?: string;
  area?: string;
  track?: string;
  employment_status?: string;
  start_when?: string;
  salary_monthly?: number | null;
  salary_hourly?: number | null;
  pt_days?: string;
  pt_slots?: string[];
  school?: string;
  course?: string;
  intern_start?: string;
  intern_end?: string;
  after_intern?: string;
  why_join?: string;
  heard_from?: string[];
  referred_by?: string;
}

// ---------------------------------------------------------------- Per-job questions

export const QUESTION_TYPES = ["short", "long", "yes_no", "single", "multi"] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  short: "Short answer",
  long: "Long answer",
  yes_no: "Yes / No",
  single: "Single choice",
  multi: "Multiple choice",
};
export const MAX_QUESTIONS = 3;
export const MAX_OPTIONS = 12;

export interface Question {
  id: string;
  type: QuestionType;
  label: Bi;
  options: Bi[];
  required: boolean;
}

export const YES_NO: Bi[] = [
  { zh: "是", en: "Yes" },
  { zh: "否", en: "No" },
];

const clip = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");

/** Clean whatever the editor sent into at most 3 valid questions. */
export function normalizeQuestions(raw: unknown): Question[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Question[] = [];
  for (const r of raw as any[]) {
    if (!r || typeof r !== "object") continue;
    const type = (QUESTION_TYPES as readonly string[]).includes(r.type) ? (r.type as QuestionType) : "long";
    const label = { zh: clip(r.label?.zh, 200), en: clip(r.label?.en, 200) };
    if (!label.zh && !label.en) continue;
    let id = clip(r.id, 24).replace(/[^a-z0-9_-]/gi, "") || `q${out.length + 1}`;
    while (seen.has(id)) id += "x";
    seen.add(id);
    const options =
      type === "single" || type === "multi"
        ? (Array.isArray(r.options) ? r.options : [])
            .map((x: any) => ({ zh: clip(x?.zh, 80), en: clip(x?.en, 80) }))
            .filter((x: Bi) => x.zh || x.en)
            .slice(0, MAX_OPTIONS)
        : [];
    if ((type === "single" || type === "multi") && options.length < 2) continue;
    out.push({ id, type, label, options, required: Boolean(r.required) });
    if (out.length === MAX_QUESTIONS) break;
  }
  return out;
}

export function parseQuestions(json: string | null | undefined): Question[] {
  try {
    return json ? normalizeQuestions(JSON.parse(json)) : [];
  } catch {
    return [];
  }
}

export const pick = (b: Bi, lang: Lang) => (lang === "en" ? b.en || b.zh : b.zh || b.en);

/** What a question answer looks like once saved: the question text travels with it. */
export interface SavedAnswer {
  id: string;
  type: QuestionType;
  label: string;
  answer: string | string[];
}

/** Keep submitted wording, apart from the standard Yes/No choices shown to HR. */
export function adminAnswerText({ type, answer }: SavedAnswer): string {
  if (Array.isArray(answer)) return answer.join(", ");
  if (type === "yes_no") return YES_NO.find((choice) => choice.zh === answer)?.en || answer;
  return answer;
}

const MODULES: Bi[] = [
  { zh: "教学设计 / 项目辅导", en: "Instructional design" },
  { zh: "内容行销", en: "Content marketing" },
  { zh: "视觉设计 / Canva", en: "Graphic & visuals / Canva" },
  { zh: "短视频 / 摄影剪辑", en: "Video production" },
  { zh: "社媒策略与运营", en: "Social media operations" },
  { zh: "付费广告投放（Meta / Google）", en: "Paid ads (Meta / Google)" },
  { zh: "SEO / 数据分析", en: "SEO & analytics" },
  { zh: "网页设计（Webflow / WP）", en: "Web design (Webflow / WP)" },
  { zh: "行销漏斗 / 转化分析", en: "Funnels & conversion" },
];

export const QUESTION_TEMPLATES: { name: string; question: Omit<Question, "id"> }[] = [
  {
    name: "Sales results",
    question: {
      type: "long",
      required: true,
      label: { zh: "写下你过去最成功的销售战绩（越具体越好）", en: "Tell us about your best sales result so far (be specific)" },
      options: [],
    },
  },
  {
    name: "In-person event experience",
    question: {
      type: "long",
      required: true,
      label: { zh: "请说明你过去的线下活动经验（越具体越好）", en: "Tell us about events you have run or helped run (be specific)" },
      options: [],
    },
  },
  {
    name: "Admin or HR experience",
    question: {
      type: "long",
      required: true,
      label: { zh: "请分享你过去的行政或 HR 经验", en: "Tell us about your admin or HR experience" },
      options: [],
    },
  },
  {
    name: "Teaching modules",
    question: { type: "multi", required: true, label: { zh: "你擅长教哪些模块？", en: "Which modules can you teach well?" }, options: MODULES },
  },
  {
    name: "Own transport",
    question: { type: "yes_no", required: true, label: { zh: "你有自备交通（会驾车）吗？", en: "Do you have your own transport (can drive)?" }, options: [] },
  },
];

/** How to greet a candidate in messages: the name they asked to be called ("怎么称呼你"), else their full name. */
export function greetingName(fullName: string, detailsJson?: string | null) {
  try {
    const preferred = String((JSON.parse(detailsJson || "{}") as { preferred_name?: string }).preferred_name || "").trim();
    if (preferred) return preferred;
  } catch {
    /* fall through */
  }
  return String(fullName || "").trim();
}
