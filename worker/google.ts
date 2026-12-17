import { Problem, decrypt } from "./lib";
import type { Env, Interview } from "./types";
import { BRAND } from "../shared/brand";

export class CalendarError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

const CALENDAR_API = "https://www.googleapis.com/calendar/v3/calendars";

export function calendarConfigured(env: Env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_CALENDAR_ID && env.TOKEN_ENCRYPTION_KEY);
}

/** For other Google APIs on the same connection (Meet recordings, F1). */
export const googleAccessToken = (env: Env) => accessToken(env);

async function accessToken(env: Env) {
  if (!calendarConfigured(env)) throw new CalendarError("GOOGLE_NOT_CONFIGURED");
  const row = await env.DB.prepare("SELECT encrypted_value FROM integrations WHERE key='google_refresh_token'")
    .first<{ encrypted_value: string }>();
  if (!row) throw new CalendarError("GOOGLE_NOT_CONNECTED");
  let r: Response;
  try {
    r = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID!,
        client_secret: env.GOOGLE_CLIENT_SECRET!,
        refresh_token: await decrypt(env, row.encrypted_value),
        grant_type: "refresh_token",
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new CalendarError("GOOGLE_TIMEOUT");
  }
  if (!r.ok) throw new CalendarError(r.status === 400 || r.status === 401 ? "GOOGLE_RECONNECT_REQUIRED" : `GOOGLE_TOKEN_${r.status}`);
  const x = (await r.json()) as { access_token?: string };
  if (!x.access_token) throw new CalendarError("GOOGLE_RECONNECT_REQUIRED");
  return x.access_token;
}

async function call(url: string, init: RequestInit) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
  } catch {
    throw new CalendarError("CALENDAR_TIMEOUT");
  }
}

export interface EventDetails {
  candidateName: string;
  jobTitle: string;
  adminUrl: string;
  attendees: string[];
}

export function eventBody(i: Interview, d: EventDetails) {
  const lines = [
    `Position: ${d.jobTitle}`,
    `Format: ${i.mode === "online" ? "Online (Google Meet)" : "In person"}`,
    i.mode === "onsite" ? `Location: ${i.location}` : "",
    `Candidate page (login required): ${d.adminUrl}`,
    i.notes_for_interviewers ? `\nNotes: ${i.notes_for_interviewers}` : "",
    `\nManaged by the ${BRAND.name} ${BRAND.systemName}. Please reschedule or cancel there, not here — changes made in Google Calendar are not synced back.`,
  ].filter(Boolean);
  return {
    summary: `Interview: ${d.candidateName} – ${d.jobTitle}`,
    description: lines.join("\n"),
    start: { dateTime: new Date(i.start_at).toISOString(), timeZone: BRAND.timeZone },
    end: { dateTime: new Date(i.start_at + i.duration_min * 60000).toISOString(), timeZone: BRAND.timeZone },
    // Empty string (not undefined) so a PATCH clears an old address when switching to online.
    location: i.mode === "onsite" ? i.location : "",
    // Interviewers only. Candidates are informed via WhatsApp.
    attendees: d.attendees.map((email) => ({ email })),
    guestsCanInviteOthers: false,
    guestsCanSeeOtherGuests: true,
    status: "confirmed",
    // Keep an existing Meet link when rescheduling; only ask Google for one when missing.
    ...(i.mode === "online"
      ? i.meet_link
        ? {}
        : { conferenceData: { createRequest: { requestId: `${i.id}-${i.updated_at}`, conferenceSolutionKey: { type: "hangoutsMeet" } } } }
      : { conferenceData: null }),
  };
}

