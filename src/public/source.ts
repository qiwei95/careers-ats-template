// Remembers which ad brought the visitor here (utm_* in the landing URL, or the referring site),
// for this browser tab only. Sent with the application; no cookies, nothing else is stored.

const KEY = "ats_source";
const UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"] as const;
let memory: Record<string, string> | null = null;

export function captureSource() {
  try {
    const params = new URLSearchParams(location.search);
    const found: Record<string, string> = {};
    for (const k of UTM) {
      const v = params.get(k);
      if (v) found[k] = v.slice(0, 200);
    }
    let ref = "";
    try {
      const host = document.referrer ? new URL(document.referrer).hostname : "";
      if (host && host !== location.hostname) ref = host;
    } catch {
      /* ignore */
    }
    const existing = readSource();
    // The first ad click in this tab wins; a later plain visit doesn't erase it.
    if (Object.keys(found).length || (ref && !Object.keys(existing).length)) {
      const next = Object.keys(found).length ? { ...found, ...(ref ? { ref } : {}) } : { ref };
      if (!Object.keys(existing).some((k) => k.startsWith("utm_"))) write(next);
    }
  } catch {
    /* never block the page */
  }
}

function write(v: Record<string, string>) {
  memory = v;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    /* private mode */
  }
}

export function readSource(): Record<string, string> {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    /* fall back to memory */
  }
  return memory || {};
}
