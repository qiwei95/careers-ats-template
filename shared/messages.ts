// Everything HR can customise on the "Message flows" page, with the defaults the system starts from.
// Shared by the Worker (sending) and the admin page (editing, previews).

import { EMAIL_KINDS, type EmailKind, type EmailSwitch } from "./emailTemplates";
import { WA_BODIES, WA_PARAMS, type WaLang } from "./waTemplates";
import { BRAND } from "./brand";

export type Lang = "zh" | "en";
export const LANGS: Lang[] = ["zh", "en"];

/** Replies the system writes by itself on WhatsApp (free text, no Meta review). */
export type AutoKind = "confirmed" | "reschedule" | "no_reschedule" | "after_hours";
export const AUTO_KINDS: AutoKind[] = ["confirmed", "reschedule", "no_reschedule", "after_hours"];

export const AUTO_DEFAULTS: Record<AutoKind, Record<Lang, string>> = {
  confirmed: { zh: "谢谢确认！到时见。", en: "Thank you for confirming. See you then!" },
  reschedule: {
    zh: "好的，请用这个链接选一个新的面试时间：{reschedule_link}\n（只显示面试官都有空的时间。）",
    en: "Sure. Please pick a new interview time here: {reschedule_link}\n(It only shows times when the interviewers are free.)",
  },
  no_reschedule: {
    zh: "收到，你想改面试时间。这次没办法在线上自己改，HR 会尽快联系你。",
    en: "Got it, you would like to change the interview time. It can't be changed online this time; HR will contact you soon.",
  },
  after_hours: {
    zh: "你好，我们已收到你的消息。现在是下班时间，HR 会在上班时间（{working_hours}）回复你。谢谢！",
    en: "Hi, we have received your message. It is outside our working hours now; HR will reply during working hours ({working_hours}). Thank you!",
  },
};

/** The one placeholder each auto reply may (or must) use. */
export const AUTO_VARIABLES: Record<AutoKind, { name: string; required: boolean }[]> = {
  confirmed: [],
  reschedule: [{ name: "reschedule_link", required: true }],
  no_reschedule: [],
  after_hours: [{ name: "working_hours", required: false }],
};

/**
 * Added under every email. A paragraph that uses {whatsapp_number} is left out while no contact number is set,
 * so the footer never shows an empty number.
 */
export const FOOTER_DEFAULTS: Record<Lang, string> = {
  zh: `这是 ${BRAND.name} 招聘系统自动发出的通知。如果不想再收到这类邮件，请回复告诉我们。\n\n有任何问题，请通过 WhatsApp 联系我们：{whatsapp_number}，回复最快。`,
  en: `This is an automatic notice from ${BRAND.name}'s recruitment system. If you would rather not receive these emails, reply and let us know.\n\nFor any questions, please message us on WhatsApp at {whatsapp_number}; that is the fastest way to reach us.`,
};

/** Company details shown at the bottom of every email (empty lines are left out). */
export interface EmailBrand {
  logo: boolean;
  company: string;
  address: string;
  website: string;
  phone: string;
  extra: string;
}
export const BRAND_DEFAULT: EmailBrand = { logo: true, company: "", address: "", website: "", phone: "", extra: "" };

export const REMINDER_HOURS_DEFAULT = [24, 2];

/** One box on the Message flows page: when it fires, and the messages in it. */
export interface Flow {
  id: string;
  title: string;
  when: string;
  /** Email + WhatsApp template messages in this flow. */
  kinds: EmailKind[];
  /** Free-text WhatsApp replies in this flow. */
  auto: AutoKind[];
  /** Which on/off switches belong to the flow. */
  emailSwitch?: EmailSwitch;
  waSwitch?: EmailSwitch | "booking_link" | "after_hours";
  note?: string;
}

export const FLOWS: Flow[] = [
  { id: "received", title: "1 · Application received", when: "Right after a candidate applies.", kinds: ["received"], auto: [], emailSwitch: "received", waSwitch: "received" },
  {
    id: "booking",
    title: "2 · Pick an interview time",
    when: "HR presses “Send booking link” on the applicant page. The link works for the days set under Interviews.",
    kinds: ["booking_link"],
    auto: [],
    waSwitch: "booking_link",
    note: "The email goes when HR ticks “Email the link” in the booking dialog.",
  },
  {
    id: "interview",
    title: "3 · Interview booked, changed or cancelled",
    when: "HR schedules, reschedules or cancels an interview, or the candidate books one with the link. A cancellation only goes on a channel where they were told about the interview.",
    kinds: ["interview_invite", "interview_reschedule", "interview_cancel"],
    auto: [],
    emailSwitch: "interview",
    waSwitch: "interview",
  },
  { id: "reminder", title: "4 · Interview reminder", when: "Before the interview, at the hours set below. A reminder that would go out within 30 minutes of booking is skipped.", kinds: ["reminder"], auto: [], emailSwitch: "reminder", waSwitch: "reminder" },
  {
    id: "rejection",
    title: "5 · Not selected",
    when: "Never automatic: HR presses “Send not-selected message” on the applicant page. Only for candidates who had an interview.",
    kinds: ["rejection"],
    auto: [],
    emailSwitch: "rejection",
    waSwitch: "rejection",
  },
  {
    id: "buttons",
    title: "6 · Replies to the WhatsApp buttons",
    when: "The candidate taps “I'll be there” or “Change the time” on an interview message. Each interview can be changed online once; after that HR takes over.",
    kinds: [],
    auto: ["confirmed", "reschedule", "no_reschedule"],
  },
  {
    id: "after_hours",
    title: "7 · After-hours reply",
    when: "The candidate types a message outside working hours (Interviews tab). At most once a day per number. HR still needs to answer.",
    kinds: [],
    auto: ["after_hours"],
    waSwitch: "after_hours",
  },
];

