import type { Role } from "../shared/labels";

export interface Env {
  DB: D1Database;
  RESUMES: R2Bucket;
  BACKUPS: R2Bucket;
  ASSETS: Fetcher;
  APP_ENV: string;
  PUBLIC_ORIGIN: string;
  ADMIN_ORIGIN: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_CALENDAR_ID?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  TOKEN_ENCRYPTION_KEY?: string;
  BOOTSTRAP_ADMIN_EMAIL?: string;
  LOCAL_DEV_KEY?: string;
  HIRING_DISCORD_WEBHOOK?: string;
  /** Google service account JSON key for the Sheet sync (secret). */
  GOOGLE_SHEETS_SA_KEY?: string;
  SHEET_SYNC_SPREADSHEET_ID?: string;
  /** OpenAI key for the AI helpers (secret). */
  OPENAI_API_KEY?: string;
  OPENAI_MODEL?: string;
  OPENAI_REASONING_EFFORT?: string;
  /** "openai" (default) or "openrouter" (testing). */
  AI_PROVIDER?: string;
  /** Candidate emails: the HR mailbox they come from, its display name, and hidden copies (comma-separated). */
  EMAIL_FROM?: string;
  EMAIL_FROM_NAME?: string;
  EMAIL_BCC?: string;
  OPENROUTER_API_KEY?: string;
  OPENROUTER_MODEL?: string;
  /** Interview recording summaries (F1): Gemini key (secret), model, and how the Meet MP4 is sent. */
  GEMINI_API_KEY?: string;
  /** YCloud (WhatsApp Cloud API) key for candidate WhatsApp notifications. */
  YCLOUD_API_KEY?: string;
  GEMINI_MODEL?: string;
  GEMINI_RECORDING_MIME?: string;
  /** Meta pixel (dataset) for the public careers pages, and its Conversions API token (secret). */
  META_PIXEL_ID?: string;
  META_CAPI_TOKEN?: string;
  /** Optional: Events Manager "Test events" code, only while checking the setup. */
  META_TEST_EVENT_CODE?: string;
}

export interface Staff {
  id: string;
  email: string;
  name: string;
  role: Role;
  active: number;
  created_at: number;
}

export interface Job {
  id: string;
  slug: string;
  title: string;
  department: string;
  location: string;
  employment_type: string;
  description: string;
  requirements: string;
  status: "draft" | "open" | "closed";
  created_at: number;
  updated_at: number;
  title_en: string;
  work_arrangement: string;
  salary_min: number | null;
  salary_max: number | null;
  show_salary: number;
  closing_date: string;
  pinned: number;
  kind: "job" | "talent_pool";
  content_json: string | null;
  use_default_benefits: number;
  opened_at: number | null;
  employment_types: string;
  questions_json: string;
  hod_staff_id?: string | null;
}

export interface Interview {
  id: string;
  application_id: string;
  start_at: number;
  duration_min: number;
  mode: "online" | "onsite";
  location: string;
  meet_link: string;
  notes_for_interviewers: string;
  status: string;
  owner_staff_id: string;
  calendar_event_id: string;
  sync_status: "pending" | "synced" | "failed";
  sync_error: string;
  whatsapp_sent_at: number | null;
  created_by: string;
  created_at: number;
  updated_at: number;
}

export type Vars = { user: Staff };
