import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applicationForm, fakeGoogle, harness } from "./harness";
import { verifyMeetingSummary } from "../worker/interviewSummary";
import { processRecordings as runPipeline } from "../worker/meetRecording";
import { BRAND } from "../shared/brand";

// Workers-only stream used to pass the recording through without buffering.
(globalThis as any).FixedLengthStream ??= class {
  readable: ReadableStream;
  writable: WritableStream;
  constructor() {
    const t = new TransformStream();
    this.readable = t.readable;
    this.writable = t.writable;
  }
};

const HR = "hr@example.test";
const TRANSCRIPT = [
  { time: "00:05", speaker: "Interviewer", text: "可以先介绍一下你自己吗？" },
  { time: "00:12", speaker: "Candidate", text: "我在 ABC College 做了三年 student recruitment，主要负责 open day 和 school roadshow。" },
  { time: "03:40", speaker: "Candidate", text: "请问这个职位需要周末上班吗？" },
];
const SUMMARY = {
  highlights: [
    { point: "Three years in student recruitment at another college", quote: "我在 ABC College 做了三年 student recruitment", time: "00:12" },
    { point: "Invented point", quote: "I managed a team of fifty", time: "05:00" },
    { point: "Strongly recommended for hire", quote: "主要负责 open day 和 school roadshow", time: "00:12" },
  ],
  candidate_questions: [{ point: "Asked about weekend work", quote: "这个职位需要周末上班吗", time: "03:40" }],
  follow_ups: [],
};

interface World {
  conferences: { name: string; startTime: string; endTime?: string }[];
  recordings: { state: string; driveDestination?: { file: string } }[];
  entries: { text: string; startTime: string }[];
  driveStatus: number;
  geminiFiles: Map<string, string>;
  deleted: string[];
  patched: any[];
  uploadedBytes: number;
  uploadMime?: string;
  noCredit?: boolean;
}

let h: ReturnType<typeof harness>;
let g: ReturnType<typeof fakeGoogle>;
let w: World;
let openAi: any[];

beforeEach(async () => {
  h = harness({ GEMINI_API_KEY: "gem-test", GEMINI_MODEL: "gemini-test", OPENAI_API_KEY: "sk-test", OPENAI_MODEL: "test-model" });
  g = fakeGoogle();
  openAi = [];
  w = { conferences: [], recordings: [], entries: [], driveStatus: 200, geminiFiles: new Map(), deleted: [], patched: [], uploadedBytes: 0 };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = (init.method || "GET").toUpperCase();
    const json = (x: unknown, status = 200) => Response.json(x, { status });
    if (url.startsWith("https://meet.googleapis.com/v2/spaces/")) {
      if (method === "GET") return json({ name: "spaces/REALID123", meetingCode: url.split("/").pop() });
      w.patched.push({ url, body: JSON.parse(String(init.body)) });
      return json({});
    }
    if (url.startsWith("https://meet.googleapis.com/v2/conferenceRecords?")) return json({ conferenceRecords: w.conferences });
    if (/conferenceRecords\/[^/]+\/recordings/.test(url)) return json({ recordings: w.recordings });
    if (/conferenceRecords\/[^/]+\/transcripts\?|\/transcripts$/.test(url)) return json({ transcripts: w.entries.length ? [{ name: "conferenceRecords/c1/transcripts/t1" }] : [] });
    if (url.includes("/transcripts/t1/entries")) return json({ transcriptEntries: w.entries });
    if (url.startsWith("https://www.googleapis.com/drive/v3/files/")) {
      if (w.driveStatus !== 200) return json({ error: { message: "insufficient scope" } }, w.driveStatus);
      if (url.includes("alt=media")) return new Response(new Uint8Array(1234));
      return json({ size: "1234", mimeType: "video/mp4", capabilities: { canDownload: true } });
    }
    if (url === "https://generativelanguage.googleapis.com/upload/v1beta/files") {
      if (w.noCredit) return json({ error: { message: "Your prepayment credits are depleted." } }, 402);
      expect(new Headers(init.headers).get("x-goog-api-key")).toBe("gem-test");
      w.uploadMime = new Headers(init.headers).get("X-Goog-Upload-Header-Content-Type") || "";
      return new Response("{}", { headers: { "x-goog-upload-url": "https://upload.example/session-1" } });
    }
    if (url === "https://upload.example/session-1") {
      w.uploadedBytes = (await new Response(init.body as ReadableStream).arrayBuffer()).byteLength;
      w.geminiFiles.set("files/f1", "ACTIVE");
      return json({ file: { name: "files/f1", uri: "https://generativelanguage.googleapis.com/v1beta/files/f1" } });
    }
    if (url === "https://generativelanguage.googleapis.com/v1beta/files/f1") {
      if (method === "DELETE") {
        w.deleted.push("files/f1");
        return json({});
      }
      return json({ state: w.geminiFiles.get("files/f1"), uri: "https://generativelanguage.googleapis.com/v1beta/files/f1", mimeType: "audio/mp4" });
    }
    if (url === "https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent") {
      const body = JSON.parse(String(init.body));
      expect(body.generationConfig.responseMimeType).toBe("application/json");
      const fromText = body.contents[0].parts[0].text;
      const transcript = fromText ? [{ time: "", speaker: "Speaker", text: "我在 ABC College 做了三年 student recruitment" }] : TRANSCRIPT;
      return json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify({ transcript, ...SUMMARY }) }] } }] });
    }
    if (url === "https://api.openai.com/v1/chat/completions") {
      openAi.push(JSON.parse(String(init.body)));
      return json({ choices: [{ message: { content: JSON.stringify(SUMMARY) }, finish_reason: "stop" }] });
    }
    return g.fetchMock(input, init);
  });
  await h.connectGoogle();
  await h.call("/api/public/applications", { method: "POST", body: applicationForm() });
});
afterEach(() => {
  vi.unstubAllGlobals();
  h.close();
});