/** Creates or updates the event with the interview's fixed event id. Returns the Meet link (online). */
export async function upsertEvent(env: Env, i: Interview, d: EventDetails): Promise<string> {
  const token = await accessToken(env);
  const root = `${CALENDAR_API}/${encodeURIComponent(env.GOOGLE_CALENDAR_ID!)}/events`;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const body = eventBody(i, d);
  let r = await call(`${root}/${i.calendar_event_id}?conferenceDataVersion=1&sendUpdates=all`, {
    method: "PATCH",
    headers,
    body: JSON.stringify(body),
  });
  if (r.status === 404 || r.status === 410)
    r = await call(`${root}?conferenceDataVersion=1&sendUpdates=all`, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...body, id: i.calendar_event_id }),
    });
  if (!r.ok) throw new CalendarError(`CALENDAR_HTTP_${r.status}`);
  let event = (await r.json()) as { hangoutLink?: string };
  if (i.mode !== "online") return "";
  if (!event.hangoutLink) {
    // Meet creation can be asynchronous; read once more.
    const again = await call(`${root}/${i.calendar_event_id}`, { headers });
    if (again.ok) event = (await again.json()) as { hangoutLink?: string };
  }
  if (!event.hangoutLink) throw new CalendarError("MEET_PENDING");
  return event.hangoutLink;
}

export async function cancelEvent(env: Env, i: Interview) {
  const token = await accessToken(env);
  const r = await call(
    `${CALENDAR_API}/${encodeURIComponent(env.GOOGLE_CALENDAR_ID!)}/events/${i.calendar_event_id}?sendUpdates=all`,
    { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
  );
  if (!r.ok && ![404, 410].includes(r.status)) throw new CalendarError(`CALENDAR_CANCEL_${r.status}`);
}

export const CALENDAR_ERROR_TEXT: Record<string, string> = {
  GOOGLE_NOT_CONFIGURED: "Google Calendar setup is incomplete. Check the client ID, client secret and calendar ID.",
  GOOGLE_NOT_CONNECTED: "Ask an admin to connect Google Calendar in Settings.",
  GOOGLE_RECONNECT_REQUIRED: "Google access has expired. Ask an admin to reconnect Google Calendar in Settings.",
  MEET_PENDING: "The calendar event was created. The Google Meet link is not ready yet. Select Retry later.",
  FREEBUSY_SCOPE: "Google Calendar needs to be reconnected (Settings → Google Calendar → Reconnect) so the tracker can check when interviewers are free.",
};

export function calendarErrorText(code: string) {
  return CALENDAR_ERROR_TEXT[code] || `Calendar sync failed (${code}). Select Retry later.`;
}

export function googleAuthUrl(env: Env, state: string) {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    redirect_uri: `${env.ADMIN_ORIGIN}/api/admin/google/callback`,
    response_type: "code",
    // calendar.freebusy: candidates pick times when interviewers are free (F4).
    // meetings.space.*: turn on auto-recording and find the recording; drive.meet.readonly: read Meet recordings (F1).
    scope: [
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/calendar.freebusy",
      "https://www.googleapis.com/auth/meetings.space.readonly",
      "https://www.googleapis.com/auth/meetings.space.settings",
      "https://www.googleapis.com/auth/drive.meet.readonly",
      // openid + email: Settings shows which Google account hosts the Interviews (and owns the recordings).
      "openid",
      "email",
    ].join(" "),
    access_type: "offline",
    prompt: "consent",
    state,
  }).toString();
  return url.toString();
}

export async function exchangeCode(env: Env, code: string) {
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
  const x = (await r.json()) as { refresh_token?: string; scope?: string; id_token?: string };
  if (!x.refresh_token)
    throw new Problem(400, "NO_REFRESH_TOKEN", "Google did not grant ongoing access. Remove the previous authorisation in your Google account and reconnect.");
  // The id_token comes straight from Google's token endpoint over TLS, so reading its payload is enough here.
  let email = "";
  try {
    email = String(JSON.parse(atob((x.id_token || "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).email || "").toLowerCase();
  } catch {
    /* older connections have no id_token */
  }
  return { refresh: x.refresh_token, scope: x.scope || "", email };
}

// ---------------------------------------------------------------- free / busy (F4)

export interface Busy {
  start: number;
  end: number;
}

/** Busy times for each calendar (email). Calendars Google won't show are listed in `unreadable`. */
export async function freeBusy(env: Env, emails: string[], from: number, to: number) {
  const token = await accessToken(env);
  const r = await call("https://www.googleapis.com/calendar/v3/freeBusy", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), timeZone: BRAND.timeZone, items: emails.map((id) => ({ id })) }),
  });
  if (r.status === 403) throw new CalendarError("FREEBUSY_SCOPE");
  if (!r.ok) throw new CalendarError(`FREEBUSY_HTTP_${r.status}`);
  const x = (await r.json()) as { calendars?: Record<string, { busy?: { start: string; end: string }[]; errors?: unknown[] }> };
  const busy: Busy[] = [];
  const unreadable: string[] = [];
  for (const email of emails) {
    const c = x.calendars?.[email] || x.calendars?.[email.toLowerCase()];
    if (!c || (c.errors && c.errors.length)) {
      unreadable.push(email);
      continue;
    }
    for (const b of c.busy || []) busy.push({ start: Date.parse(b.start), end: Date.parse(b.end) });
  }
  return { busy, unreadable };
}

