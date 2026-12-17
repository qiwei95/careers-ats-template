// Send candidate emails from the HR mailbox (EMAIL_FROM) through the Gmail API.
// HR signs in once (Settings → Candidate emails → Connect). Only the gmail.send permission is asked for:
// the tracker can send as that mailbox but cannot read it. Replies go to the mailbox as normal.
// Uses the same Google OAuth client as the calendar; the refresh token is stored encrypted.

import { Problem, decrypt, getSetting } from "./lib";
import type { Env } from "./types";
import { BRAND } from "../shared/brand";

export const GMAIL_SCOPES = ["https://www.googleapis.com/auth/gmail.send", "openid", "email"];

export class MailError extends Error {
  constructor(public code: string, message = code) {
    super(message);
  }
}

export function emailFrom(env: Env) {
  return (env.EMAIL_FROM || BRAND.contactEmail).toLowerCase();
}

export function gmailAuthUrl(env: Env, state: string) {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    redirect_uri: `${env.ADMIN_ORIGIN}/api/admin/google/callback`,
    response_type: "code",
    scope: GMAIL_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    login_hint: emailFrom(env),
    state,
  }).toString();
  return url.toString();
}

/** Exchanges the code; returns the refresh token and the email address that signed in. */
export async function exchangeGmailCode(env: Env, code: string) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID!,
      client_secret: env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: `${env.ADMIN_ORIGIN}/api/admin/google/callback`,
      grant_type: "authorization_code",
      code,
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Problem(502, "OAUTH_FAILED", "Google authorisation failed. Please reconnect.");
  const x = (await r.json()) as { refresh_token?: string; id_token?: string; scope?: string };
  if (!x.refresh_token) throw new Problem(400, "NO_REFRESH_TOKEN", "Google did not grant ongoing access. Remove the previous authorisation and reconnect.");
  if (!String(x.scope || "").includes("gmail.send")) throw new Problem(400, "NO_GMAIL_SCOPE", "Permission to send email was not granted. Tick it on the Google screen.");
  // The id_token comes straight from Google's token endpoint over TLS, so reading its payload is enough here.
  let email = "";
  try {
    const payload = JSON.parse(atob((x.id_token || "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    email = String(payload.email || "").toLowerCase();
  } catch {
    /* handled below */
  }
  if (!email) throw new Problem(400, "NO_EMAIL", "Google did not say which account signed in. Please try again.");
  return { refreshToken: x.refresh_token, email };
}

/** Throws away a token we will not use (for example the wrong account signed in). Best effort. */
export async function revokeToken(token: string) {
  try {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: "POST", signal: AbortSignal.timeout(8000) });
  } catch {
    /* ignore */
  }
}

export async function gmailConnection(env: Env) {
  const row = await env.DB.prepare("SELECT encrypted_value, updated_at FROM integrations WHERE key='gmail_refresh_token'").first<{
    encrypted_value: string;
    updated_at: number;
  }>();
  return row ? { connected_at: row.updated_at, email: (await getSetting(env, "gmail_email")) || "", token: row.encrypted_value } : null;
}

async function accessToken(env: Env) {
  const conn = await gmailConnection(env);
  if (!conn) throw new MailError("GMAIL_NOT_CONNECTED", "The HR mailbox is not connected (Settings → Candidate emails).");
  if (conn.email !== emailFrom(env)) throw new MailError("GMAIL_WRONG_ACCOUNT", `Connected as ${conn.email}, but emails must come from ${emailFrom(env)}. Reconnect with the right account.`);
  let r: Response;
  try {
    r = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID!,
        client_secret: env.GOOGLE_CLIENT_SECRET!,
        refresh_token: await decrypt(env, conn.token),
        grant_type: "refresh_token",
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new MailError("GMAIL_TIMEOUT", "Google did not respond in time.");
  }
  if (!r.ok) {
    if (r.status === 429) throw new MailError("GMAIL_LIMIT", "Google is busy. It will try again later.");
    if (r.status >= 500) throw new MailError(`GMAIL_HTTP_${r.status}`, `Google error (HTTP ${r.status}). It will try again later.`);
    throw new MailError("GMAIL_RECONNECT", "Google access for the HR mailbox has expired. Reconnect it in Settings.");
  }
  const x = (await r.json()) as { access_token?: string };
  if (!x.access_token) throw new MailError("GMAIL_RECONNECT", "Google access for the HR mailbox has expired. Reconnect it in Settings.");
  return x.access_token;
}

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const b64url = (s: string) => b64(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
/** RFC 2047 encoded-word so Chinese subjects and names survive. */
const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const clean = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

const part = (s: string) => b64(s.replace(/\r?\n/g, "\r\n")).replace(/.{76}/g, "$&\r\n");

/** Plain text only, or text + HTML (multipart/alternative) when `html` is given. */
export function buildMime(m: { from: string; fromName: string; to: string; bcc: string[]; subject: string; body: string; html?: string }) {
  const head = [
    `From: ${header(clean(m.fromName))} <${clean(m.from)}>`,
    `To: ${clean(m.to)}`,
    ...(m.bcc.length ? [`Bcc: ${m.bcc.map(clean).join(", ")}`] : []),
    `Subject: ${header(clean(m.subject))}`,
    "MIME-Version: 1.0",
  ];
  if (!m.html)
    return [...head, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", part(m.body)].join("\r\n");
  const boundary = `ats-${crypto.randomUUID()}`;
  return [
    ...head,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    part(m.body),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    part(m.html),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

/** Sends one email. Returns Gmail's message id. Throws MailError. */
export async function sendGmail(env: Env, m: { to: string; bcc: string[]; subject: string; body: string; html?: string }) {
  const token = await accessToken(env);
  const raw = b64url(buildMime({ ...m, from: emailFrom(env), fromName: env.EMAIL_FROM_NAME || `${BRAND.name} HR` }));
  let r: Response;
  try {
    r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw }),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    // The request may have reached Gmail and been sent; only the answer was lost. Not retried by itself.
    throw new MailError("GMAIL_SEND_UNSURE", "Gmail did not answer in time. It may have been sent: check the HR Sent folder before pressing Retry.");
  }
  if (r.status === 429) throw new MailError("GMAIL_LIMIT", "Gmail's sending limit was reached. It will try again later.");
  if (r.status === 403) {
    const reason = String(((await r.json().catch(() => ({}))) as any).error?.errors?.[0]?.reason || "");
    if (/rateLimit|quota/i.test(reason)) throw new MailError("GMAIL_LIMIT", "Gmail's sending limit was reached. It will try again later.");
    throw new MailError("GMAIL_RECONNECT", "Gmail refused to send. Reconnect the HR mailbox in Settings.");
  }
  if (r.status === 401) throw new MailError("GMAIL_RECONNECT", "Gmail refused to send. Reconnect the HR mailbox in Settings.");
  if (!r.ok) throw new MailError(`GMAIL_HTTP_${r.status}`, `Gmail error (HTTP ${r.status}).`);
  const x = (await r.json()) as { id?: string };
  return x.id || "";
}