/** One cron run; rows were just touched, so step past the 12-minute claim first. */
async function processRecordings(env: any) {
  h.sql.prepare("UPDATE interview_recordings SET updated_at=0").run();
  return runPipeline(env);
}
const appId = () => (h.sql.prepare("SELECT id FROM applications").get() as any).id as string;
const rec = () => h.sql.prepare("SELECT * FROM interview_recordings").get() as any;
async function schedule(extra: Record<string, unknown> = {}) {
  const r = await h.call(`/api/admin/applications/${appId()}/interviews`, {
    method: "POST",
    user: HR,
    json: { start_at: Date.now() + 86400000, duration_min: 60, mode: "online", interviewer_ids: ["s-int"], ...extra },
  });
  return r.data.interview;
}
/** Pretend the Interview is over. */
const finishInterview = () => h.sql.prepare("UPDATE interviews SET start_at=?").run(Date.now() - 2 * 3600000);

describe("F1 summary checking", () => {
  it("keeps only quotes found in the transcript (Chinese and English mixed) and no verdicts", () => {
    const text = TRANSCRIPT.map((l) => `[${l.time}] ${l.speaker}: ${l.text}`).join("\n");
    const s = verifyMeetingSummary(SUMMARY, text);
    expect(s.highlights.map((p) => p.point)).toEqual(["Three years in student recruitment at another college"]);
    expect(s.candidate_questions).toHaveLength(1);
    expect(s.dropped).toBe(2);
  });
});

describe("F1 recording settings", () => {
  it("records online Interviews by default and asks Meet to record automatically", async () => {
    const iv = await schedule();
    expect(rec()).toMatchObject({ interview_id: iv.id, record: 1, declined: 0, status: "waiting", auto_record: "on" });
    expect(w.patched[0].url).toContain("spaces/REALID123?updateMask=");
    expect(w.patched[0].body.config.artifactConfig.recordingConfig.autoRecordingGeneration).toBe("ON");
    expect(w.patched[0].body.config.artifactConfig.transcriptionConfig.autoTranscriptionGeneration).toBe("ON");
  });

  it("does not record in-person Interviews, and stops when the candidate declines", async () => {
    await schedule({ mode: "onsite", location: `${BRAND.name}, Level 3` });
    expect(rec()).toMatchObject({ record: 0, status: "off" });

    h.sql.prepare("DELETE FROM interview_recordings").run();
    h.sql.prepare("DELETE FROM interview_interviewers").run();
    h.sql.prepare("DELETE FROM interviews").run();
    const iv = await schedule();
    expect((await h.call(`/api/admin/interviews/${iv.id}/recording`, { method: "PUT", user: "hod@example.test", json: { record: true, declined: true } })).status).toBe(403);
    const r = await h.call(`/api/admin/interviews/${iv.id}/recording`, { method: "PUT", user: HR, json: { record: true, declined: true } });
    expect(r.data.recording).toMatchObject({ declined: true, status: "off" });
    expect(w.patched.at(-1).body.config.artifactConfig.recordingConfig.autoRecordingGeneration).toBe("OFF");
    finishInterview();
    w.conferences = [{ name: "conferenceRecords/c1", startTime: new Date().toISOString(), endTime: new Date().toISOString() }];
    expect(await processRecordings(h.env)).toBe(0);
  });
});

