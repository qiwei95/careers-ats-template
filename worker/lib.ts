import { unzipSync } from "fflate";
import { MAX_PORTFOLIO_BYTES, PORTFOLIO_EXTS } from "../shared/jobs";
import type { Env } from "./types";

export const now = () => Date.now();
export const uid = () => crypto.randomUUID();

/** An error that is safe to show to the caller. */
export class Problem extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

const encoder = new TextEncoder();
const hex = (x: ArrayBuffer) =>
  Array.from(new Uint8Array(x), (b) => b.toString(16).padStart(2, "0")).join("");

export const sha256 = async (x: string) =>
  hex(await crypto.subtle.digest("SHA-256", encoder.encode(x)));

export function constantTimeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function aesKey(env: Env, usage: KeyUsage) {
  if (!env.TOKEN_ENCRYPTION_KEY || env.TOKEN_ENCRYPTION_KEY.length < 32)
    throw new Problem(503, "ENCRYPTION_NOT_CONFIGURED", "The encryption key is missing. Contact an admin.");
  return crypto.subtle.importKey(
    "raw",
    await crypto.subtle.digest("SHA-256", encoder.encode(env.TOKEN_ENCRYPTION_KEY)),
    { name: "AES-GCM" },
    false,
    [usage],
  );
}

export async function encrypt(env: Env, value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const out = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await aesKey(env, "encrypt"),
    encoder.encode(value),
  );
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(out)));
}

export async function decrypt(env: Env, value: string) {
  const b = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
  return new TextDecoder().decode(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b.slice(0, 12) },
      await aesKey(env, "decrypt"),
      b.slice(12),
    ),
  );
}

export async function getSetting(env: Env, key: string) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key=?")
    .bind(key)
    .first<{ value: string }>();
  return row?.value ?? null;
}

export async function putSetting(env: Env, key: string, value: string) {
  await env.DB.prepare(
    "INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
  )
    .bind(key, value)
    .run();
}

export function logStatement(
  env: Env,
  actor: string,
  action: string,
  target: string,
  applicationId: string | null,
  detail: Record<string, unknown> | string = "",
) {
  return env.DB.prepare(
    "INSERT INTO activity_log(id,actor,action,target,application_id,detail,created_at) VALUES (?,?,?,?,?,?,?)",
  ).bind(
    uid(),
    actor,
    action,
    target,
    applicationId,
    typeof detail === "string" ? detail : JSON.stringify(detail),
    now(),
  );
}

export const MAX_RESUME_BYTES = 10 * 1024 * 1024;
export const PDF_TYPE = "application/pdf";
export const DOCX_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Checks the real file content, not just the extension. */
export function detectResumeType(name: string, bytes: Uint8Array): string {
  if (bytes.length === 0 || bytes.length > MAX_RESUME_BYTES)
    throw new Problem(400, "FILE_SIZE", "Please upload a PDF or DOCX file up to 10MB.");
  const ext = name.toLowerCase().split(".").pop();
  if (ext === "pdf" && new TextDecoder().decode(bytes.slice(0, 5)) === "%PDF-")
    return PDF_TYPE;
  if (ext === "docx" && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    let total = 0;
    try {
      const files = unzipSync(bytes, {
        filter: (f) => {
          total += f.originalSize;
          if (f.originalSize > 15 * 1024 * 1024 || total > 25 * 1024 * 1024)
            throw new Error("ZIP_LIMIT");
          return ["[Content_Types].xml", "word/document.xml"].includes(f.name);
        },
      });
      if (files["word/document.xml"] && files["[Content_Types].xml"]) return DOCX_TYPE;
    } catch {
      throw new Problem(400, "INVALID_DOCX", "This DOCX file is damaged or too complex. Please upload a PDF instead.");
    }
  }
  throw new Problem(
    400,
    "FILE_FORMAT",
    "The file must be a real PDF or DOCX. Old .doc files and renamed files are not accepted.",
  );
}

export const PPTX_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const PORTFOLIO_MIME: Record<string, string> = {
  pdf: PDF_TYPE,
  pptx: PPTX_TYPE,
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};
const startsWith = (b: Uint8Array, sig: number[]) => sig.every((x, i) => b[i] === x);

