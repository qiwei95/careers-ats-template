// job description help in the job editor.
//  - split: HR pastes a whole JD; the AI sorts it into title, summary, responsibilities, requirements, nice to have
//    and benefits, keeping the original wording, and (optionally) translates into the other language.
//  - draft: HR gives a title and a few notes; the AI writes a first draft of every section.
// Nothing is saved here: the editor shows a preview, HR picks what to apply, then saves as usual.

import type { Context, Hono } from "hono";
import { z } from "zod";
import { requireRole } from "./auth";
import { aiJson } from "./ai";
import { MAX_ITEMS, cleanItems, normalizeContent, type JobContent } from "../shared/jobs";
import { EMPLOYMENT_LABELS, EMPLOYMENT_TYPES } from "../shared/form";
import type { Env, Staff } from "./types";
import { BRAND } from "../shared/brand";

type App = { Bindings: Env; Variables: { user: Staff } };
type C = Context<App>;
type BodyFn = <T extends z.ZodTypeAny>(c: C, schema: T) => Promise<z.infer<T>>;

const bi = (desc: string) => ({
  type: "object",
  additionalProperties: false,
  required: ["zh", "en"],
  properties: { zh: { type: "string", description: `${desc} (Simplified Chinese)` }, en: { type: "string", description: `${desc} (English)` } },
});
const biList = (desc: string) => ({
  type: "object",
  additionalProperties: false,
  required: ["zh", "en"],
  properties: {
    zh: { type: "array", items: { type: "string" }, description: `${desc} (Simplified Chinese), one item per entry` },
    en: { type: "array", items: { type: "string" }, description: `${desc} (English), one item per entry` },
  },
});

/** Structured Outputs schema: every field is required, empty when there is nothing for it. */
export const JD_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "summary", "responsibilities", "requirements", "nice_to_have", "benefits", "unplaced", "hints"],
  properties: {
    title: bi("Job title"),
    summary: bi("1–3 sentence job summary"),
    responsibilities: biList("What the person will do"),
    requirements: biList("Must-have requirements"),
    nice_to_have: biList("Optional, nice-to-have requirements"),
    benefits: biList("Benefits specific to this job"),
    unplaced: { type: "array", items: { type: "string" }, description: "Lines from the pasted text that fit no section" },
    hints: {
      type: "object",
      additionalProperties: false,
      required: ["salary", "location", "closing_date", "employment_type", "how_to_apply"],
      properties: {
        salary: { type: "string", description: "Salary mentioned in the text, as written; empty if none" },
        location: { type: "string", description: "Work location mentioned; empty if none" },
        closing_date: { type: "string", description: "Application deadline mentioned; empty if none" },
        employment_type: { type: "string", description: "Full-time / part-time / internship / contract if mentioned; empty if none" },
        how_to_apply: { type: "string", description: "Contact or how-to-apply instructions in the text; empty if none" },
      },
    },
  },
};

interface Bi {
  zh: string;
  en: string;
}
interface BiList {
  zh: string[];
  en: string[];
}
export interface JdReply {
  title: Bi;
  summary: Bi;
  responsibilities: BiList;
  requirements: BiList;
  nice_to_have: BiList;
  benefits: BiList;
  unplaced: string[];
  hints: { salary: string; location: string; closing_date: string; employment_type: string; how_to_apply: string };
}

const LANGUAGE_RULES = `Chinese means Simplified Chinese as used in Malaysia (马来西亚华文, simplified characters; keep common English workplace words such as Excel, Canva, KPI, Social Media as they are). English means plain Malaysian/British English.`;

const SPLIT_SYSTEM = `You sort a job description into the sections of ${BRAND.name}'s careers site (${BRAND.name} is ${BRAND.about}).
Rules:
- Keep the original wording. Do not add, invent, improve or summarise content. Only remove bullets, numbering and extra spaces.
- One list item per responsibility / requirement / benefit. At most ${MAX_ITEMS} items per section; each item under 300 characters.
- "summary": copy the JD's introduction (1–3 sentences) if it has one; otherwise leave it empty.
- "requirements" = must-haves. "nice_to_have" = items described as a plus, preferred, advantage, 加分, 优先.
- Salary, work location, deadline, employment type and how-to-apply instructions do not go into any section: put them into "hints", as written.
- Anything that fits nowhere (company boilerplate, equal-opportunity text, headings) goes into "unplaced", as written.
- ${LANGUAGE_RULES}
- Put each piece of text under the language it is written in. Mixed Chinese/English lines go under the main language of the line.`;