describe("F1 recording pipeline", () => {
  it("finds the recording, streams it to Gemini, and saves a checked summary and transcript", async () => {
    const iv = await schedule();
    expect(await processRecordings(h.env)).toBe(0); // not over yet
    finishInterview();
    w.conferences = [{ name: "conferenceRecords/c1", startTime: new Date(Date.now() - 2 * 3600000).toISOString(), endTime: new Date().toISOString() }];
    w.recordings = [{ state: "ENDED" }];
    await processRecordings(h.env);
    expect(rec().status).toBe("waiting"); // file not ready yet
    w.recordings = [{ state: "FILE_GENERATED", driveDestination: { file: "drive-file-1" } }];
    h.sql.prepare("UPDATE interview_recordings SET updated_at=0").run();
    await processRecordings(h.env);
    expect(rec()).toMatchObject({ status: "processing", gemini_file: "files/f1", drive_file_id: "drive-file-1" });
    expect(w.uploadedBytes).toBe(1234);
    await processRecordings(h.env);
    const r = rec();
    expect(r).toMatchObject({ status: "done", source: "meet", model: "gemini-test", gemini_file: "" });
    expect(JSON.parse(r.transcript)).toHaveLength(3);
    expect(JSON.parse(r.summary).highlights).toHaveLength(1);
    expect(w.deleted).toEqual(["files/f1"]);

    // The applicant page shows it to Admin and to the assigned interviewer, not to other interviewers.
    const admin = await h.call(`/api/admin/applications/${appId()}`, { user: HR });
    expect(admin.data.interviews[0].recording.summary.highlights[0].quote).toContain("ABC College");
    const assigned = await h.call(`/api/admin/applications/${appId()}`, { user: "int@example.test" });
    expect(assigned.data.interviews[0].recording.status).toBe("done");
    h.insert("interview_interviewers", { interview_id: iv.id, staff_id: "s-int2" });
    h.sql.prepare("DELETE FROM interview_interviewers WHERE staff_id='s-int'").run();
    const other = await h.call(`/api/admin/applications/${appId()}`, { user: "int@example.test" });
    expect(other.status).toBe(403);
  });

  it("uses Meet's own transcript when Drive is not allowed", async () => {
    await schedule();
    finishInterview();
    w.conferences = [{ name: "conferenceRecords/c1", startTime: new Date(Date.now() - 2 * 3600000).toISOString(), endTime: new Date().toISOString() }];
    w.recordings = [{ state: "FILE_GENERATED", driveDestination: { file: "drive-file-1" } }];
    w.driveStatus = 403;
    w.entries = [{ text: "我在 ABC College 做了三年 student recruitment，主要负责 open day。".repeat(5), startTime: new Date().toISOString() }];
    await processRecordings(h.env);
    expect(rec()).toMatchObject({ status: "done", source: "meet_transcript" });
  });

  it("without Gemini, summarises Meet's transcript with the normal AI service and leaves the recording alone", async () => {
    h.env.GEMINI_API_KEY = undefined;
    await schedule();
    finishInterview();
    w.conferences = [{ name: "conferenceRecords/c1", startTime: new Date(Date.now() - 2 * 3600000).toISOString(), endTime: new Date().toISOString() }];
    w.recordings = [{ state: "FILE_GENERATED", driveDestination: { file: "drive-file-1" } }];
    // Transcript not ready yet: keep waiting.
    await processRecordings(h.env);
    expect(rec()).toMatchObject({ status: "waiting", drive_file_id: "" });
    w.entries = [{ text: "我在 ABC College 做了三年 student recruitment，主要负责 open day。".repeat(5), startTime: new Date().toISOString() }];
    await processRecordings(h.env);
    expect(rec()).toMatchObject({ status: "done", source: "meet_transcript", model: "test-model" });
    expect(w.uploadedBytes).toBe(0);
    expect(openAi).toHaveLength(1);
    expect(openAi[0].messages[1].content).toContain("ABC College");
    const s = await h.call("/api/admin/settings", { user: HR });
    expect(s.data.recordings).toMatchObject({ gemini: false, model: "test-model" });
  });

  it("without Gemini and without a Meet transcript, explains after a day", async () => {
    h.env.GEMINI_API_KEY = undefined;
    await schedule();
    h.sql.prepare("UPDATE interviews SET start_at=?").run(Date.now() - 30 * 3600000);
    w.conferences = [{ name: "conferenceRecords/c1", startTime: new Date(Date.now() - 30 * 3600000).toISOString(), endTime: new Date(Date.now() - 29 * 3600000).toISOString() }];
    w.recordings = [{ state: "FILE_GENERATED", driveDestination: { file: "drive-file-1" } }];
    await processRecordings(h.env);
    expect(rec().status).toBe("no_recording");
    expect(rec().error).toContain("Gemini is not set up");
  });

  it("explains when Google permission is missing, and gives up when nothing was recorded", async () => {
    await schedule();
    finishInterview();
    w.conferences = [{ name: "conferenceRecords/c1", startTime: new Date(Date.now() - 2 * 3600000).toISOString(), endTime: new Date().toISOString() }];
    w.recordings = [{ state: "FILE_GENERATED", driveDestination: { file: "drive-file-1" } }];
    w.driveStatus = 403;
    await processRecordings(h.env);
    expect(rec()).toMatchObject({ status: "failed" });
    expect(rec().error).toContain("Reconnect Google Calendar");

    // Retry after fixing; nothing recorded and a day has passed.
    expect((await h.call(`/api/admin/interviews/${rec().interview_id}/recording/retry`, { method: "POST", user: HR })).status).toBe(200);
    w.recordings = [];
    h.sql.prepare("UPDATE interviews SET start_at=?").run(Date.now() - 30 * 3600000);
    await processRecordings(h.env);
    expect(rec()).toMatchObject({ status: "no_recording" });
  });
});

