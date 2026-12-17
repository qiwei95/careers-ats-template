// Message flows page (2026-12-02): HR customises what candidates receive without a code change.
// - Email wording stays in the existing "email_templates" setting (only what differs from the defaults).
// - "message_settings": email footer, company signature + logo, the contact WhatsApp number shown in emails,
//   reminder hours and the free-text WhatsApp replies.
// - "wa_template_texts": WhatsApp template wording per kind + language, with versions. A changed text is a NEW
//   template at Meta (<prefix>_<kind>_v<n>): the current one keeps sending while the new one is reviewed,
//   and the system switches over by itself once Meta approves it.

import { EMAIL_KINDS, type EmailKind } from "../shared/emailTemplates";
import {
  AUTO_DEFAULTS,
  AUTO_KINDS,
  BRAND_DEFAULT,
  FOOTER_DEFAULTS,
  REMINDER_HOURS_DEFAULT,
  WA_CODE_VERSION,
  WA_DRAFT_DEFAULTS,
  waDefaultBody,
  waTemplateNameV,
  type AutoKind,
  type EmailBrand,
  type Lang,
} from "../shared/messages";
import { getSetting, putSetting } from "./lib";
import type { Env } from "./types";
import { BRAND } from "../shared/brand";

const LANGS: Lang[] = ["zh", "en"];

// ---------------------------------------------------------------- footer, signature, auto replies

export interface MessageSettings {
  footer: Record<Lang, string>;
  auto: Record<AutoKind, Record<Lang, string>>;
  brand: EmailBrand;
  /** Shown to candidates in emails as {whatsapp_number}; empty = those lines are left out. */
  contact_whatsapp: string;
  reminder_hours: number[];
}

type Stored = Partial<{
  footer: Partial<Record<Lang, string>>;
  auto: Partial<Record<AutoKind, Partial<Record<Lang, string>>>>;
  brand: Partial<EmailBrand>;
  contact_whatsapp: string;
  reminder_hours: number[];
}>;

async function stored(env: Env): Promise<Stored> {
  try {
    return JSON.parse((await getSetting(env, "message_settings")) || "{}");
  } catch {
    return {};
  }
}

export async function messageSettings(env: Env): Promise<MessageSettings> {
  const x = await stored(env);
  const pick = (v: unknown, d: string) => (typeof v === "string" && v.trim() ? v : d);
  const hours = Array.isArray(x.reminder_hours) ? x.reminder_hours.filter((h) => Number.isInteger(h) && h >= 1 && h <= 168) : null;
  return {
    footer: { zh: pick(x.footer?.zh, FOOTER_DEFAULTS.zh), en: pick(x.footer?.en, FOOTER_DEFAULTS.en) },
    auto: Object.fromEntries(
      AUTO_KINDS.map((k) => [k, { zh: pick(x.auto?.[k]?.zh, AUTO_DEFAULTS[k].zh), en: pick(x.auto?.[k]?.en, AUTO_DEFAULTS[k].en) }]),
    ) as MessageSettings["auto"],
    brand: { ...BRAND_DEFAULT, ...(x.brand || {}) },
    contact_whatsapp: typeof x.contact_whatsapp === "string" ? x.contact_whatsapp : "",
    reminder_hours: hours && hours.length ? [...new Set(hours)].sort((a, b) => b - a) : REMINDER_HOURS_DEFAULT,
  };
}

/** Saves one part; texts equal to the default are not stored, so better defaults still reach them. */
export async function saveMessageSettings(env: Env, patch: Partial<MessageSettings>) {
  const x = await stored(env);
  if (patch.footer) x.footer = Object.fromEntries(LANGS.filter((l) => patch.footer![l].trim() && patch.footer![l].trim() !== FOOTER_DEFAULTS[l]).map((l) => [l, patch.footer![l].trim()]));
  if (patch.auto)
    x.auto = Object.fromEntries(
      AUTO_KINDS.map((k) => [
        k,
        Object.fromEntries(LANGS.filter((l) => patch.auto![k]?.[l]?.trim() && patch.auto![k][l].trim() !== AUTO_DEFAULTS[k][l]).map((l) => [l, patch.auto![k][l].trim()])),
      ]).filter(([, v]) => Object.keys(v as object).length),
    );
  if (patch.brand) x.brand = patch.brand;
  if (patch.contact_whatsapp !== undefined) x.contact_whatsapp = patch.contact_whatsapp;
  if (patch.reminder_hours) x.reminder_hours = patch.reminder_hours;
  await putSetting(env, "message_settings", JSON.stringify(x));
}

export { fillText } from "../shared/messages";

// ---------------------------------------------------------------- WhatsApp template versions

export interface WaVersion {
  v: number;
  body: string;
}
export interface WaLangState {
  live: WaVersion;
  /** A newer text: a draft until submitted, then waiting for Meta. */
  next?: WaVersion & { submitted: boolean };
}
export type WaTexts = Record<EmailKind, Record<Lang, WaLangState>>;
type WaStored = Partial<Record<EmailKind, Partial<Record<Lang, Partial<WaLangState>>>>>;

async function waStored(env: Env): Promise<WaStored> {
  try {
    return JSON.parse((await getSetting(env, "wa_template_texts")) || "{}");
  } catch {
    return {};
  }
}

export async function waTexts(env: Env): Promise<WaTexts> {
  const x = await waStored(env);
  const out = {} as WaTexts;
  for (const kind of EMAIL_KINDS) {
    out[kind] = {} as Record<Lang, WaLangState>;
    for (const lang of LANGS) {
      const s = x[kind]?.[lang];
      const live = s?.live || { v: WA_CODE_VERSION[kind] || 1, body: waDefaultBody(kind, lang) };
      // The agreed-but-not-submitted wording starts as a draft until HR saves something else.
      const draft = WA_DRAFT_DEFAULTS[kind]?.[lang];
      const next = s && "next" in s ? s.next : draft && !s?.live ? { v: live.v + 1, body: draft, submitted: false } : undefined;
      out[kind][lang] = next ? { live, next } : { live };
    }
  }
  return out;
}

export async function saveWaTexts(env: Env, t: WaTexts) {
  // Store everything explicitly (including "no next") so a code draft is not brought back after HR discards it.
  await putSetting(env, "wa_template_texts", JSON.stringify(t));
}

export const waLiveName = (t: WaTexts, kind: EmailKind, lang: Lang) => waTemplateNameV(kind, t[kind][lang].live.v);

/** Highest version number used for a kind (any language, any status), so a new draft never reuses a name. */
export function waHighestVersion(t: WaTexts, kind: EmailKind, knownNames: string[]) {
  let v = 0;
  for (const lang of LANGS) v = Math.max(v, t[kind][lang].live.v, t[kind][lang].next?.v || 0);
  const re = new RegExp(`^${BRAND.waTemplatePrefix}_${kind}_v(\\d+)$`);
  for (const n of knownNames) {
    const m = re.exec(n);
    if (m) v = Math.max(v, Number(m[1]));
  }
  return v;
}

/**
 * Moves an approved "next" version to live. Returns true when something changed (caller saves).
 * `status(name, lang)` reads our copy of Meta's review result.
 */
export function promoteApproved(t: WaTexts, status: (name: string, lang: Lang) => string) {
  let changed = false;
  for (const kind of EMAIL_KINDS)
    for (const lang of LANGS) {
      const s = t[kind][lang];
      if (s.next?.submitted && status(waTemplateNameV(kind, s.next.v), lang) === "APPROVED") {
        t[kind][lang] = { live: { v: s.next.v, body: s.next.body } };
        changed = true;
      }
    }
  return changed;
}