const TRANSLATE_RULE = `- Then fill the OTHER language too, with a faithful, natural translation of exactly the same items (same number of items, same order). Do not add anything in translation.`;
const NO_TRANSLATE_RULE = `- Do not translate. Leave the other language's fields empty ("" or []).`;

const DRAFT_SYSTEM = `You write a first-draft job description for ${BRAND.name} (${BRAND.about}) for HR to review and edit.
Rules:
- Use only what HR gives you plus common, reasonable duties for this kind of role. Do not invent facts about ${BRAND.name}, salary, numbers, targets, working hours, locations or specific benefits.
- Warm, clear and direct. Short list items (one idea each, under 200 characters). No buzzwords, no exclamation marks.
- summary: 1–2 sentences on what the role is for. responsibilities: 4–7 items. requirements: 3–6 items. nice_to_have: 1–4 items.
- benefits: only benefits HR mentions in the notes; otherwise empty lists (the company's standard benefits are added separately).
- Fill both Chinese and English with the same content (same number of items, same order).
- "unplaced" is always empty. "hints" are all empty strings.
- ${LANGUAGE_RULES}`;

export interface JdResult {
  title: Bi;
  content: JobContent;
  unplaced: string[];
  hints: JdReply["hints"];
}

/** Trims whatever the model returned to the editor's limits. */
export function cleanJdReply(x: JdReply): JdResult {
  const str = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
  const h = (x.hints || {}) as Partial<JdReply["hints"]>;
  return {
    title: { zh: str(x.title?.zh, 120), en: str(x.title?.en, 120) },
    content: normalizeContent(x),
    unplaced: cleanItems(x.unplaced).slice(0, 30),
    hints: {
      salary: str(h.salary, 200),
      location: str(h.location, 200),
      closing_date: str(h.closing_date, 100),
      employment_type: str(h.employment_type, 100),
      how_to_apply: str(h.how_to_apply, 300),
    },
  };
}

export function registerJdRoutes(app: Hono<App>, body: BodyFn) {
  app.post("/api/admin/jobs/ai/split", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin", "hod"]);
    const data = await body(c, z.object({ text: z.string().trim().min(30).max(20000), translate: z.boolean().default(true) }));
    const reply = await aiJson<JdReply>(c.env, {
      feature: "jd_split",
      actor: u.email,
      system: `${SPLIT_SYSTEM}\n${data.translate ? TRANSLATE_RULE : NO_TRANSLATE_RULE}`,
      user: `Job description to sort:\n"""\n${data.text}\n"""`,
      schemaName: "job_description",
      schema: JD_SCHEMA,
    });
    return c.json(cleanJdReply(reply));
  });

  app.post("/api/admin/jobs/ai/draft", async (c) => {
    const u = c.get("user");
    requireRole(u, ["admin", "hod"]);
    const data = await body(
      c,
      z.object({
        title: z.string().trim().min(2).max(120),
        department: z.string().trim().max(80).default(""),
        employment_types: z.array(z.enum(EMPLOYMENT_TYPES)).max(4).default([]),
        notes: z.string().trim().max(3000).default(""),
      }),
    );
    const types = data.employment_types.map((t) => EMPLOYMENT_LABELS[t].en).join(", ");
    const reply = await aiJson<JdReply>(c.env, {
      feature: "jd_draft",
      actor: u.email,
      system: DRAFT_SYSTEM,
      user: [
        `Job title: ${data.title}`,
        data.department && `Department: ${data.department}`,
        types && `Employment type: ${types}`,
        data.notes ? `HR's notes (key requirements, duties, anything special):\n"""\n${data.notes}\n"""` : "HR gave no extra notes.",
      ]
        .filter(Boolean)
        .join("\n"),
      schemaName: "job_description",
      schema: JD_SCHEMA,
    });
    return c.json(cleanJdReply(reply));
  });
}