describe("F1 pipeline safety", () => {
  it("does not let two runs work on the same recording, and keeps the file on a short Gemini outage", async () => {
    await schedule();
    finishInterview();
    w.conferences = [{ name: "conferenceRecords/c1", startTime: new Date(Date.now() - 2 * 3600000).toISOString(), endTime: new Date().toISOString() }];
    w.recordings = [{ state: "FILE_GENERATED", driveDestination: { file: "drive-file-1" } }];
    await processRecordings(h.env);
    expect(rec().status).toBe("processing");
    // Straight away, without stepping past the claim: nothing to do.
    expect(await runPipeline(h.env)).toBe(0);
    // Gemini briefly down: still processing, same file, one try counted.
    w.geminiFiles.set("files/f1", "PROCESSING");
    await processRecordings(h.env);
    expect(rec()).toMatchObject({ status: "processing", gemini_file: "files/f1" });
    // Try again is only for problems: a summary being made or finished is never redone.
    expect((await h.call(`/api/admin/interviews/${rec().interview_id}/recording/retry`, { method: "POST", user: HR })).data.error.code).toBe("NOT_FAILED");
  });

  it("stops Meet recording when the Interview is cancelled or moved to in person", async () => {
    const iv = await schedule();
    await h.call(`/api/admin/interviews/${iv.id}/cancel`, { method: "POST", user: HR });
    expect(rec()).toMatchObject({ status: "off", auto_record: "off" });
    expect(w.patched.at(-1).body.config.artifactConfig.recordingConfig.autoRecordingGeneration).toBe("OFF");

    h.sql.prepare("DELETE FROM interview_recordings").run();
    const iv2 = await schedule({ start_at: Date.now() + 2 * 86400000 });
    w.patched = [];
    await h.call(`/api/admin/interviews/${iv2.id}`, {
      method: "PATCH",
      user: HR,
      json: { start_at: Date.now() + 2 * 86400000, duration_min: 60, mode: "onsite", location: `${BRAND.name}, Level 3`, interviewer_ids: ["s-int"], owner_staff_id: "s-hr" },
    });
    expect(w.patched[0].body.config.artifactConfig.recordingConfig.autoRecordingGeneration).toBe("OFF");
    expect((h.sql.prepare("SELECT status, record FROM interview_recordings WHERE interview_id=?").get(iv2.id) as any)).toMatchObject({ status: "off", record: 0 });
  });
});

