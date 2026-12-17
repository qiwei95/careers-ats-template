// Your company's details. Edit this one file to make the careers site, admin, emails and
// WhatsApp messages carry your name. Used by both the website (browser) and the Worker (server).
// Settings that are secrets or differ per deployment (domain, Google IDs…) live in wrangler.jsonc instead.

export const BRAND = {
  /** Full company name, used in sentences: "thank you for applying to Acme Sdn Bhd". */
  name: "Acme Sdn Bhd",
  /** Short name, used in headings: "Why join Acme?". */
  shortName: "Acme",
  /** One short phrase the AI helpers use to understand who you are: "Acme is a logistics company in local time". */
  about: "a company in Malaysia",
  /** Company website, linked from job posts for search engines. */
  website: "https://example.com",
  /** Email address candidates can write to about privacy or a broken link. */
  contactEmail: "hr@example.com",
  /** Logo shown on the careers site, admin and emails. Use a PNG (email apps often hide SVG). Put your file in public/brand/. */
  logo: "/brand/logo.png",
  /** Name of the admin system shown in the browser tab. */
  systemName: "Applicant Tracking System",
  /** Prefix for WhatsApp template names submitted to Meta (lowercase letters, numbers, _). */
  waTemplatePrefix: "ats_hiring",

  /** Time zone for every date shown to staff and candidates (IANA name). */
  timeZone: "Asia/Kuala_Lumpur",
  /** That zone's offset from UTC in hours. Only zones without daylight saving time are supported. */
  utcOffsetHours: 8,
  /** How the zone is named in messages to candidates. */
  timeZoneLabel: { en: "Malaysia time", zh: "马来西亚时间" },
  /** Locale for number and date formatting. */
  locale: "en-MY",
  /** Currency shown before salary figures. */
  currency: "RM",
  /** Default phone country code (digits only), used for local numbers like 012-345 6789. */
  phoneCountryCode: "60",
  /** Default location for a new job. */
  defaultJobLocation: "Kuala Lumpur",
  /** Two-letter country code for job posts (ISO 3166-1), used by Google Jobs. */
  countryCode: "MY",
} as const;

/** UTC offset in milliseconds. */
export const TZ_OFFSET_MS = BRAND.utcOffsetHours * 3600000;

/** UTC offset as ISO text, e.g. "+08:00". */
export const TZ_ISO = (() => {
  const h = BRAND.utcOffsetHours;
  const abs = Math.abs(h);
  const hh = String(Math.floor(abs)).padStart(2, "0");
  const mm = String(Math.round((abs % 1) * 60)).padStart(2, "0");
  return `${h < 0 ? "-" : "+"}${hh}:${mm}`;
})();

/** e.g. "local time, UTC+8". */
export const TZ_LABEL_EN = `${BRAND.timeZoneLabel.en}, UTC${BRAND.utcOffsetHours < 0 ? "" : "+"}${BRAND.utcOffsetHours}`;
export const TZ_LABEL_ZH = BRAND.timeZoneLabel.zh;
