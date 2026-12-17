import { getSetting, now, putSetting } from "./lib";
import type { Env } from "./types";
import { TZ_OFFSET_MS } from "../shared/brand";

// Tables copied into the daily database backup. OAuth tokens, OAuth states and
// rate limits are deliberately excluded.
export const BACKUP_TABLES = [
  "staff",
  "jobs",
  "candidates",
  "applications",
  "notes",
  "interviews",
  "interview_interviewers",
  "interview_feedback",
  "whatsapp_log",
  "activity_log",
  "settings",
  "access_requests",
  "messages",
  "booking_links",
  "interview_recordings",
  "whatsapp_inbox",
] as const;

export const DB_BACKUP_DAYS = 30;

function malaysiaDate(ms: number) {
  return new Date(ms + TZ_OFFSET_MS).toISOString().slice(0, 10);
}

export interface BackupResult {
  date: string;
  dbKey: string;
  rows: number;
  resumesCopied: number;
  resumesTotal: number;
  recordingsCopied: number;
  recordingsTotal: number;
  /** Files the database points to but storage no longer has: the backup is incomplete for these. */
  missingFiles: number;
  prunedDbBackups: number;
}

export async function runBackup(env: Env, at = now()): Promise<BackupResult> {
  const date = malaysiaDate(at);
  const dump: Record<string, unknown[]> = {};
  let rows = 0;
  for (const table of BACKUP_TABLES) {
    const { results } = await env.DB.prepare(`SELECT * FROM ${table}`).all();
    dump[table] = results;
    rows += results.length;
  }
  const dbKey = `db/${date}.json`;
  await env.BACKUPS.put(
    dbKey,
    JSON.stringify({ created_at: at, schema: 1, tables: dump }),
    { httpMetadata: { contentType: "application/json" } },
  );

  // Copy resumes and uploaded Interview recordings that are not in the backup bucket yet
  // (these files never change once uploaded).
  const { results: apps } = await env.DB.prepare("SELECT resume_key, resume_type FROM applications WHERE resume_key!=''").all<{
    resume_key: string;
    resume_type: string;
  }>();
  const { results: recs } = await env.DB.prepare("SELECT upload_key FROM interview_recordings WHERE upload_key!=''").all<{ upload_key: string }>();
  const { results: pfs } = await env.DB.prepare("SELECT portfolio_key, portfolio_type FROM applications WHERE portfolio_key!=''").all<{
    portfolio_key: string;
    portfolio_type: string;
  }>();
  let missing = 0;
  const copy = async (key: string, contentType?: string) => {
    if (await env.BACKUPS.head(key)) return false;
    const obj = await env.RESUMES.get(key);
    if (!obj) {
      missing++;
      return false;
    }
    await env.BACKUPS.put(key, obj.body, { httpMetadata: { contentType: contentType || obj.httpMetadata?.contentType } });
    return true;
  };
  let copied = 0;
  for (const a of apps) if (await copy(a.resume_key, a.resume_type)) copied++;
  for (const p of pfs) if (await copy(p.portfolio_key, p.portfolio_type)) copied++;
  let recCopied = 0;
  for (const r of recs) if (await copy(r.upload_key)) recCopied++;

  // Keep the last N daily database dumps.
  const cutoff = malaysiaDate(at - DB_BACKUP_DAYS * 86400000);
  let pruned = 0;
  let cursor: string | undefined;
  do {
    const list = await env.BACKUPS.list({ prefix: "db/", cursor });
    for (const o of list.objects) {
      const d = o.key.slice(3, 13);
      if (d < cutoff) {
        await env.BACKUPS.delete(o.key);
        pruned++;
      }
    }
    cursor = list.truncated ? list.cursor : undefined;
  } while (cursor);

  const result = {
    date,
    dbKey,
    rows,
    resumesCopied: copied,
    resumesTotal: apps.length + pfs.length,
    recordingsCopied: recCopied,
    recordingsTotal: recs.length,
    missingFiles: missing,
    prunedDbBackups: pruned,
  };
  await putSetting(env, "last_backup", JSON.stringify({ ...result, finished_at: now(), ok: true }));
  return result;
}

const PENDING_DELETES = "pending_file_deletes";

/**
 * Removes resume / recording files (and their backup copies) after their database rows are gone.
 * A file that cannot be removed now is remembered and retried by the daily job, so a storage hiccup
 * never leaves a deleted candidate's files behind for good.
 */
export async function deleteFiles(env: Env, keys: string[]) {
  const failed: string[] = [];
  for (const k of keys) {
    try {
      await env.RESUMES.delete(k);
      await env.BACKUPS.delete(k);
    } catch (e) {
      console.error("File delete failed", String(e));
      failed.push(k);
    }
  }
  if (failed.length) {
    const pending = new Set<string>(JSON.parse((await getSetting(env, PENDING_DELETES)) || "[]"));
    for (const k of failed) pending.add(k);
    await putSetting(env, PENDING_DELETES, JSON.stringify([...pending]));
  }
  return failed.length;
}

export async function retryPendingDeletes(env: Env) {
  const pending: string[] = JSON.parse((await getSetting(env, PENDING_DELETES)) || "[]");
  if (!pending.length) return 0;
  await putSetting(env, PENDING_DELETES, "[]");
  return deleteFiles(env, pending);
}