describe("F1 pasted transcript", () => {
  it("summarises a pasted transcript with the AI service, Admin only", async () => {
    const iv = await schedule({ mode: "onsite", location: `${BRAND.name}, Level 3` });
    const text = TRANSCRIPT.map((l) => `${l.speaker}: ${l.text}`).join("\n").repeat(3);
    expect((await h.call(`/api/admin/interviews/${iv.id}/transcript`, { method: "POST", user: "hod@example.test", json: { text } })).status).toBe(403);
    const r = await h.call(`/api/admin/interviews/${iv.id}/transcript`, { method: "POST", user: HR, json: { text } });
    expect(r.status).toBe(200);
    expect(r.data.recording).toMatchObject({ status: "done", source: "paste" });
    expect(r.data.recording.summary.highlights).toHaveLength(1);
    expect(openAi[0].messages[1].content).toContain("ABC College");

    const del = await h.call(`/api/admin/interviews/${iv.id}/summary`, { method: "DELETE", user: HR });
    expect(del.data.recording).toMatchObject({ status: "off", summary: null, transcript: null });
  });

  it("is deleted with the candidate", async () => {
    await schedule();
    const cid = (h.sql.prepare("SELECT candidate_id FROM applications").get() as any).candidate_id;
    expect((await h.call(`/api/admin/candidates/${cid}`, { method: "DELETE", user: "admin@example.test" })).status).toBe(200);
    expect(h.sql.prepare("SELECT COUNT(*) n FROM interview_recordings").get()).toEqual({ n: 0 });
  });
});

