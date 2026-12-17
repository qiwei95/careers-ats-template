import { careerSettings, isAccepting, publicJob } from "./careers";
import type { Env, Job } from "./types";
import type { Lang } from "../shared/jobs";
import { jobTypes } from "../shared/form";
import { redirectFor, routeOf, type PageRoute } from "../shared/routes";
import { BRAND, TZ_OFFSET_MS, TZ_ISO } from "../shared/brand";

export { redirectFor, routeOf };

// Server-side handling of page (non-API) requests: redirects, share previews, search-engine rules.

const ADMIN_CSP =
  "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src 'self' blob: https://challenges.cloudflare.com https://www.youtube-nocookie.com https://www.instagram.com; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'";
// Public careers pages also allow the Meta pixel (script from connect.facebook.net, beacons to www.facebook.com).
const PUBLIC_CSP =
  "default-src 'self'; script-src 'self' https://challenges.cloudflare.com https://connect.facebook.net; frame-src 'self' blob: https://challenges.cloudflare.com https://www.youtube-nocookie.com https://www.instagram.com; connect-src 'self' https://www.facebook.com https://connect.facebook.net; img-src 'self' data: blob: https://www.facebook.com; style-src 'self' 'unsafe-inline'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'";

/** Headers for HTML pages. The admin keeps the strict policy: no third-party scripts there. */
export function securityHeaders(kind: string): Record<string, string> {
  return { ...SECURITY_HEADERS, "Content-Security-Policy": kind === "admin" ? ADMIN_CSP : PUBLIC_CSP };
}

export const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "SAMEORIGIN",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": ADMIN_CSP,
};

export interface PageMeta {
  title: string;
  description: string;
  canonical: string;
  alternates: { zh: string; en: string };
  image: string;
  noindex: boolean;
  status: number;
  jsonLd?: unknown;
  lang: Lang;
}

const SITE = { zh: `${BRAND.name} 招聘`, en: `${BRAND.name} Careers` };
const HOME_DESC = {
  zh: `查看 ${BRAND.name} 所有开放岗位，或自荐加入人才库。`,
  en: `Join ${BRAND.name}. See all open positions, or join our talent pool.`,
};

