// from a finished Google Meet Interview to a Gemini transcript + summary.
// Runs a few Interviews per 10-minute cron, step by step (each step is short, state kept in interview_recordings):
//   waiting   → find the conference record (Meet REST API, by meeting code) and its recording (Drive file)
//             → stream the recording from Drive into the Gemini Files API → processing
//             (no downloadable recording, but Meet's own transcript exists → summarise that text → done)
//   processing → when Gemini has the file ACTIVE, ask for the transcript + summary → done; delete the Gemini file.
// Also: when an online Interview is booked, ask Meet to start recording (and transcription) automatically.
//
// Google: the calendar OAuth account (the meeting organiser) needs meetings.space.readonly, meetings.space.settings
// and drive.meet.readonly. Gemini: secret GEMINI_API_KEY (use a billed key: free-tier data may be used by Google),
// var GEMINI_MODEL. Without GEMINI_API_KEY the recording file is not used: Meet's own transcript is summarised by
// the normal AI provider (aiJson: OpenRouter / OpenAI) instead.

import { CalendarError, googleAccessToken } from "./google";
import { now } from "./lib";
import { aiJson, aiModel } from "./ai";
import { PASTE_SCHEMA, SUMMARY_PROPERTIES, SUMMARY_RULES, verifyMeetingSummary, type MeetingSummary, type RecordingRow, type TranscriptLine } from "./interviewSummary";
import type { Env, Interview } from "./types";

const MEET = "https://meet.googleapis.com/v2";
const GEMINI = "https://generativelanguage.googleapis.com";
const MAX_ATTEMPTS = 5;
/** Give up looking for a recording this long after the Interview should have ended. */
const GIVE_UP_AFTER = 24 * 3600000;

export class MeetError extends Error {
  constructor(public code: string, message = code) {
    super(message);
  }
}

/** HTTP 402: the Gemini project's prepaid balance is used up. Retrying will not help until someone tops it up. */
function noCredit(status: number) {
  if (status === 402)
    throw new MeetError("GEMINI_NO_CREDIT", "Gemini has no credit left. Top up the Gemini project in Google AI Studio (Billing), then press Try again.");
}

export function geminiModel(env: Env) {
  return env.GEMINI_MODEL || "gemini-3.8-flash";
}

export const meetingCode = (link: string) => /meet\.google\.com\/([a-z0-9]{3}-[a-z0-9]{4}-[a-z0-9]{3})/i.exec(link || "")?.[1]?.toLowerCase() || "";

async function call(url: string, init: RequestInit, timeout = 30000) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
  } catch {
    throw new MeetError("TIMEOUT", "Google did not respond in time.");
  }
}

async function google(env: Env, url: string, init: RequestInit = {}, timeout = 30000) {
  let token: string;
  try {
    token = await googleAccessToken(env);
  } catch (e) {
    throw new MeetError(e instanceof CalendarError ? e.code : "GOOGLE_AUTH", "Google is not connected. Reconnect Google Calendar in Settings.");
  }
  const r = await call(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) } }, timeout);
  if (r.status === 429) throw new MeetError("RATE_LIMIT", "Google is busy. It will try again later.");
  if (r.status === 401 || r.status === 403) {
    const err = ((await r.clone().json().catch(() => ({}))) as any).error || {};
    const why = String(err.errors?.[0]?.reason || err.status || "");
    const reason = String(err.message || "").slice(0, 160);
    // A 403 can also be a short-term limit: try again later instead of giving up.
    if (/rateLimit|quota/i.test(why)) throw new MeetError("RATE_LIMIT", "Google is busy. It will try again later.");
    throw new MeetError("GOOGLE_PERMISSION", `Google refused (HTTP ${r.status}). Reconnect Google Calendar in Settings so the tracker can read Meet recordings.${reason ? ` Google says: ${reason}` : ""}`);
  }
  return r;
}

// ---------------------------------------------------------------- auto-recording