describe("F1 uploaded recording", () => {
  const audio = (n = 1234) => new Uint8Array(new ArrayBuffer(n));
  const send = (id: string, name: string, bytes: Uint8Array, user = HR, size = bytes.byteLength) =>
    h.call(`/api/admin/interviews/${id}/recording/file`, {
      method: "POST",
      user,
      body: bytes as BodyInit,
      headers: { "Content-Type": "audio/x-m4a", "X-File-Name": encodeURIComponent(name), "Content-Length": String(size) },
    });
  const bucket = () => (h.env.RESUMES as any).objects as Map<string, unknown>;

  it("takes an in-person recording, sends it to Gemini and keeps the file for download", async () => {
    const iv = await schedule({ mode: "onsite", location: `${BRAND.name}, Level 3` });
    expect(rec().status).toBe("off");
    expect((await send(iv.id, "面试 1.m4a", audio(), "hod@example.test")).status).toBe(403);
    expect((await send(iv.id, "notes.amr", audio())).status).toBe(415);
    expect((await send(iv.id, "big.m4a", audio(10), HR, 96 * 1024 * 1024)).status).toBe(413);
    const up = await send(iv.id, "面试 1.m4a", audio());
    expect(up.status).toBe(200);
    expect(up.data.recording).toMatchObject({ status: "waiting", upload: { name: "面试 1.m4a", size: 1234 } });
    const key = rec().upload_key as string;
    expect(key).toMatch(new RegExp(`^recordings/${iv.id}/.+\\.m4a$`));
    expect(bucket().has(key)).toBe(true);

    // Not over yet is fine: an upload is processed straight away. Two runs: upload, then transcript + summary.
    await processRecordings(h.env);
    expect(rec()).toMatchObject({ status: "processing", gemini_file: "files/f1" });
    expect(w.uploadedBytes).toBe(1234);
    expect(w.uploadMime).toBe("audio/mp4");
    await processRecordings(h.env);
    expect(rec()).toMatchObject({ status: "done", source: "upload", gemini_file: "" });
    expect(w.deleted).toContain("files/f1");
    expect(bucket().has(key)).toBe(true);

    // Download: Admin and HOD yes; an interviewer only for their own Interview.
    const dl = await h.call(`/api/admin/interviews/${iv.id}/recording/file`, { user: "hod@example.test" });
    expect(dl.status).toBe(200);
    expect(dl.res.headers.get("Content-Disposition")).toContain(encodeURIComponent("面试 1.m4a"));
    expect((await dl.res.arrayBuffer()).byteLength).toBe(1234);
    expect((await h.call(`/api/admin/interviews/${iv.id}/recording/file`, { user: "int2@example.test" })).status).toBe(403);
    expect((await h.call(`/api/admin/interviews/${iv.id}/recording/file`, { user: "int@example.test" })).status).toBe(200);

    // Delete the file: the summary stays.
    const del = await h.call(`/api/admin/interviews/${iv.id}/recording/file`, { method: "DELETE", user: HR });
    expect(del.data.recording).toMatchObject({ status: "done", upload: null });
    expect(bucket().has(key)).toBe(false);
  });

  it("waits for Gemini, refuses when declined or busy, replaces an older file, and is deleted with the candidate", async () => {
    h.env.GEMINI_API_KEY = undefined;
    const iv = await schedule();
    await send(iv.id, "first.mp3", audio());
    const first = rec().upload_key;
    await processRecordings(h.env);
    expect(rec()).toMatchObject({ status: "waiting", error: expect.stringContaining("GEMINI_API_KEY") });
    expect(w.uploadedBytes).toBe(0);

    await send(iv.id, "second.mp3", audio(2000));
    expect(bucket().has(first)).toBe(false);
    const second = rec().upload_key;
    expect(rec()).toMatchObject({ upload_name: "second.mp3", upload_size: 2000, upload_mime: "audio/mp3" });

    h.env.GEMINI_API_KEY = "gem-test";
    await processRecordings(h.env);
    expect(rec().status).toBe("processing");
    expect(w.uploadMime).toBe("audio/mp3");
    expect((await send(iv.id, "third.mp3", audio())).status).toBe(409);

    await h.call(`/api/admin/interviews/${iv.id}/recording`, { method: "PUT", user: HR, json: { record: true, declined: true } });
    expect((await send(iv.id, "third.mp3", audio())).status).toBe(409);

    // A no-show Interview cannot take an upload.
    h.sql.prepare("UPDATE interviews SET status='no_show'").run();
    expect((await send(iv.id, "third.mp3", audio())).status).toBe(409);
    h.sql.prepare("UPDATE interviews SET status='scheduled'").run();

    const cand = (h.sql.prepare("SELECT candidate_id FROM applications").get() as any).candidate_id;
    const d = await h.call(`/api/admin/candidates/${cand}`, { method: "DELETE", user: HR });
    expect(d.status).toBe(200);
    expect(bucket().has(second)).toBe(false);
  });

  it("keeps an uploaded recording when an online Interview is moved to in person", async () => {
    const iv = await schedule();
    await send(iv.id, "online.mp3", audio());
    await h.call(`/api/admin/interviews/${iv.id}`, {
      method: "PATCH",
      user: HR,
      json: { start_at: Date.now() + 86400000, duration_min: 60, mode: "onsite", location: `${BRAND.name}, Level 3`, interviewer_ids: ["s-int"], owner_staff_id: "s-hr" },
    });
    expect(rec()).toMatchObject({ status: "waiting", record: 1, upload_name: "online.mp3" });
    await processRecordings(h.env);
    expect(rec().status).toBe("processing");
  });
});

describe("F1 Gemini test button", () => {
  it("lets Admin check the key and model with a short audio clip", async () => {
    expect((await h.call("/api/admin/settings/recordings/test", { method: "POST", user: "hod@example.test" })).status).toBe(403);
    const r = await h.call("/api/admin/settings/recordings/test", { method: "POST", user: HR });
    expect(r.status).toBe(200);
    expect(r.data.model).toBe("gemini-test");
    h.env.GEMINI_API_KEY = undefined;
    expect((await h.call("/api/admin/settings/recordings/test", { method: "POST", user: HR })).status).toBe(409);
  });
});

describe("F1 Gemini without credit", () => {
  it("stops with a plain message and offers Try again", async () => {
    const iv = await schedule({ mode: "onsite", location: `${BRAND.name}, Level 3` });
    w.noCredit = true;
    await h.call(`/api/admin/interviews/${iv.id}/recording/file`, {
      method: "POST",
      user: HR,
      body: new Uint8Array(new ArrayBuffer(100)) as BodyInit,
      headers: { "X-File-Name": "a.mp3", "Content-Length": "100" },
    });
    await processRecordings(h.env);
    expect(rec()).toMatchObject({ status: "failed", attempts: 1 });
    expect(rec().error).toContain("no credit");
    w.noCredit = false;
    expect((await h.call(`/api/admin/interviews/${iv.id}/recording/retry`, { method: "POST", user: HR })).status).toBe(200);
    await processRecordings(h.env);
    expect(rec().status).toBe("processing");
  });
});