// ---------------------------------------------------------------- the candidate's own invitation (F4)

export interface CandidateEventDetails {
  email: string;
  name: string;
  jobTitle: string;
  lang: "zh" | "en";
}

/** The candidate gets a separate event: only them as guest, no interviewer names, notes or admin link. */
export function candidateEventBody(i: Interview, d: CandidateEventDetails) {
  const online = i.mode === "online";
  const where = online ? i.meet_link : i.location;
  const zh = d.lang === "zh";
  const lines = zh
    ? [
        `${BRAND.name}「${d.jobTitle}」面试`,
        `方式：${online ? "线上（Google Meet）" : "到办公室面试"}`,
        where ? `${online ? "会议链接" : "地点"}：${where}` : "",
        "",
        `如果需要改时间，请回复我们的 WhatsApp 或 Email（${BRAND.contactEmail}）。`,
      ]
    : [
        `Interview with ${BRAND.name} for the ${d.jobTitle} position`,
        `Format: ${online ? "Online (Google Meet)" : "In person"}`,
        where ? `${online ? "Meeting link" : "Location"}: ${where}` : "",
        "",
        `To change the time, reply to our WhatsApp message or email ${BRAND.contactEmail}.`,
      ];
  return {
    summary: zh ? `${BRAND.name} 面试：${d.jobTitle}` : `Interview with ${BRAND.name} – ${d.jobTitle}`,
    description: lines.filter((l, n) => l || n === 3).join("\n"),
    start: { dateTime: new Date(i.start_at).toISOString(), timeZone: BRAND.timeZone },
    end: { dateTime: new Date(i.start_at + i.duration_min * 60000).toISOString(), timeZone: BRAND.timeZone },
    location: where || "",
    attendees: [{ email: d.email, displayName: d.name }],
    guestsCanInviteOthers: false,
    guestsCanSeeOtherGuests: false,
    guestsCanModify: false,
    status: "confirmed",
  };
}

const candidateEventId = (i: Interview) => `${i.calendar_event_id}c`;

export async function upsertCandidateEvent(env: Env, i: Interview, d: CandidateEventDetails) {
  const token = await accessToken(env);
  const root = `${CALENDAR_API}/${encodeURIComponent(env.GOOGLE_CALENDAR_ID!)}/events`;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const body = candidateEventBody(i, d);
  let r = await call(`${root}/${candidateEventId(i)}?sendUpdates=all`, { method: "PATCH", headers, body: JSON.stringify(body) });
  if (r.status === 404 || r.status === 410)
    r = await call(`${root}?sendUpdates=all`, { method: "POST", headers, body: JSON.stringify({ ...body, id: candidateEventId(i) }) });
  if (!r.ok) throw new CalendarError(`CANDIDATE_EVENT_${r.status}`);
}

export async function cancelCandidateEvent(env: Env, i: Interview) {
  const token = await accessToken(env);
  const r = await call(`${CALENDAR_API}/${encodeURIComponent(env.GOOGLE_CALENDAR_ID!)}/events/${candidateEventId(i)}?sendUpdates=all`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!r.ok && ![404, 410].includes(r.status)) throw new CalendarError(`CANDIDATE_CANCEL_${r.status}`);
}

