import type { Env } from "./types";

// Meta Conversions API: tells Meta "someone applied" from the server, so ad results still count when
// the browser pixel is blocked. Only the candidate's email and phone are sent, and only as SHA-256
// hashes (Meta's matching format). Nothing else from the application leaves the system.
// The browser sends the same event with the same event_id, and Meta keeps only one of the two.

const GRAPH = "https://graph.facebook.com/v24.0";

/** What the browser sends in the "meta" form field. Missing = the candidate's browser asked not to be tracked. */
export interface MetaContext {
  fbp: string;
  fbc: string;
  url: string;
}

/** Clean the browser's "meta" field. Returns null when absent or unusable (then nothing is sent to Meta). */
export function cleanMetaContext(raw: string, origin: string): MetaContext | null {
  if (!raw) return null;
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!o || typeof o !== "object") return null;
  const r = o as Record<string, unknown>;
  const str = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
  const fbp = str(r.fbp, 200);
  const fbc = str(r.fbc, 500);
  const url = str(r.url, 500);
  const base = origin.replace(/\/$/, "");
  return {
    fbp: /^fb\.\d\.\d+\.\d+$/.test(fbp) ? fbp : "",
    fbc: /^fb\.\d\.\d+\.[\w-]+$/.test(fbc) ? fbc : "",
    url: url === base || url.startsWith(`${base}/`) ? url : base,
  };
}

/** Lowercased email; phone as digits only with country code (Meta's format). */
export async function sha256Hex(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface LeadInput {
  eventId: string;
  email: string;
  phone: string; // E.164, e.g. +60123456789
  ip: string;
  userAgent: string;
  jobSlug: string;
  context: MetaContext;
  at: number; // ms
}

export async function leadEvent(input: LeadInput) {
  const user: Record<string, unknown> = {
    em: [await sha256Hex(input.email.trim().toLowerCase())],
    ph: [await sha256Hex(input.phone.replace(/\D/g, ""))],
    client_user_agent: input.userAgent.slice(0, 500),
  };
  if (input.ip && input.ip !== "unknown") user.client_ip_address = input.ip;
  if (input.context.fbp) user.fbp = input.context.fbp;
  if (input.context.fbc) user.fbc = input.context.fbc;
  return {
    event_name: "Lead",
    event_time: Math.floor(input.at / 1000),
    event_id: input.eventId,
    action_source: "website",
    event_source_url: input.context.url,
    user_data: user,
    custom_data: { content_name: input.jobSlug, content_category: "job_application" },
  };
}

export function metaConfigured(env: Env) {
  return Boolean(env.META_PIXEL_ID && env.META_CAPI_TOKEN && env.APP_ENV !== "local");
}

/** Send one Lead event. Never throws: a Meta problem must not affect the candidate's application. */
export async function sendLead(env: Env, input: LeadInput): Promise<boolean> {
  if (!metaConfigured(env)) return false;
  try {
    const body: Record<string, unknown> = { data: [await leadEvent(input)] };
    if (env.META_TEST_EVENT_CODE) body.test_event_code = env.META_TEST_EVENT_CODE;
    const res = await fetch(`${GRAPH}/${env.META_PIXEL_ID}/events?access_token=${encodeURIComponent(env.META_CAPI_TOKEN!)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.error("Meta CAPI refused", res.status, (await res.text()).slice(0, 300));
      return false;
    }
    return true;
  } catch (e) {
    console.error("Meta CAPI failed", String(e));
    return false;
  }
}