/** Asks Meet to record (and transcribe) automatically. Returns "on", "off" or a short reason it failed. */
export async function setAutoRecording(env: Env, i: Pick<Interview, "meet_link">, on: boolean): Promise<string> {
  const code = meetingCode(i.meet_link);
  if (!code) return "no Meet link yet";
  try {
    const sr = await google(env, `${MEET}/spaces/${code}`);
    if (!sr.ok) return `space not found (HTTP ${sr.status})`;
    const space = ((await sr.json()) as { name?: string }).name;
    if (!space) return "space not found";
    const mask = ["config.artifactConfig.recordingConfig.autoRecordingGeneration", "config.artifactConfig.transcriptionConfig.autoTranscriptionGeneration"].join(",");
    const v = on ? "ON" : "OFF";
    const r = await google(env, `${MEET}/${space}?updateMask=${encodeURIComponent(mask)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ config: { artifactConfig: { recordingConfig: { autoRecordingGeneration: v }, transcriptionConfig: { autoTranscriptionGeneration: v } } } }),
    });
    if (!r.ok) return `Meet refused (HTTP ${r.status})`;
    return on ? "on" : "off";
  } catch (e) {
    return e instanceof MeetError ? e.code : "error";
  }
}

// ---------------------------------------------------------------- Meet records

interface Found {
  conference: string;
  startedAt: number;
  ended: boolean;
  recording: { file: string; state: string } | null;
}

async function findConference(env: Env, code: string, after: number): Promise<Found | null> {
  const filter = `space.meeting_code = "${code}" AND start_time >= "${new Date(after).toISOString()}"`;
  const r = await google(env, `${MEET}/conferenceRecords?filter=${encodeURIComponent(filter)}&pageSize=10`);
  if (!r.ok) throw new MeetError(`MEET_HTTP_${r.status}`, `Meet error (HTTP ${r.status}).`);
  const list = ((await r.json()) as { conferenceRecords?: { name: string; endTime?: string; startTime?: string }[] }).conferenceRecords || [];
  if (!list.length) return null;
  // The longest session is the Interview (people sometimes rejoin).
  const conf = [...list].sort((a, b) => dur(b) - dur(a))[0];
  const rec = await google(env, `${MEET}/${conf.name}/recordings?pageSize=50`);
  // A failed lookup is not the same as "no recording": try again later.
  if (!rec.ok) throw new MeetError(`MEET_HTTP_${rec.status}`, `Meet error (HTTP ${rec.status}).`);
  type Rec = { state: string; startTime?: string; endTime?: string; driveDestination?: { file?: string } };
  const recordings = ((await rec.json()) as { recordings?: Rec[] }).recordings || [];
  // If recording was stopped and started again, use the longest part.
  const ready = recordings.filter((x) => x.state === "FILE_GENERATED" && x.driveDestination?.file).sort((a, b) => dur(b) - dur(a))[0];
  const pending = recordings.find((x) => x.state !== "FILE_GENERATED");
  return {
    conference: conf.name,
    startedAt: conf.startTime ? Date.parse(conf.startTime) : 0,
    ended: Boolean(conf.endTime),
    recording: ready ? { file: ready.driveDestination!.file!, state: ready.state } : pending ? { file: "", state: pending.state } : null,
  };
}

function dur(c: { startTime?: string; endTime?: string }) {
  return (c.endTime ? Date.parse(c.endTime) : Date.now()) - (c.startTime ? Date.parse(c.startTime) : Date.now());
}

/** Meet's own transcript (no Drive needed). Returns plain text, or "" if there is none. */
async function meetTranscript(env: Env, conference: string, startedAt: number) {
  const tr = await google(env, `${MEET}/${conference}/transcripts`);
  if (!tr.ok) return "";
  const transcripts = ((await tr.json()) as { transcripts?: { name: string }[] }).transcripts || [];
  const lines: string[] = [];
  for (const t of transcripts) {
    let page = "";
    for (let n = 0; n < 50; n++) {
      const r = await google(env, `${MEET}/${t.name}/entries?pageSize=100${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`);
      if (!r.ok) break;
      const x = (await r.json()) as { transcriptEntries?: { participant?: string; text?: string; startTime?: string }[]; nextPageToken?: string };
      for (const e of x.transcriptEntries || [])
        if (e.text) {
          // mm:ss from the start of the meeting, like the Gemini transcript.
          const s = e.startTime && startedAt ? Math.max(0, Math.round((Date.parse(e.startTime) - startedAt) / 1000)) : -1;
          lines.push(`${s >= 0 ? `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")} ` : ""}${e.text}`);
        }
      if (!x.nextPageToken) break;
      page = x.nextPageToken;
    }
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------- Gemini

function geminiKey(env: Env) {
  if (!env.GEMINI_API_KEY) throw new MeetError("GEMINI_NOT_CONFIGURED", "Gemini is not set up yet (secret GEMINI_API_KEY).");
  return env.GEMINI_API_KEY;
}

/** Streams the Drive recording straight into the Gemini Files API (no copy kept in the Worker). */
async function uploadRecording(env: Env, driveFile: string, label: string) {
  const meta = await google(env, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFile)}?fields=size,mimeType,capabilities(canDownload)`);
  if (!meta.ok) throw new MeetError(meta.status === 404 ? "DRIVE_NOT_FOUND" : `DRIVE_HTTP_${meta.status}`, `Could not open the recording in Drive (HTTP ${meta.status}).`);
  const m = (await meta.json()) as { size?: string; mimeType?: string; capabilities?: { canDownload?: boolean } };
  const size = Number(m.size || 0);
  if (!size) throw new MeetError("DRIVE_EMPTY", "The recording file is empty or not ready.");
  if (size > 1.9 * 1024 ** 3) throw new MeetError("TOO_BIG", "The recording is larger than Gemini accepts (2 GB).");
  // Sent as audio: Gemini listens to the sound track only, which is what the transcript needs and costs far less.
  return sendToGemini(env, size, env.GEMINI_RECORDING_MIME || "audio/mp4", label, async () => {
    // The download streams for minutes: give it the same long time limit as the upload.
    const media = await google(env, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFile)}?alt=media`, {}, 10 * 60000);
    if (!media.ok || !media.body) throw new MeetError(`DRIVE_HTTP_${media.status}`, `Could not download the recording (HTTP ${media.status}).`);
    return media.body;
  });
}

/** Streams an uploaded recording from R2 into Gemini. */
async function uploadStored(env: Env, r: RecordingRow, label: string) {
  const obj = await env.RESUMES.get(r.upload_key);
  if (!obj) throw new MeetError("UPLOAD_NOT_FOUND", "The uploaded recording file is missing. Upload it again.");
  const size = obj.size || r.upload_size;
  if (!size) throw new MeetError("UPLOAD_NOT_FOUND", "The uploaded recording file is empty. Upload it again.");
  let used = false;
  return sendToGemini(env, size, r.upload_mime || env.GEMINI_RECORDING_MIME || "audio/mp4", label, async () => {
    // The body can be read once; a second open (never happens today) would need a fresh get.
    if (used) throw new MeetError("UPLOAD_NOT_FOUND", "Could not read the uploaded recording.");
    used = true;
    return obj.body;
  });
}

/** Resumable upload to the Gemini Files API; open() gives the file's bytes (exactly size bytes). */
async function sendToGemini(env: Env, size: number, mime: string, label: string, open: () => Promise<ReadableStream>) {
  const start = await call(`${GEMINI}/upload/v1beta/files`, {
    method: "POST",
    headers: {
      "x-goog-api-key": geminiKey(env),
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(size),
      "X-Goog-Upload-Header-Content-Type": mime,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ file: { display_name: label } }),
  });
  const uploadUrl = start.headers.get("x-goog-upload-url");
  noCredit(start.status);
  if (!start.ok || !uploadUrl) throw new MeetError(`GEMINI_UPLOAD_${start.status}`, `Gemini did not accept the upload (HTTP ${start.status}).`);
  const source = await open();
  const { readable, writable } = new FixedLengthStream(size);
  const pipe = source.pipeTo(writable).catch(() => undefined);
  let up: Response;
  try {
    up = await call(
      uploadUrl,
      { method: "POST", headers: { "Content-Length": String(size), "X-Goog-Upload-Offset": "0", "X-Goog-Upload-Command": "upload, finalize" }, body: readable },
      10 * 60000,
    );
  } finally {
    await Promise.race([pipe, new Promise((r) => setTimeout(r, 1000))]);
    await source.cancel().catch(() => undefined);
  }
  noCredit(up.status);
  if (!up.ok) throw new MeetError(`GEMINI_UPLOAD_${up.status}`, `Uploading the recording to Gemini failed (HTTP ${up.status}).`);
  const file = ((await up.json()) as { file?: { name?: string } }).file;
  if (!file?.name) throw new MeetError("GEMINI_UPLOAD", "Gemini did not return the uploaded file.");
  return file.name;
}

const TRANSCRIPT_PROPERTY = {
  type: "array",
  description: "Everything said, in order, word for word in the language spoken (keep the mix of Chinese and English as spoken)",
  items: {
    type: "object",
    required: ["time", "speaker", "text"],
    properties: {
      time: { type: "string", description: "mm:ss from the start" },
      speaker: { type: "string", description: "\"Interviewer\", \"Interviewer 2\" or \"Candidate\"" },
      text: { type: "string" },
    },
  },
};
/** From the recording: transcript + summary. */
const AUDIO_SCHEMA = { type: "object", required: ["transcript", "highlights", "candidate_questions", "follow_ups"], properties: { transcript: TRANSCRIPT_PROPERTY, ...SUMMARY_PROPERTIES } };
/** From Meet's own transcript (already text): summary only. */
const TEXT_SCHEMA = { type: "object", required: ["highlights", "candidate_questions", "follow_ups"], properties: SUMMARY_PROPERTIES };

const AUDIO_INSTRUCTIONS = `${SUMMARY_RULES}
- First write the full transcript: who spoke (Interviewer / Candidate), when (mm:ss), and exactly what they said. People mix Mandarin, English and some Malay or Cantonese: write each word in the language and script it was spoken in (Chinese in simplified characters). Do not translate and do not tidy up.
- Then write the summary. Its quotes must be copied from your transcript.`;

async function generate(env: Env, parts: unknown[], schema: unknown) {
  const r = await call(
    `${GEMINI}/v1beta/models/${encodeURIComponent(geminiModel(env))}:generateContent`,
    {
      method: "POST",
      headers: { "x-goog-api-key": geminiKey(env), "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: { responseMimeType: "application/json", responseJsonSchema: schema, maxOutputTokens: 65536 },
      }),
    },
    9 * 60000,
  );
  const x = (await r.json().catch(() => ({}))) as any;
  noCredit(r.status);
  if (!r.ok) throw new MeetError(`GEMINI_HTTP_${r.status}`, `Gemini error (HTTP ${r.status}). ${String(x.error?.message || "").slice(0, 200)}`);
  const cand = x.candidates?.[0];
  if (cand?.finishReason === "MAX_TOKENS") throw new MeetError("GEMINI_TOO_LONG", "The Interview is too long for one summary. Paste the transcript instead.");
  const text = (cand?.content?.parts || []).map((p: any) => p.text || "").join("");
  try {
    return JSON.parse(text) as { transcript?: TranscriptLine[] } & Omit<MeetingSummary, "dropped">;
  } catch {
    throw new MeetError("GEMINI_BAD_REPLY", "Gemini's reply was incomplete. It will try again.");
  }
}

async function geminiFileState(env: Env, name: string) {
  const r = await call(`${GEMINI}/v1beta/${name}`, { headers: { "x-goog-api-key": geminiKey(env) } });
  if (r.status === 404) return { state: "GONE", uri: "", mime: "" };
  // A short-term Gemini problem is not a lost file: try again later.
  noCredit(r.status);
  if (!r.ok) throw new MeetError(`GEMINI_HTTP_${r.status}`, `Gemini error (HTTP ${r.status}). It will try again.`);
  const x = (await r.json().catch(() => ({}))) as { state?: string; uri?: string; mimeType?: string };
  return { state: x.state || "UNKNOWN", uri: x.uri || "", mime: x.mimeType || "" };
}

/** Settings check: one second of silent audio + a tiny JSON answer. Proves the key, the model name and audio input. */
export async function testGemini(env: Env) {
  const rate = 8000;
  const wav = new Uint8Array(44 + rate * 2);
  const v = new DataView(wav.buffer);
  const tag = (o: number, s: string) => [...s].forEach((ch, n) => v.setUint8(o + n, ch.charCodeAt(0)));
  tag(0, "RIFF");
  v.setUint32(4, 36 + rate * 2, true);
  tag(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, rate * 2, true);
  let bin = "";
  wav.forEach((b) => (bin += String.fromCharCode(b)));
  const started = Date.now();
  const out = await generate(
    env,
    [{ inlineData: { mimeType: "audio/wav", data: btoa(bin) } }, { text: "This is a connection test. Reply with heard=true if you received an audio clip." }],
    { type: "object", required: ["heard"], properties: { heard: { type: "boolean" } } },
  );
  return { model: geminiModel(env), audio: Boolean((out as any).heard), ms: Date.now() - started };
}

export async function deleteGeminiFile(env: Env, name: string) {
  if (!name || !env.GEMINI_API_KEY) return;
  await call(`${GEMINI}/v1beta/${name}`, { method: "DELETE", headers: { "x-goog-api-key": env.GEMINI_API_KEY } }).catch(() => undefined);
}

// ---------------------------------------------------------------- pipeline

/** Updates a row only while it is still in the expected status (another run or HR may have changed it). */
async function save(env: Env, id: string, expect: RecordingRow["status"], fields: Partial<RecordingRow>, uploadKey?: string) {
  const keys = Object.keys(fields);
  // uploadKey: only if HR has not replaced or deleted the uploaded file meanwhile.
  const r = await env.DB.prepare(
    `UPDATE interview_recordings SET ${keys.map((k) => `${k}=?, `).join("")}updated_at=? WHERE interview_id=? AND status=?${uploadKey === undefined ? "" : " AND upload_key=?"}`,
  )
    .bind(...keys.map((k) => (fields as any)[k]), now(), id, expect, ...(uploadKey === undefined ? [] : [uploadKey]))
    .run();
  return r.meta.changes > 0;
}

function finish(transcript: TranscriptLine[] | string, raw: Omit<MeetingSummary, "dropped">) {
  const text = Array.isArray(transcript) ? transcript.map((l) => `[${l.time}] ${l.speaker}: ${l.text}`).join("\n") : transcript;
  return { transcript: Array.isArray(transcript) ? JSON.stringify(transcript) : transcript, summary: JSON.stringify(verifyMeetingSummary(raw, text)) };
}

type Job = RecordingRow & { start_at: number; duration_min: number; meet_link: string };

/** One step for one Interview. Errors are recorded; after a few tries it stops and shows the reason. */
async function step(env: Env, r: Job) {
  const end = r.start_at + r.duration_min * 60000;
  let current: RecordingRow["status"] = r.status;
  try {
    if (r.status === "waiting" && r.upload_key) {
      // HR uploaded a recording: send it to Gemini (works for in-person Interviews too).
      if (!env.GEMINI_API_KEY) return void (await save(env, r.interview_id, "waiting", { error: "Waiting for Gemini to be set up (secret GEMINI_API_KEY)." }));
      if (!(await save(env, r.interview_id, "waiting", { status: "uploading", error: "" }, r.upload_key))) return;
      current = "uploading";
      const name = await uploadStored(env, r, `interview-${r.interview_id}`);
      if (!(await save(env, r.interview_id, "uploading", { status: "processing", gemini_file: name, error: "" }))) await deleteGeminiFile(env, name);
      return;
    }
    if (r.status === "waiting") {
      const code = meetingCode(r.meet_link);
      if (!code) return void (await save(env, r.interview_id, "waiting", { status: "no_recording", error: "This Interview has no Google Meet link." }));
      const found = await findConference(env, code, r.start_at - 3 * 3600000);
      const late = now() > end + GIVE_UP_AFTER;
      if (!found) {
        if (late) await save(env, r.interview_id, "waiting", { status: "no_recording", error: "No Google Meet session was found for this Interview." });
        return;
      }
      await save(env, r.interview_id, "waiting", { conference_record: found.conference });
      // No Gemini yet: skip the recording file and use Meet's transcript below.
      const gemini = Boolean(env.GEMINI_API_KEY);
      if (gemini && found.recording?.file) {
        if (!(await save(env, r.interview_id, "waiting", { status: "uploading", drive_file_id: found.recording.file }))) return;
        current = "uploading";
        try {
          const name = await uploadRecording(env, found.recording.file, `interview-${r.interview_id}`);
          // HR may have switched recording off meanwhile: then throw the copy away.
          if (!(await save(env, r.interview_id, "uploading", { status: "processing", gemini_file: name, error: "" }))) await deleteGeminiFile(env, name);
          return;
        } catch (e) {
          // Drive not allowed or not reachable: try Meet's own transcript before giving up.
          const text = found.ended ? await meetTranscript(env, found.conference, found.startedAt).catch(() => "") : "";
          if (text.length > 200) return summariseText(env, r.interview_id, "uploading", text);
          throw e;
        }
      }
      if (gemini && found.recording) {
        // Still being saved to Drive. After a day, explain instead of waiting for ever.
        if (late) await save(env, r.interview_id, "waiting", { status: "no_recording", error: "Google Meet did not finish saving the recording. Paste a transcript instead." });
        return;
      }
      // No recording at all: use Meet's transcript if there is one, once the meeting has ended.
      if (found.ended) {
        const text = await meetTranscript(env, found.conference, found.startedAt);
        if (text.length > 200) return summariseText(env, r.interview_id, "waiting", text);
      }
      if (late)
        await save(env, r.interview_id, "waiting", {
          status: "no_recording",
          error: gemini
            ? "The Interview was not recorded (no recording or transcript in Google Meet)."
            : "No Google Meet transcript was found. Gemini is not set up, so the recording itself is not used. Paste a transcript instead.",
        });
      return;
    }
    if (r.status === "processing") {
      const f = await geminiFileState(env, r.gemini_file);
      if (f.state === "PROCESSING") {
        if (now() > end + GIVE_UP_AFTER + 2 * 3600000) throw new MeetError("GEMINI_STUCK", "Gemini took too long to read the recording.");
        return;
      }
      if (f.state !== "ACTIVE") throw new MeetError(`GEMINI_FILE_${f.state}`, "Gemini could not read the recording. It will upload it again.");
      const out = await generate(env, [{ fileData: { fileUri: f.uri, mimeType: f.mime || "audio/mp4" } }, { text: AUDIO_INSTRUCTIONS }], AUDIO_SCHEMA);
      const transcript = Array.isArray(out.transcript) ? out.transcript.slice(0, 5000) : [];
      if (!transcript.length) throw new MeetError("GEMINI_EMPTY", "Gemini returned no transcript.");
      await save(env, r.interview_id, "processing", { ...finish(transcript, out), status: "done", source: r.upload_key ? "upload" : "meet", model: geminiModel(env), error: "", gemini_file: "" });
      await deleteGeminiFile(env, r.gemini_file);
    }
  } catch (e) {
    const code = e instanceof MeetError ? e.code : "ERROR";
    const message = e instanceof MeetError ? e.message : "Something went wrong.";
    if (!(e instanceof MeetError)) console.error("Recording step failed", e instanceof Error ? e.message : String(e));
    const attempts = r.attempts + 1;
    const permanent = /^(GOOGLE_PERMISSION|GEMINI_NOT_CONFIGURED|TOO_BIG|GEMINI_TOO_LONG|DRIVE_NOT_FOUND|UPLOAD_NOT_FOUND|GEMINI_NO_CREDIT)$/.test(code);
    const next: RecordingRow["status"] =
      permanent || attempts >= MAX_ATTEMPTS ? "failed" : code.startsWith("GEMINI_FILE_") ? "waiting" : current === "processing" ? "processing" : "waiting";
    // Leaving "processing": the Gemini copy is no longer needed.
    if (current === "processing" && next !== "processing") await deleteGeminiFile(env, r.gemini_file);
    await save(env, r.interview_id, current, { attempts, error: message.slice(0, 400), status: next, ...(next !== "processing" ? { gemini_file: "" } : {}) });
  }
}

async function summariseText(env: Env, id: string, expect: RecordingRow["status"], text: string) {
  const out = env.GEMINI_API_KEY
    ? await generate(env, [{ text: `${SUMMARY_RULES}\n\nInterview transcript from Google Meet:\n"""\n${text.slice(0, 400000)}\n"""` }], TEXT_SCHEMA)
    : await aiJson<Omit<MeetingSummary, "dropped">>(env, {
        feature: "interview_summary",
        actor: "system",
        system: SUMMARY_RULES,
        user: `Interview transcript from Google Meet:\n"""\n${text.slice(0, 200000)}\n"""`,
        schemaName: "interview_summary",
        schema: PASTE_SCHEMA,
        maxTokens: 12000,
      });
  await save(env, id, expect, { ...finish(text, out), status: "done", source: "meet_transcript", model: env.GEMINI_API_KEY ? geminiModel(env) : aiModel(env), error: "" });
}

/** A step can run up to ~10 minutes, so a claimed row is left alone for this long. */
const LEASE = 12 * 60000;

/** Cron: one recording step per run (each can take minutes), plus re-trying Meet auto-recording for upcoming Interviews. */
export async function processRecordings(env: Env) {
  const t = now();
  // An upload that never finished (Worker stopped mid-way): count it as a try, then try again.
  await env.DB.prepare(
    `UPDATE interview_recordings SET attempts=attempts+1, status=CASE WHEN attempts+1>=? THEN 'failed' ELSE 'waiting' END,
       error=CASE WHEN attempts+1>=? THEN 'Sending the recording to Gemini kept stopping.' ELSE error END, updated_at=?
     WHERE status='uploading' AND updated_at<?`,
  )
    .bind(MAX_ATTEMPTS, MAX_ATTEMPTS, t, t - 30 * 60000)
    .run();

  // Upcoming online Interviews where switching on Meet auto-recording did not work yet (e.g. the Meet link came later).
  const { results: upcoming } = await env.DB.prepare(
    `SELECT r.interview_id, i.meet_link FROM interview_recordings r JOIN interviews i ON i.id=r.interview_id
     WHERE r.record=1 AND r.declined=0 AND r.status='waiting' AND r.auto_record!='on' AND i.mode='online' AND i.meet_link!=''
       AND i.status IN ('scheduled','confirmed','reschedule_requested') AND i.start_at>? AND r.updated_at<? LIMIT 3`,
  )
    .bind(t, t - 3600000)
    .all<{ interview_id: string; meet_link: string }>();
  for (const u of upcoming) {
    const result = await setAutoRecording(env, { meet_link: u.meet_link }, true);
    await env.DB.prepare("UPDATE interview_recordings SET auto_record=?, updated_at=? WHERE interview_id=?").bind(result, now(), u.interview_id).run();
  }

  const { results } = await env.DB.prepare(
    `SELECT r.*, i.start_at, i.duration_min, i.meet_link FROM interview_recordings r JOIN interviews i ON i.id=r.interview_id
     WHERE r.record=1 AND r.declined=0 AND (i.mode='online' OR r.upload_key!='') AND i.status NOT IN ('cancelled','no_show') AND r.updated_at<?
       AND ((r.status='waiting' AND (r.upload_key!='' OR i.start_at + i.duration_min*60000 + 600000 < ?)) OR r.status='processing')
     ORDER BY r.updated_at LIMIT 3`,
  )
    .bind(t - LEASE, t)
    .all<Job>();
  for (const r of results) {
    // Claim it so an overlapping run leaves it alone.
    const claim = await env.DB.prepare("UPDATE interview_recordings SET updated_at=? WHERE interview_id=? AND status=? AND updated_at=?")
      .bind(now(), r.interview_id, r.status, r.updated_at)
      .run();
    if (!claim.meta.changes) continue;
    await step(env, r);
    return 1; // one per run: a step can take several minutes
  }
  return 0;
}
