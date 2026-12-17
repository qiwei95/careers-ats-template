import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, api } from "../api";
import { cn } from "@/lib/utils";
import { APPLICATION_STATUS_LABELS, INTERVIEW_STATUS_LABELS, type ApplicationStatus, type InterviewStatus } from "../../shared/labels";

export function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const latest = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    // Ignore responses that arrive after a newer request started (e.g. fast typing in search).
    const ticket = ++latest.current;
    setLoading(true);
    try {
      const result = await api<T>(path);
      if (ticket !== latest.current) return;
      setData(result);
      setError(null);
    } catch (e) {
      if (ticket === latest.current) setError(e as ApiError);
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, error, loading, reload, setData };
}

export const selectClass =
  "h-8 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

export function ErrorText({ error }: { error: ApiError | Error | string | null | undefined }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm font-medium text-danger">
      {typeof error === "string" ? error : error.message}
    </p>
  );
}

const TONES = {
  blue: "bg-brand-soft text-careers-blue",
  green: "bg-success-soft text-success",
  amber: "bg-warning-soft text-warning",
  violet: "bg-stage-soft text-stage",
  grey: "bg-muted text-foreground/70",
  red: "bg-danger-soft text-danger",
} as const;
export type Tone = keyof typeof TONES;

export function Pill({ tone = "grey", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex h-5 shrink-0 items-center rounded-full px-2 text-xs font-medium whitespace-nowrap", TONES[tone], className)}>{children}</span>;
}

const APP_TONE: Record<ApplicationStatus, Tone> = {
  new: "blue",
  reviewing: "grey",
  shortlisted: "amber",
  interview_scheduled: "violet",
  interviewed: "violet",
  hired: "green",
  rejected: "grey",
  withdrawn: "grey",
};
export function AppStatus({ status }: { status: ApplicationStatus }) {
  return <Pill tone={APP_TONE[status]}>{APPLICATION_STATUS_LABELS[status]}</Pill>;
}

const IV_TONE: Record<InterviewStatus, Tone> = {
  scheduled: "blue",
  confirmed: "green",
  reschedule_requested: "amber",
  cancelled: "grey",
  completed: "grey",
  no_show: "red",
};
export function InterviewStatusPill({ status }: { status: InterviewStatus }) {
  return <Pill tone={IV_TONE[status]}>{INTERVIEW_STATUS_LABELS[status]}</Pill>;
}

const NOTICE = {
  warning: "bg-warning-soft text-warning-ink",
  success: "bg-success-soft text-success-ink",
  danger: "bg-danger-soft text-danger",
  info: "bg-info-soft text-info",
} as const;

/** A short coloured message box. Use it instead of hand-mixing amber/emerald/red classes. */
export function Notice({ tone = "warning", size = "xs", className, children }: { tone?: keyof typeof NOTICE; size?: "xs" | "sm"; className?: string; children: ReactNode }) {
  return (
    <p role={tone === "danger" ? "alert" : undefined} className={cn("rounded-lg px-3 py-2", size === "xs" ? "text-xs" : "text-sm", NOTICE[tone], className)}>
      {children}
    </p>
  );
}

/** Setup detail only a developer needs (secret names, model names). Folded so HR reads the plain sentence first. */
export function DevNote({ children }: { children: ReactNode }) {
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="inline-flex min-h-6 cursor-pointer items-center select-none hover:text-foreground">For your developer</summary>
      <div className="mt-1 rounded-md bg-muted px-2 py-1.5 font-mono break-words text-foreground/80">{children}</div>
    </details>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed px-6 py-10 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 text-sm text-muted-foreground">{children}</div>}
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** Use `group` when the field contains several controls (buttons, checkbox lists): a <label> must not wrap them. */
export function Field({ label, hint, children, className, group }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string; group?: boolean }) {
  const Tag = group ? "div" : "label";
  return (
    <Tag className={cn("flex flex-col gap-1.5 text-sm font-medium", className)} {...(group ? { role: "group" } : {})}>
      <span>{label}</span>
      {children}
      {hint && <span className="text-xs font-normal text-muted-foreground">{hint}</span>}
    </Tag>
  );
}

/**
 * J = next candidate, K = previous (as in Gmail). Renders nothing. Ignored while typing in a field,
 * with Ctrl/Cmd/Alt held, or when there is nowhere to go.
 */
export function StepKeys({ prev, next, go }: { prev: string | null; next: string | null; go: (id: string) => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const key = e.key.toLowerCase();
      const to = key === "j" ? next : key === "k" ? prev : null;
      if (!to) return;
      e.preventDefault();
      go(to);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prev, next, go]);
  return null;
}

/** Updates ?c=<id> so the candidate panel survives refresh and the back button closes it. */
export function setPanelParam(id: string | null) {
  const url = new URL(location.href);
  const wasOpen = url.searchParams.has("c");
  if (id) url.searchParams.set("c", id);
  else url.searchParams.delete("c");
  // Stepping between candidates replaces the entry, so Back closes the panel instead of walking through each one.
  if (wasOpen && id) history.replaceState(null, "", url.pathname + url.search);
  else history.pushState(null, "", url.pathname + url.search);
  window.dispatchEvent(new Event("app:navigate"));
}

const ORDER_KEY = "ats-order";

/** Remembers the list HR came from, so the full page can step to the previous / next candidate. */
export function rememberOrder(ids: string[], listUrl: string) {
  try {
    sessionStorage.setItem(ORDER_KEY, JSON.stringify({ ids, listUrl }));
  } catch {
    /* private mode: prev/next just won't show */
  }
}

export function readOrder(): { ids: string[]; listUrl: string } {
  try {
    const v = JSON.parse(sessionStorage.getItem(ORDER_KEY) || "null");
    if (v && Array.isArray(v.ids)) return { ids: v.ids.filter((x: unknown) => typeof x === "string"), listUrl: typeof v.listUrl === "string" ? v.listUrl : "/admin/applications" };
  } catch {
    /* ignore */
  }
  return { ids: [], listUrl: "/admin/applications" };
}