/** Portfolio files: PDF, PowerPoint, JPG or PNG. Checks the real content, not just the extension. */
export function detectPortfolioType(name: string, bytes: Uint8Array): { type: string; ext: string } {
  const bad = (msg: string) => new Problem(400, "PORTFOLIO_FORMAT", msg);
  if (bytes.length === 0 || bytes.length > MAX_PORTFOLIO_BYTES)
    throw new Problem(400, "FILE_SIZE", "Please upload a portfolio file up to 25MB.");
  let ext = name.toLowerCase().split(".").pop() || "";
  if (!PORTFOLIO_EXTS.includes(ext))
    throw bad("The portfolio must be a PDF, PowerPoint (PPTX), JPG or PNG file.");
  if (ext === "jpeg") ext = "jpg";
  const ok =
    (ext === "pdf" && new TextDecoder().decode(bytes.slice(0, 5)) === "%PDF-") ||
    (ext === "jpg" && startsWith(bytes, [0xff, 0xd8, 0xff])) ||
    (ext === "png" && startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ||
    (ext === "pptx" && startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]));
  if (!ok) throw bad("This file is not a real " + ext.toUpperCase() + " file. Renamed files are not accepted.");
  if (ext === "pptx") {
    let total = 0;
    try {
      const files = unzipSync(bytes, {
        filter: (f) => {
          total += f.originalSize;
          if (f.originalSize > 5 * 1024 * 1024 || total > 10 * 1024 * 1024) throw new Error("ZIP_LIMIT");
          // A real .pptx cannot carry macros; one that does was renamed from .pptm.
          if (/vbaProject\.bin$/i.test(f.name)) throw new Error("MACROS");
          return ["[Content_Types].xml", "ppt/presentation.xml"].includes(f.name);
        },
      });
      if (!files["ppt/presentation.xml"] || !files["[Content_Types].xml"]) throw new Error("NOT_PPTX");
    } catch {
      throw bad("This PowerPoint file is damaged or not a real PPTX. Please upload a PDF instead.");
    }
  }
  return { type: PORTFOLIO_MIME[ext], ext };
}

/** Country code like "+60" plus local number -> E.164 "+60123456789". */
export function normalizePhone(countryCode: string, local: string): string {
  const cc = countryCode.replace(/\D/g, "");
  let digits = local.replace(/\D/g, "");
  if (local.trim().startsWith("+")) return `+${digits}`;
  if (cc && digits.startsWith(cc) && digits.length > cc.length + 7) return `+${digits}`;
  digits = digits.replace(/^0+/, "");
  return `+${cc}${digits}`;
}

export const E164 = /^\+[1-9]\d{7,14}$/;

export function slugify(title: string) {
  const base = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || "job";
}

export function contentDispositionName(name: string) {
  const safe = name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "resume";
  return `filename="${safe}"; filename*=UTF-8''${encodeURIComponent(name.slice(0, 120))}`;
}

/**
 * Runs a SELECT in pages of `size` rows and returns them all, so big lists (Sheet sync, CSV export)
 * are never cut off at a fixed limit. `sql` must end with its ORDER BY and no LIMIT.
 */
export async function allPaged<T = Record<string, any>>(env: Env, sql: string, args: unknown[] = [], size = 1000): Promise<T[]> {
  const out: T[] = [];
  for (let offset = 0; ; offset += size) {
    const { results } = await env.DB.prepare(`${sql} LIMIT ? OFFSET ?`).bind(...args, size, offset).all<T>();
    out.push(...results);
    if (results.length < size) return out;
  }
}

/** One application with its job and candidate details. Throws 404 if it does not exist. */
export async function loadApplication(env: Env, id: string) {
  const app = await env.DB.prepare(
    `SELECT a.*, j.title AS job_title, j.title_en AS job_title_en, j.kind AS job_kind, j.slug AS job_slug, c.id AS candidate_id, COALESCE(a.applicant_name, c.name) AS name, c.email,
            COALESCE(a.applicant_phone, c.phone) AS phone, COALESCE(a.applicant_portfolio, c.portfolio_url) AS portfolio_url,
            c.whatsapp_consent, c.whatsapp_opt_out, c.email_opt_out, c.privacy_consent_at, mj.title AS moved_from_title
     FROM applications a JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id
     LEFT JOIN jobs mj ON mj.id=a.moved_from_job_id WHERE a.id=?`,
  )
    .bind(id)
    .first<Record<string, any>>();
  if (!app) throw new Problem(404, "NOT_FOUND", "Application not found.");
  return app;
}