export const AUTO_LABELS: Record<AutoKind, string> = {
  confirmed: "Tapped “I'll be there”",
  reschedule: "Tapped “Change the time” (can still change)",
  no_reschedule: "Tapped “Change the time” (already changed once)",
  after_hours: "Typed outside working hours",
};

/** Fills {name} placeholders; a paragraph whose {whatsapp_number} is empty is left out. */
export function fillText(text: string, values: Record<string, string>) {
  const paras = text.split(/\n{2,}/).filter((p) => !(p.includes("{whatsapp_number}") && !values.whatsapp_number));
  return paras
    .join("\n\n")
    .replace(/\{([a-z_]+)\}/g, (m, k: string) => (k in values ? values[k] : m))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------------------------------------------------------------- WhatsApp template text

/**
 * HR writes WhatsApp templates with named placeholders ({candidate_name}); Meta wants {{1}}, {{2}}, …
 * numbered in order of appearance. These convert between the two.
 */
export function waToNamed(kind: EmailKind, metaBody: string) {
  return metaBody.replace(/\{\{(\d+)\}\}/g, (_, n: string) => `{${WA_PARAMS[kind][Number(n) - 1]}}`);
}

export function waToMeta(body: string): { text: string; params: string[] } {
  const params: string[] = [];
  const text = body.replace(/\{([a-z_]+)\}/g, (_, name: string) => {
    params.push(name);
    return `{{${params.length}}}`;
  });
  return { text, params };
}

/** What Meta refuses (or what would break sending), in plain words. Empty = fine. */
export function waBodyProblems(kind: EmailKind, body: string): string[] {
  const out: string[] = [];
  const t = body.trim();
  if (!t) return ["The message is empty."];
  if (t.length > 1000) out.push("Keep it under 1,000 characters.");
  const allowed = new Set(WA_PARAMS[kind]);
  const used = [...t.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]);
  for (const u of new Set(used)) if (!allowed.has(u)) out.push(`{${u}} can't be used in this message.`);
  if (new Set(used).size !== used.length) out.push("Use each {…} only once (WhatsApp does not allow repeats).");
  if (/^\{[a-z_]+\}/.test(t) || /\{[a-z_]+\}[\s.!?。！？]*$/.test(t)) out.push("WhatsApp does not allow a {…} at the very start or end: add words before / after it.");
  if (/\}\s*\{/.test(t)) out.push("Put some words between two {…}.");
  if (/\{\{|\}\}/.test(t)) out.push("Use single braces like {candidate_name}.");
  return out;
}

/** The default WhatsApp text (named placeholders) for each template. */
export function waDefaultBody(kind: EmailKind, lang: WaLang) {
  return waToNamed(kind, WA_BODIES[lang][kind]);
}

/**
 * Version numbers of the texts already in the code (and so at Meta). A kind not listed is v1.
 * The reminder moved to v2 on 2026-12-02 (no "tomorrow": it also goes 2 hours before).
 */
export const WA_CODE_VERSION: Partial<Record<EmailKind, number>> = { reminder: 2 };

/**
 * New wording agreed in the messages document but not yet sent to Meta: it starts as a draft,
 * so HR only has to press "Submit to Meta" once WhatsApp is ready.
 */
export const WA_DRAFT_DEFAULTS: Partial<Record<EmailKind, Record<WaLang, string>>> = {
  received: {
    zh: `你好 {candidate_name}，感谢你抽出时间申请 ${BRAND.name} 的「{job_title}」岗位，我们已经收到你的申请。我们的团队会仔细阅读每一份申请；如果你的背景适合这个岗位，我们很乐意邀请你来线上或线下面试。由于近期申请人数较多，我们只能联系获邀面试的申请者，还请见谅。之后的面试通知也会从这个号码发出，有问题可以直接在这里回复我们。谢谢！`,
    en: `Hi {candidate_name}, thank you for taking the time to apply for the {job_title} position at ${BRAND.name}. We have received your application. Our team reads every application carefully; if your background fits the role, we'd love to invite you to an online or in-person interview. As we have received many applications recently, we can only contact applicants invited to interview. Interview updates will also come from this number, and you can reply here with any questions. Thank you!`,
  },
};

export const waTemplateNameV = (kind: EmailKind, v: number) => `${BRAND.waTemplatePrefix}_${kind}_v${v}`;

export { EMAIL_KINDS };
