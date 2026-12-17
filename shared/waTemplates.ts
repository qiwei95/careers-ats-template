// WhatsApp (YCloud / Meta Cloud API) message templates for candidate notifications.
// Meta must approve each template before it can be sent. Variables are numbered ({{1}}, {{2}}, ...),
// may not start or end the text, and their values may not contain new lines. Category: UTILITY
// (a notice about the candidate's own application, no promotion).
// A template is identified by name + language; to change wording after approval, bump the version suffix.

import type { EmailKind } from "./emailTemplates";
import { BRAND, TZ_LABEL_ZH } from "./brand";

export type WaLang = "zh" | "en";
export const WA_LANG_CODE: Record<WaLang, string> = { zh: "zh_CN", en: "en" };
export const WA_TEMPLATE_VERSION = "v1";
/** Kinds whose wording changed after approval: a new name means a new Meta review. */
const WA_VERSION_OF: Partial<Record<EmailKind, string>> = {
  // v2 (2026-12-02): no "tomorrow", because the reminder now also goes 2 hours before.
  reminder: "v2",
};

/** Which values (from messageValues + booking_link/link_expires) fill {{1}}, {{2}}, ... */
export const WA_PARAMS: Record<EmailKind, string[]> = {
  received: ["candidate_name", "job_title"],
  booking_link: ["candidate_name", "job_title", "booking_link", "link_expires"],
  interview_invite: ["candidate_name", "job_title", "date_time", "format", "location"],
  interview_reschedule: ["candidate_name", "job_title", "date_time", "format", "location"],
  interview_cancel: ["candidate_name", "job_title", "date_time"],
  reminder: ["candidate_name", "job_title", "date_time", "location"],
  rejection: ["candidate_name", "job_title"],
};

/** Kinds with the two quick-reply buttons (payloads are set at send time). */
export const WA_BUTTON_KINDS: EmailKind[] = ["interview_invite", "interview_reschedule", "reminder"];
export const WA_BUTTONS: Record<WaLang, [string, string]> = {
  zh: ["确认出席", "我要改时间"],
  en: ["I'll be there", "Change the time"],
};

export const WA_BODIES: Record<WaLang, Record<EmailKind, string>> = {
  zh: {
    received: `你好 {{1}}，我们已收到你申请 ${BRAND.name}「{{2}}」的资料。HR 会尽快查看，如果进入下一步，我们会再联系你。谢谢！`,
    booking_link:
      `你好 {{1}}，谢谢你申请 ${BRAND.name}「{{2}}」。请用这个链接选一个方便的面试时间：{{3}}\n链接在 {{4}} 前有效。谢谢！`,
    interview_invite:
      `你好 {{1}}，${BRAND.name}「{{2}}」的面试已安排好：\n时间：{{3}}（${TZ_LABEL_ZH}）\n方式：{{4}}\n地点 / 链接：{{5}}\n请按下面的按钮确认，或选择改时间。`,
    interview_reschedule:
      `你好 {{1}}，${BRAND.name}「{{2}}」的面试时间已更改：\n新时间：{{3}}（${TZ_LABEL_ZH}）\n方式：{{4}}\n地点 / 链接：{{5}}\n请按下面的按钮确认，或选择改时间。`,
    interview_cancel: `你好 {{1}}，很抱歉，${BRAND.name}「{{2}}」原定 {{3}}（${TZ_LABEL_ZH}）的面试已取消。如果可以安排新的时间，我们会再联系你。`,
    reminder: `你好 {{1}}，提醒你 ${BRAND.name}「{{2}}」的面试：\n时间：{{3}}（${TZ_LABEL_ZH}）\n地点 / 链接：{{4}}\n请按下面的按钮确认，或选择改时间。`,
    rejection: `你好 {{1}}，谢谢你抽时间参加 ${BRAND.name}「{{2}}」的面试。经过考虑，这次我们没有办法录取你。祝你一切顺利！`,
  },
  en: {
    received:
      `Hi {{1}}, we have received your application for {{2}} at ${BRAND.name}. HR will review it soon and contact you if you move to the next step. Thank you!`,
    booking_link:
      `Hi {{1}}, thank you for applying for {{2}} at ${BRAND.name}. Please pick an interview time that suits you here: {{3}}\nThe link works until {{4}}. Thank you!`,
    interview_invite:
      `Hi {{1}}, your interview for {{2}} at ${BRAND.name} is booked:\nTime: {{3}} (${BRAND.timeZoneLabel.en})\nFormat: {{4}}\nPlace / link: {{5}}\nPlease confirm with the button below, or choose to change the time.`,
    interview_reschedule:
      `Hi {{1}}, your interview for {{2}} at ${BRAND.name} has moved:\nNew time: {{3}} (${BRAND.timeZoneLabel.en})\nFormat: {{4}}\nPlace / link: {{5}}\nPlease confirm with the button below, or choose to change the time.`,
    interview_cancel:
      `Hi {{1}}, we are sorry: your interview for {{2}} at ${BRAND.name} on {{3}} (${BRAND.timeZoneLabel.en}) has been cancelled. We will contact you if we can arrange a new time.`,
    reminder:
      `Hi {{1}}, a reminder of your interview for {{2}} at ${BRAND.name}:\nTime: {{3}} (${BRAND.timeZoneLabel.en})\nPlace / link: {{4}}\nPlease confirm with the button below, or choose to change the time.`,
    rejection:
      `Hi {{1}}, thank you for taking the time to interview for {{2}} at ${BRAND.name}. After careful thought, we are not able to offer you the role this time. We wish you all the best!`,
  },
};