function trimText(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function malaysiaIsoDate(ms: number) {
  return new Date(ms + TZ_OFFSET_MS).toISOString().slice(0, 10);
}

export async function metaFor(env: Env, route: PageRoute): Promise<PageMeta> {
  const origin = env.PUBLIC_ORIGIN.replace(/\/$/, "");
  const prefix = route.lang === "en" ? "/en" : "";
  const path = route.rest === "/" ? "" : route.rest;
  const base: PageMeta = {
    lang: route.lang,
    title: SITE[route.lang],
    description: HOME_DESC[route.lang],
    canonical: `${origin}${prefix}${path}` || origin,
    alternates: { zh: `${origin}${path || "/"}`, en: `${origin}/en${path}` },
    image: `${origin}${BRAND.logo}`,
    noindex: false,
    status: 200,
  };
  if (route.kind === "admin") return { ...base, lang: "en", noindex: true, title: `${BRAND.name} ${BRAND.systemName}`, description: `Manage jobs, applications and Interviews at ${BRAND.name}.` };
  if (route.kind === "apply") return { ...base, noindex: true };
  if (route.kind === "book")
    return { ...base, noindex: true, canonical: `${origin}${prefix}/book`, title: route.lang === "en" ? `Choose your interview time · ${SITE.en}` : `选择面试时间 · ${SITE.zh}` };
  if (route.kind === "jobs")
    return { ...base, title: route.lang === "en" ? `Open positions · ${SITE.en}` : `开放岗位 · ${SITE.zh}` };
  if (route.kind === "privacy")
    return { ...base, title: route.lang === "en" ? `Recruitment Privacy Notice · ${SITE.en}` : `招聘隐私声明 · ${SITE.zh}` };
  if (route.kind === "other") return { ...base, noindex: true, status: 404 };
  if (route.kind !== "job") return base;

  const job = await env.DB.prepare("SELECT * FROM jobs WHERE slug=? AND status!='draft' AND kind='job'").bind(route.slug).first<Job>();
  if (!job) return { ...base, noindex: true, status: 404, title: route.lang === "en" ? `Position not found · ${SITE.en}` : `找不到这个岗位 · ${SITE.zh}` };
  const { defaultBenefits } = await careerSettings(env);
  const p = publicJob(job, route.lang, defaultBenefits, true) as ReturnType<typeof publicJob> & { responsibilities: string[]; requirements: string[] };
  const meta: PageMeta = {
    ...base,
    title: `${p.title} · ${SITE[route.lang]}`,
    description: trimText(p.summary || HOME_DESC[route.lang], 200),
    noindex: !isAccepting(job),
  };
  if (isAccepting(job)) {
    const lines = [p.summary, ...p.responsibilities.map((x) => `• ${x}`), ...p.requirements.map((x) => `• ${x}`)].filter(Boolean);
    meta.jsonLd = {
      "@context": "https://schema.org/",
      "@type": "JobPosting",
      title: p.title,
      description: lines.join("\n"),
      datePosted: malaysiaIsoDate(job.opened_at || job.updated_at),
      ...(job.closing_date ? { validThrough: `${job.closing_date}T23:59:59${TZ_ISO}` } : {}),
      employmentType: ((t) => (t.length === 1 ? t[0] : t))(
        jobTypes(job).map((x) => ({ full_time: "FULL_TIME", part_time: "PART_TIME", internship: "INTERN", contract: "CONTRACTOR" })[x]),
      ),
      hiringOrganization: { "@type": "Organization", name: `${BRAND.name}`, sameAs: `${BRAND.website}`, logo: `${origin}${BRAND.logo}` },
      jobLocation: { "@type": "Place", address: { "@type": "PostalAddress", addressLocality: job.location || BRAND.defaultJobLocation, addressCountry: BRAND.countryCode } },
      ...(job.work_arrangement === "remote" ? { jobLocationType: "TELECOMMUTE" } : {}),
      ...(p.salary
        ? {
            baseSalary: {
              "@type": "MonetaryAmount",
              currency: "MYR",
              value: { "@type": "QuantitativeValue", minValue: p.salary.min ?? undefined, maxValue: p.salary.max ?? undefined, unitText: "MONTH" },
            },
          }
        : {}),
    };
  }
  return meta;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function headTags(m: PageMeta) {
  const tags = [
    `<meta name="description" content="${esc(m.description)}" />`,
    `<link rel="canonical" href="${esc(m.canonical)}" />`,
    `<link rel="alternate" hreflang="zh" href="${esc(m.alternates.zh)}" />`,
    `<link rel="alternate" hreflang="en" href="${esc(m.alternates.en)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${esc(SITE[m.lang])}" />`,
    `<meta property="og:title" content="${esc(m.title)}" />`,
    `<meta property="og:description" content="${esc(m.description)}" />`,
    `<meta property="og:url" content="${esc(m.canonical)}" />`,
    `<meta property="og:image" content="${esc(m.image)}" />`,
    `<meta name="twitter:card" content="summary" />`,
  ];
  if (m.noindex) tags.push(`<meta name="robots" content="noindex" />`);
  // JSON-LD: escape "<" so the content can never close the script tag.
  if (m.jsonLd) tags.push(`<script type="application/ld+json">${JSON.stringify(m.jsonLd).replace(/</g, "\\u003c")}</script>`);
  return tags.join("\n    ");
}

export async function handlePage(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  // The staff address only serves the admin; send anything else to the right place.
  const adminHost = new URL(env.ADMIN_ORIGIN).hostname;
  const publicHost = new URL(env.PUBLIC_ORIGIN).hostname;
  const local = ["127.0.0.1", "localhost"].includes(url.hostname);
  // Any other address (staff address, workers.dev) only serves the admin: careers pages live on the public address.
  if (!local && url.hostname !== publicHost && routeOf(url.pathname).kind !== "admin") {
    if (url.hostname === adminHost && (url.pathname === "/" || url.pathname === "")) return Response.redirect(`${url.origin}/admin`, 302);
    return Response.redirect(`${env.PUBLIC_ORIGIN.replace(/\/$/, "")}${url.pathname}${url.search}`, 302);
  }
  const to = redirectFor(url.pathname);
  if (to) return Response.redirect(`${url.origin}${to}${url.search}`, 301);

  // Pages are rewritten per request (titles, noindex, job data), so never let the browser revalidate
  // against the static file's ETag: ask for the full file and drop the file's validators.
  const assetHeaders = new Headers(request.headers);
  assetHeaders.delete("If-None-Match");
  assetHeaders.delete("If-Modified-Since");
  const assetResponse = await env.ASSETS.fetch(new Request(request, { headers: assetHeaders }));
  const type = assetResponse.headers.get("Content-Type") || "";
  if (!type.includes("text/html") || assetResponse.status !== 200) return assetResponse;

  const route = routeOf(url.pathname);
  let meta: PageMeta;
  try {
    meta = await metaFor(env, route);
  } catch (e) {
    console.error("Page meta failed", String(e));
    meta = await metaFor(env, { ...route, kind: "home" });
  }
  const headers = new Headers(assetResponse.headers);
  for (const h of ["ETag", "Last-Modified", "Content-Length"]) headers.delete(h);
  for (const [k, v] of Object.entries(securityHeaders(route.kind))) headers.set(k, v);
  if (meta.noindex) headers.set("X-Robots-Tag", "noindex");
  // Never let the browser reuse an old page: after a deploy it would point to script files that no longer exist.
  headers.set("Cache-Control", route.kind === "admin" ? "no-store" : "no-cache");
  const rewritten = new HTMLRewriter()
    .on("html", { element: (el) => void el.setAttribute("lang", meta.lang === "en" ? "en" : "zh-Hans") })
    .on("title", { element: (el) => void el.setInnerContent(meta.title) })
    .on("head", { element: (el) => void el.append(headTags(meta), { html: true }) })
    .transform(new Response(assetResponse.body, { status: meta.status, headers }));
  return rewritten;
}
