import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { app } from "../worker/index";
import { encrypt } from "../worker/lib";
import type { Env } from "../worker/types";

class Bucket {
  objects = new Map<string, { value: Uint8Array; httpMetadata: any }>();
  async put(key: string, value: any, opts: any = {}) {
    let b: Uint8Array;
    if (typeof value === "string") b = new TextEncoder().encode(value);
    else if (value instanceof ReadableStream) b = new Uint8Array(await new Response(value).arrayBuffer());
    else b = new Uint8Array(value);
    this.objects.set(key, { value: b, httpMetadata: opts.httpMetadata });
    return {};
  }
  async head(key: string) {
    return this.objects.has(key) ? { key } : null;
  }
  async get(key: string) {
    const o = this.objects.get(key);
    if (!o) return null;
    return {
      key,
      size: o.value.byteLength,
      body: new Blob([o.value as BlobPart]).stream(),
      httpMetadata: o.httpMetadata,
      text: async () => new TextDecoder().decode(o.value),
    };
  }
  async delete(keys: string | string[]) {
    for (const k of Array.isArray(keys) ? keys : [keys]) this.objects.delete(k);
  }
  async list({ prefix = "" }: { prefix?: string } = {}) {
    return { objects: [...this.objects.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false };
  }
}

export function harness(extraEnv: Partial<Env> = {}) {
  const sql = new DatabaseSync(":memory:");
  for (const f of readdirSync(new URL("../migrations/", import.meta.url)).sort())
    sql.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8"));
  class Statement {
    constructor(private query: string, private args: any[] = []) {}
    bind(...args: any[]) {
      return new Statement(this.query, args);
    }
    async first<T>() {
      return ((sql.prepare(this.query).get(...this.args) as T) ?? null) as T | null;
    }
    async all() {
      return { results: sql.prepare(this.query).all(...this.args), success: true, meta: {} };
    }
    async run() {
      const x = sql.prepare(this.query).run(...this.args);
      return { success: true, meta: { changes: Number(x.changes) } };
    }
  }
  const DB = {
    prepare: (q: string) => new Statement(q),
    async batch(statements: Statement[]) {
      sql.exec("BEGIN");
      try {
        const out = [];
        for (const s of statements) out.push(await s.all());
        sql.exec("COMMIT");
        return out;
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
  };
  const env = {
    DB,
    RESUMES: new Bucket(),
    BACKUPS: new Bucket(),
    ASSETS: { fetch: async () => new Response("asset") },
    APP_ENV: "local",
    LOCAL_DEV_KEY: "local-test-key",
    PUBLIC_ORIGIN: "http://127.0.0.1:8787",
    ADMIN_ORIGIN: "http://127.0.0.1:8787",
    BOOTSTRAP_ADMIN_EMAIL: "admin@example.test",
    TOKEN_ENCRYPTION_KEY: "test-encryption-key-0123456789abcdef",
    GOOGLE_CLIENT_ID: "client.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "test-secret",
    GOOGLE_CALENDAR_ID: "recruiting@group.calendar.google.com",
    ...extraEnv,
  } as unknown as Env;

  const call = async (path: string, init: RequestInit & { user?: string; json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    if (init.user !== undefined) {
      headers.set("X-Local-Dev-Key", "local-test-key");
      headers.set("X-Local-Dev-User", init.user);
    }
    let body = init.body;
    if (init.json !== undefined) {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(init.json);
    }
    const res = await app.fetch(new Request(`http://127.0.0.1:8787${path}`, { ...init, headers, body }), env);
    const type = res.headers.get("Content-Type") || "";
    const data = type.includes("json") ? await res.json() : null;
    return { status: res.status, data: data as any, res };
  };

  const insert = (table: string, row: Record<string, unknown>) => {
    const keys = Object.keys(row);
    sql.prepare(`INSERT INTO ${table}(${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`).run(...(Object.values(row) as any[]));
  };

  const t = Date.now();
  insert("staff", { id: "s-admin", email: "admin@example.test", name: "Aina Admin", role: "admin", active: 1, created_at: t });
  insert("staff", { id: "s-hr", email: "hr@example.test", name: "Hana HR", role: "admin", active: 1, created_at: t });
  insert("staff", { id: "s-hod", email: "hod@example.test", name: "Hadi HOD", role: "hod", active: 1, created_at: t });
  insert("staff", { id: "s-int", email: "int@example.test", name: "Ivan Interviewer", role: "interviewer", active: 1, created_at: t });
  insert("staff", { id: "s-int2", email: "int2@example.test", name: "Ida Interviewer", role: "interviewer", active: 1, created_at: t });
  insert("jobs", { id: "job-1", slug: "ops-exec", title: "Operations Executive", status: "open", created_at: t, updated_at: t });
  insert("jobs", { id: "job-closed", slug: "old-role", title: "Old Role", status: "closed", created_at: t, updated_at: t });

  const connectGoogle = async () =>
    insert("integrations", { key: "google_refresh_token", encrypted_value: await encrypt(env, "refresh-1"), updated_at: Date.now() });

  return { sql, env, call, insert, connectGoogle, close: () => sql.close() };
}

export const pdfFile = (name = "resume.pdf") => new File(["%PDF-1.4\nSynthetic resume\n%%EOF"], name, { type: "application/pdf" });

/** A complete set of v2 details for a full-time job. */
export function validDetails(extra: Record<string, unknown> = {}) {
  return {
    age_range: "23-27",
    state: "selangor",
    area: "Cheras",
    employment_status: "seeking",
    start_when: "2w",
    why_join: "我想在一个快乐学习的环境里成长，也想帮助更多学生找到自己的方向，一起把事情做好。",
    heard_from: ["instagram"],
    ...extra,
  };
}

export function applicationForm(overrides: Record<string, string | File | null> = {}) {
  const f = new FormData();
  const fields: Record<string, string | File | null> = {
    job_slug: "ops-exec",
    name: "Synthetic Candidate",
    email: "Candidate@Example.test",
    country_code: "+60",
    phone: "012-345 6789",
    portfolio: "",
    note: "",
    privacy: "on",
    whatsapp: "on",
    submission_key: crypto.randomUUID(),
    resume: pdfFile(),
    details: JSON.stringify(validDetails()),
    ...overrides,
  };
  for (const [k, v] of Object.entries(fields)) if (v !== null && v !== undefined) f.set(k, v);
  return f;
}

/** Minimal fake of the Google token + Calendar events API. */
export function fakeGoogle() {
  const events = new Map<string, any>();
  /** Free/busy (F4): busy times per email, calendars Google won't show, and a missing permission. */
  const busy = new Map<string, { start: number; end: number }[]>();
  const unreadable = new Set<string>();
  let freeBusyDenied = false;
  const requests: { method: string; url: string; body: any }[] = [];
  let failNext = 0;
  const fetchMock = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = (init.method || "GET").toUpperCase();
    const body = typeof init.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : null;
    requests.push({ method, url, body });
    if (url.startsWith("https://oauth2.googleapis.com/token")) return Response.json({ access_token: "access-1" });
    if (url === "https://www.googleapis.com/calendar/v3/freeBusy") {
      if (freeBusyDenied) return new Response("forbidden", { status: 403 });
      const calendars: Record<string, unknown> = {};
      for (const { id } of body.items) {
        calendars[id] = unreadable.has(id)
          ? { errors: [{ domain: "global", reason: "notFound" }] }
          : { busy: (busy.get(id) || []).map((b) => ({ start: new Date(b.start).toISOString(), end: new Date(b.end).toISOString() })) };
      }
      return Response.json({ calendars });
    }
    if (!url.startsWith("https://www.googleapis.com/calendar/v3/")) throw new Error(`Unexpected fetch ${url}`);
    if (failNext > 0) {
      failNext--;
      return new Response("err", { status: 500 });
    }
    const path = new URL(url).pathname;
    const m = /\/events(?:\/([^/]+))?$/.exec(path)!;
    const id = m[1];
    const withMeet = (e: any) => ({ ...e, hangoutLink: e.conference ? `https://meet.google.com/${e.id.slice(0, 3)}-abcd-efg` : undefined });
    if (method === "POST") {
      if (events.has(body.id)) return new Response("dup", { status: 409 });
      const e = { ...body, conference: Boolean(body.conferenceData?.createRequest) };
      events.set(body.id, e);
      return Response.json(withMeet(e));
    }
    if (method === "PATCH") {
      const e = events.get(id);
      if (!e) return new Response("nf", { status: 404 });
      const next = { ...e, ...body, conference: e.conference || Boolean(body.conferenceData?.createRequest) };
      if (body.conferenceData === null) next.conference = false;
      events.set(id, next);
      return Response.json(withMeet(next));
    }
    if (method === "GET") {
      const e = events.get(id);
      return e ? Response.json(withMeet(e)) : new Response("nf", { status: 404 });
    }
    if (method === "DELETE") {
      if (!events.has(id)) return new Response("gone", { status: 410 });
      events.get(id).status = "cancelled";
      return new Response(null, { status: 204 });
    }
    return new Response("bad", { status: 400 });
  };
  return {
    events,
    requests,
    fetchMock,
    failNextCalendarCalls: (n: number) => {
      failNext = n;
    },
    busy,
    unreadable,
    denyFreeBusy: (v: boolean) => {
      freeBusyDenied = v;
    },
  };
}