/** Sample values Meta needs to review each template. */
export const WA_EXAMPLES: Record<WaLang, Record<string, string>> = {
  zh: {
    candidate_name: "陈小明",
    job_title: "学生顾问",
    booking_link: "https://careers.example.com/book/EXAMPLE",
    link_expires: "2026年12月7日（周一）上午10:00",
    date_time: "2026年12月7日（周一）上午10:00",
    format: "线上（Google Meet）",
    location: "https://meet.google.com/abc-defg-hij",
  },
  en: {
    candidate_name: "Alex Tan",
    job_title: "Student Consultant",
    booking_link: "https://careers.example.com/en/book/EXAMPLE",
    link_expires: "Mon, 7 Dec 2026, 10:00 AM",
    date_time: "Mon, 7 Dec 2026, 10:00 AM",
    format: "Online via Google Meet",
    location: "https://meet.google.com/abc-defg-hij",
  },
};

export function waTemplateName(kind: EmailKind) {
  return `${BRAND.waTemplatePrefix}_${kind}_${WA_VERSION_OF[kind] || WA_TEMPLATE_VERSION}`;
}

/**
 * The create-template request for YCloud (POST /v2/whatsapp/templates). `text` uses {{1}}, {{2}}, … and
 * `params` names what fills each one (see waToMeta in shared/messages.ts).
 */
export function waTemplateDefinition(kind: EmailKind, lang: WaLang, wabaId: string, name: string, text: string, params: string[]) {
  const components: unknown[] = [{ type: "BODY", text, ...(params.length ? { example: { body_text: [params.map((k) => WA_EXAMPLES[lang][k] || k)] } } : {}) }];
  if (WA_BUTTON_KINDS.includes(kind))
    components.push({ type: "BUTTONS", buttons: WA_BUTTONS[lang].map((text) => ({ type: "QUICK_REPLY", text })) });
  return { wabaId, name, language: WA_LANG_CODE[lang], category: "UTILITY", components };
}

/** A parameter value Meta accepts: no new lines or tabs, no more than 4 spaces in a row, not empty. */
export function waParam(v: string) {
  const s = String(v ?? "").replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim();
  return (s || "-").slice(0, 1000);
}

/** The text as the candidate will see it (for the message log). */
export function waPreview(kind: EmailKind, lang: WaLang, values: Record<string, string>) {
  return WA_BODIES[lang][kind].replace(/\{\{(\d+)\}\}/g, (_, n: string) => waParam(values[WA_PARAMS[kind][Number(n) - 1]] || ""));
}
