// Meta pixel for the public careers pages (never the admin). Measures which job ads bring applications.
// Skipped when the browser sends Global Privacy Control. The pixel ID comes from /api/public/config,
// so the local dev server (which returns none) never loads it.

type Fbq = ((...args: unknown[]) => void) & {
  queue?: unknown[][];
  callMethod?: (...a: unknown[]) => void;
  loaded?: boolean;
  version?: string;
  push?: unknown;
};

declare global {
  interface Window {
    fbq?: Fbq;
    _fbq?: Fbq;
  }
}

const FBCLID_KEY = "ats_fbclid";
let started = false;
let ready = false;
let off = false;
const pending: unknown[][] = [];

export function metaAllowed() {
  try {
    return !(navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl;
  } catch {
    return true;
  }
}

function call(...args: unknown[]) {
  if (off) return;
  if (ready && window.fbq) window.fbq(...args);
  else pending.push(args);
}

/** Load the pixel once. Call on the first public page view. */
export function startMeta() {
  if (started) return;
  started = true;
  if (!metaAllowed()) {
    off = true;
    return;
  }
  rememberFbclid();
  fetch("/api/public/config")
    .then((r) => (r.ok ? (r.json() as Promise<{ meta_pixel_id?: string }>) : null))
    .then((cfg: { meta_pixel_id?: string } | null) => {
      const id = cfg?.meta_pixel_id || "";
      if (!/^\d{5,20}$/.test(id)) {
        off = true;
        pending.length = 0;
        return;
      }
      install(id);
    })
    .catch(() => {
      off = true;
      pending.length = 0;
    });
}

function install(id: string) {
  // Meta's standard loader stub, written out here because the page does not allow inline scripts.
  if (!window.fbq) {
    const n: Fbq = function (...args: unknown[]) {
      if (n.callMethod) n.callMethod(...args);
      else n.queue!.push(args);
    } as Fbq;
    n.push = n;
    n.loaded = true;
    n.version = "2.0";
    n.queue = [];
    window.fbq = n;
    window._fbq = n;
    const s = document.createElement("script");
    s.async = true;
    s.src = "https://connect.facebook.net/en_US/fbevents.js";
    document.head.appendChild(s);
  }
  // We send the first PageView; the pixel itself sends one for each later page change in the app (it ignores a
  // second manual PageView in the same visit). Its automatic button-click tracking stays off.
  // Public pages never link to /admin, and /admin opened directly never loads the pixel.
  window.fbq("set", "autoConfig", false, id);
  window.fbq("init", id);
  ready = true;
  for (const args of pending.splice(0)) window.fbq(...args);
}

let firstPageView = true;
/** Only the first page of the visit; later page changes are counted by the pixel itself. */
export function trackPageView() {
  if (!firstPageView) return;
  firstPageView = false;
  call("track", "PageView");
}

export function trackJobView(slug: string) {
  call("track", "ViewContent", { content_name: slug, content_category: "job" });
}

/** Same eventId as the server's Conversions API event, so Meta counts the application once. */
export function trackLead(eventId: string, slug: string) {
  call("track", "Lead", { content_name: slug, content_category: "job_application" }, { eventID: eventId });
}

function cookie(name: string) {
  const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : "";
}

// Keep the ad click ID for this tab, so the server can still match the application when the pixel is blocked.
function rememberFbclid() {
  try {
    const id = new URLSearchParams(location.search).get("fbclid");
    if (id && /^[\w-]{1,400}$/.test(id)) sessionStorage.setItem(FBCLID_KEY, `fb.1.${Date.now()}.${id}`);
  } catch {
    /* private mode */
  }
}

/** Sent with the application. null = don't send anything to Meta. */
export function metaContext(): { fbp: string; fbc: string; url: string } | null {
  if (!metaAllowed()) return null;
  let fbc = cookie("_fbc");
  if (!fbc) {
    try {
      fbc = sessionStorage.getItem(FBCLID_KEY) || "";
    } catch {
      /* ignore */
    }
  }
  return { fbp: cookie("_fbp"), fbc, url: location.origin + location.pathname };
}
