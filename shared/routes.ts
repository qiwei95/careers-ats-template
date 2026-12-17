import { RESERVED_SLUGS, type Lang } from "./jobs";

// Page routing rules shared by the Worker (share previews) and the browser (which page to render).

export type PageKind = "home" | "jobs" | "job" | "apply" | "privacy" | "book" | "admin" | "other";

export interface PageRoute {
  lang: Lang;
  kind: PageKind;
  slug?: string;
  /** Path without the /en prefix, e.g. "/marketing-intern". */
  rest: string;
}

export function routeOf(pathname: string): PageRoute {
  const clean = pathname.replace(/\/+$/, "") || "/";
  const en = clean === "/en" || clean.startsWith("/en/");
  const rest = en ? clean.slice(3) || "/" : clean;
  const lang: Lang = en ? "en" : "zh";
  const parts = rest.split("/").filter(Boolean);
  if (parts.length === 0) return { lang, kind: "home", rest };
  if (parts[0] === "admin") return { lang, kind: en ? "other" : "admin", rest };
  if (parts.length === 1 && parts[0] === "jobs") return { lang, kind: "jobs", rest };
  if (parts.length === 1 && parts[0] === "privacy") return { lang, kind: "privacy", rest };
  // Private Interview booking link (F4): /book/<code>.
  if (parts.length === 2 && parts[0] === "book" && /^[A-Za-z0-9_-]{20,64}$/.test(parts[1])) return { lang, kind: "book", slug: parts[1], rest };
  if (parts.length === 2 && parts[1] === "apply" && (parts[0] === "talent-pool" || !RESERVED_SLUGS.has(parts[0])))
    return { lang, kind: "apply", slug: parts[0], rest };
  if (parts.length === 1 && !RESERVED_SLUGS.has(parts[0]) && /^[a-z0-9-]+$/.test(parts[0])) return { lang, kind: "job", slug: parts[0], rest };
  return { lang, kind: "other", rest };
}

/** Old links that must keep working. Returns the new path, or null. */
export function redirectFor(pathname: string): string | null {
  const m = /^\/(en\/)?apply\/([a-z0-9-]+)\/?$/.exec(pathname);
  if (m && (m[2] === "talent-pool" || !RESERVED_SLUGS.has(m[2]))) return `/${m[1] || ""}${m[2]}/apply`;
  const j = /^\/(en\/)?jobs\/([a-z0-9-]+)\/?$/.exec(pathname);
  if (j && !RESERVED_SLUGS.has(j[2])) return `/${j[1] || ""}${j[2]}`;
  return null;
}


/** Builds a link in the given language, e.g. href("en", "/jobs") -> "/en/jobs". */
export function href(lang: Lang, path: string) {
  const p = path.startsWith("/") ? path : `/${path}`;
  if (lang === "zh") return p;
  return p === "/" ? "/en" : `/en${p}`;
}
