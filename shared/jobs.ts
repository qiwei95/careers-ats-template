// Job content model shared by the Worker, the public pages and the admin editor.

export type Lang = "zh" | "en";
export const LANGS: Lang[] = ["zh", "en"];

export const LIST_SECTIONS = ["responsibilities", "requirements", "nice_to_have", "benefits"] as const;
export type ListSection = (typeof LIST_SECTIONS)[number];

export interface JobContent {
  summary: Record<Lang, string>;
  responsibilities: Record<Lang, string[]>;
  requirements: Record<Lang, string[]>;
  nice_to_have: Record<Lang, string[]>;
  benefits: Record<Lang, string[]>;
}

export const MAX_ITEMS = 20;
export const MAX_ITEM_LENGTH = 300;

export const WORK_ARRANGEMENTS = ["onsite", "hybrid", "remote"] as const;
export type WorkArrangement = (typeof WORK_ARRANGEMENTS)[number];

/** Paths that can never be used as job codes, because the site uses them. */
export const RESERVED_SLUGS = new Set([
  "en", "zh", "jobs", "apply", "admin", "api", "privacy", "talent-pool", "brand", "assets",
  "cdn-cgi", "book", "favicon.ico", "robots.txt", "sitemap.xml", "index.html", "_headers", "static", "login", "logout",
]);

export function emptyContent(): JobContent {
  return {
    summary: { zh: "", en: "" },
    responsibilities: { zh: [], en: [] },
    requirements: { zh: [], en: [] },
    nice_to_have: { zh: [], en: [] },
    benefits: { zh: [], en: [] },
  };
}

// Numbers and letters count as list markers only when a space follows, so "13.5 个月" or "e.g." stay intact.
const BULLET = /^\s*(?:[-–—•·*▪◦●○]\s*|\d{1,2}[.)]\s+|\d{1,2}、\s*|[a-zA-Z][.)]\s+|[（(]\d{1,2}[)）]\s*)/;

/** Turns pasted text into clean list items: one per line, leading bullets/numbers removed. */
export function splitToItems(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(BULLET, "").trim())
    .filter(Boolean)
    .map((line) => line.slice(0, MAX_ITEM_LENGTH));
}

export function cleanItems(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((x) => (typeof x === "string" ? x.replace(BULLET, "").replace(/\s+/g, " ").trim().slice(0, MAX_ITEM_LENGTH) : ""))
    .filter(Boolean)
    .slice(0, MAX_ITEMS);
}

export function normalizeContent(raw: unknown): JobContent {
  const c = emptyContent();
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  for (const lang of LANGS) {
    c.summary[lang] = typeof r.summary?.[lang] === "string" ? r.summary[lang].trim().slice(0, 600) : "";
    for (const s of LIST_SECTIONS) c[s][lang] = cleanItems(r[s]?.[lang]);
  }
  return c;
}

/** Jobs created before v1.2 only had two free-text fields. */
export function legacyContent(description: string, requirements: string): JobContent {
  const c = emptyContent();
  const desc = splitToItems(description || "");
  c.summary.zh = desc.length > 1 ? desc[0] : "";
  c.responsibilities.zh = desc.length > 1 ? desc.slice(1) : desc;
  c.requirements.zh = splitToItems(requirements || "");
  return c;
}

export function parseContent(json: string | null | undefined, description = "", requirements = ""): JobContent {
  if (json) {
    try {
      return normalizeContent(JSON.parse(json));
    } catch {
      /* fall through */
    }
  }
  return legacyContent(description, requirements);
}

export interface LocalizedContent {
  summary: string;
  responsibilities: string[];
  requirements: string[];
  nice_to_have: string[];
  benefits: string[];
  /** True when at least one shown field fell back to Chinese while English was requested. */
  fellBack: boolean;
  /** True when no English content exists at all. */
  noEnglish: boolean;
}

/** English falls back to Chinese per field, never showing an empty section that has Chinese content. */
export function localize(c: JobContent, lang: Lang, defaultBenefits?: Record<Lang, string[]>): LocalizedContent {
  let fellBack = false;
  const pickText = (v: Record<Lang, string>) => {
    if (lang === "en" && !v.en && v.zh) fellBack = true;
    return lang === "en" ? v.en || v.zh : v.zh || v.en;
  };
  const pickList = (v: Record<Lang, string[]>) => {
    if (lang === "en" && !v.en.length && v.zh.length) fellBack = true;
    return lang === "en" ? (v.en.length ? v.en : v.zh) : v.zh.length ? v.zh : v.en;
  };
  const benefits = defaultBenefits ? pickList(defaultBenefits) : pickList(c.benefits);
  const noEnglish =
    !c.summary.en && LIST_SECTIONS.every((s) => !c[s].en.length) && (!defaultBenefits || !defaultBenefits.en.length);
  return {
    summary: pickText(c.summary),
    responsibilities: pickList(c.responsibilities),
    requirements: pickList(c.requirements),
    nice_to_have: pickList(c.nice_to_have),
    benefits,
    fellBack,
    noEnglish,
  };
}

/** Problems that stop a job from being opened. Empty means OK. */
export function openingProblems(title: string, c: JobContent): string[] {
  const out: string[] = [];
  if (!title.trim()) out.push("Job title");
  if (!c.summary.zh.trim()) out.push("Job summary (Chinese)");
  if (!c.responsibilities.zh.length) out.push("Responsibilities (at least 1 item in Chinese)");
  if (!c.requirements.zh.length) out.push("Requirements (at least 1 item in Chinese)");
  return out;
}

/** Portfolio upload: what we accept and how big. The server checks the real file content too. */
export const MAX_PORTFOLIO_BYTES = 25 * 1024 * 1024;
// No ZIP: HR would have to unpack an unknown archive on their own computer.
export const PORTFOLIO_EXTS = ["pdf", "pptx", "jpg", "jpeg", "png"];

export const DRIVE_LINK = /^https:\/\/(drive|docs)\.google\.com\/[^\s]+$/i;
