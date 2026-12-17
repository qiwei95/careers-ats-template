import { BRAND, TZ_OFFSET_MS, TZ_LABEL_EN, TZ_LABEL_ZH } from "./brand";
// Shared by the browser (to build wa.me links synchronously) and the Worker (tests, defaults).

export type TemplateKey = "invite" | "reschedule" | "cancel" | "reminder";

export const TEMPLATE_KEYS: TemplateKey[] = [
  "invite",
  "reschedule",
  "cancel",
  "reminder",
];

export const TEMPLATE_LABELS: Record<TemplateKey, string> = {
  invite: "Interview invitation",
  reschedule: "Reschedule",
  cancel: "Cancellation",
  reminder: "Reminder",
};

export const DEFAULT_TEMPLATES: Record<TemplateKey, string> = {
  invite: `Hi {candidate_name}, this is {hr_name} from ${BRAND.name}.

We'd like to invite you to an interview for the {job_title} position.

Date & time: {date_time} (${TZ_LABEL_EN})
Duration: {duration} minutes
Format: {format}
{location_label}: {location}

Please reply to this message to confirm, or let me know if you need a different time. Thank you!`,
  reschedule: `Hi {candidate_name}, this is {hr_name} from ${BRAND.name}. Your interview for the {job_title} position has been rescheduled.

New date & time: {date_time} (${TZ_LABEL_EN})
Duration: {duration} minutes
{location_label}: {location}

Please reply to confirm. Thank you!`,
  cancel: `Hi {candidate_name}, this is {hr_name} from ${BRAND.name}. We're sorry, but your interview for the {job_title} position on {date_time} (${BRAND.timeZoneLabel.en}) has been cancelled. We'll contact you if we're able to arrange a new time.`,
  reminder: `Hi {candidate_name}, a reminder of your interview with ${BRAND.name} for the {job_title} position.

Date & time: {date_time} (${TZ_LABEL_EN})
{location_label}: {location}

See you then!`,
};

export const DEFAULT_TEMPLATES_ZH: Record<TemplateKey, string> = {
  invite: `{candidate_name} 你好，我是 ${BRAND.name} 的 {hr_name}。

想邀请你来面试「{job_title}」这个岗位：

时间：{date_time}（${TZ_LABEL_ZH}）
时长：{duration} 分钟
方式：{format}
{location_label}：{location}

麻烦回复这条消息确认；如果时间不方便，也请告诉我。谢谢！`,
  reschedule: `{candidate_name} 你好，我是 ${BRAND.name} 的 {hr_name}。「{job_title}」的面试时间改了：

新时间：{date_time}（${TZ_LABEL_ZH}）
时长：{duration} 分钟
{location_label}：{location}

麻烦回复确认，谢谢！`,
  cancel: `{candidate_name} 你好，我是 ${BRAND.name} 的 {hr_name}。很抱歉，原定 {date_time}（${TZ_LABEL_ZH}）「{job_title}」的面试取消了。如果可以安排新的时间，我们会再联系你。`,
  reminder: `{candidate_name} 你好，提醒你 ${BRAND.name}「{job_title}」的面试：

时间：{date_time}（${TZ_LABEL_ZH}）
{location_label}：{location}

到时见！`,
};

export const TEMPLATE_VARIABLES = [
  "candidate_name",
  "hr_name",
  "job_title",
  "date_time",
  "duration",
  "format",
  "location_label",
  "location",
] as const;

export interface InterviewMessageData {
  candidate_name: string;
  hr_name: string;
  job_title: string;
  start_at: number;
  duration_min: number;
  mode: "online" | "onsite";
  meet_link: string;
  location: string;
}

const KL = BRAND.timeZone;

/** e.g. "Mon, 7 Dec 2026, 10:00 AM" in local time. */
export function formatMalaysiaTime(ms: number): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: KL,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  return `${get("weekday")}, ${get("day")} ${get("month")} ${get("year")}, ${get("hour")}:${get("minute")} ${get("dayPeriod").toUpperCase()}`;
}

/** e.g. "2026年12月7日（周一）上午10:00" in local time. */
export function formatMalaysiaTimeZh(ms: number): string {
  const d = new Date(ms + TZ_OFFSET_MS);
  const week = ["日", "一", "二", "三", "四", "五", "六"][d.getUTCDay()];
  const h = d.getUTCHours();
  const period = h < 12 ? "上午" : h < 18 ? "下午" : "晚上";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日（周${week}）${period}${h12}:${mm}`;
}

export function messageValues(d: InterviewMessageData, lang: "en" | "zh" = "en"): Record<string, string> {
  const online = d.mode === "online";
  if (lang === "zh")
    return {
      candidate_name: d.candidate_name.trim(),
      hr_name: d.hr_name.trim(),
      job_title: d.job_title.trim(),
      date_time: formatMalaysiaTimeZh(d.start_at),
      duration: String(d.duration_min),
      format: online ? "线上（Google Meet）" : "到办公室面试",
      location_label: online ? "会议链接" : "地点",
      location: online ? d.meet_link || "（链接稍后发给你）" : d.location.trim(),
    };
  return {
    candidate_name: d.candidate_name.trim(),
    hr_name: d.hr_name.trim(),
    job_title: d.job_title.trim(),
    date_time: formatMalaysiaTime(d.start_at),
    duration: String(d.duration_min),
    format: online ? "Online via Google Meet" : "In person",
    location_label: online ? "Meeting link" : "Location",
    location: online ? d.meet_link || "(link to follow)" : d.location.trim(),
  };
}

export function renderTemplate(
  template: string,
  values: Record<string, string>,
): string {
  return template.replace(/\{([a-z_]+)\}/g, (whole, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? values[key] : whole,
  );
}

/**
 * Digits only, country code first, no "+" (the format wa.me expects).
 * Accepts "+60 12-345 6789", "012-345 6789" (local number: gets BRAND.phoneCountryCode) or "60123456789".
 */
export function waNumber(phone: string): string {
  let digits = phone.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) return digits.slice(1).replace(/\D/g, "");
  digits = digits.replace(/\D/g, "");
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith("0")) return `${BRAND.phoneCountryCode}${digits.slice(1)}`;
  return digits;
}

export function waLink(phone: string, message: string): string {
  return `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(message)}`;
}
