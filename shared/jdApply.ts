// The JD helper's result and how it is put into the job editor form. No browser APIs here, so it is testable.

import { MAX_ITEMS, type JobContent, type Lang, type ListSection } from "./jobs";

export interface JdResult {
  title: Record<Lang, string>;
  content: JobContent;
  unplaced: string[];
  hints: { salary: string; location: string; closing_date: string; employment_type: string; how_to_apply: string };
}

export type Part = "title" | "summary" | ListSection;
export interface ApplyChoice {
  parts: { part: Part; lang: Lang }[];
  /** Lists: add after existing items, or replace them. */
  mode: "append" | "replace";
}

/** Puts the chosen parts of an AI result into the form's title/content. Pure, so it can be tested. */
export function applyJd(
  current: { title: string; title_en: string; content: JobContent },
  r: JdResult,
  choice: ApplyChoice,
): { title: string; title_en: string; content: JobContent; dropped: number } {
  const next = { title: current.title, title_en: current.title_en, content: structuredClone(current.content), dropped: 0 };
  for (const { part, lang } of choice.parts) {
    if (part === "title") {
      if (r.title[lang]) next[lang === "zh" ? "title" : "title_en"] = r.title[lang];
    } else if (part === "summary") {
      if (r.content.summary[lang]) next.content.summary[lang] = r.content.summary[lang];
    } else {
      const add = r.content[part][lang];
      if (!add.length) continue;
      const base = choice.mode === "replace" ? [] : next.content[part][lang];
      const merged = [...new Set([...base, ...add])];
      next.dropped += Math.max(0, merged.length - MAX_ITEMS);
      next.content[part][lang] = merged.slice(0, MAX_ITEMS);
    }
  }
  return next;
}

