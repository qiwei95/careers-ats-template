import { useEffect, useState, type AnchorHTMLAttributes, type ReactNode } from "react";
import { ArrowUpRight, CalendarClock, MapPin } from "lucide-react";
import { api } from "../api";
import { navigate } from "../router";
import { cn } from "@/lib/utils";
import { href } from "../../shared/routes";
import type { Lang } from "../../shared/jobs";
import type { Question } from "../../shared/form";
import { t } from "./i18n";
import { BRAND, TZ_ISO } from "../../shared/brand";

export interface PublicJob {
  slug: string;
  kind: "job" | "talent_pool";
  title: string;
  department: string;
  location: string;
  employment_type: string;
  employment_types: string[];
  work_arrangement: string;
  salary: { min: number | null; max: number | null } | null;
  closing_date: string | null;
  pinned: boolean;
  opened_at: number | null;
  summary: string;
  accepting: boolean;
  responsibilities?: string[];
  requirements?: string[];
  nice_to_have?: string[];
  benefits?: string[];
  fell_back?: boolean;
  no_english?: boolean;
  questions?: Question[];
}

export interface JobsResponse {
  jobs: PublicJob[];
  talent_pool: PublicJob | null;
  departments: string[];
}

/** In-app link: same-tab clicks change the page without a reload. */
export function Link({ to, className, children, onClick, ...rest }: { to: string; children: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a
      {...rest}
      href={to}
      className={className}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || rest.target) return;
        e.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}

export function useData<T>(url: string) {
  const [state, setState] = useState<{ url: string; data?: T; error?: { status: number; message: string } }>({ url });
  useEffect(() => {
    let live = true;
    api<T>(url)
      .then((data) => live && setState({ url, data }))
      .catch((e) => live && setState({ url, error: { status: e.status, message: e.message } }));
    return () => {
      live = false;
    };
  }, [url]);
  return state.url === url ? state : { url };
}

export function setTitle(title: string, lang: Lang) {
  document.title = title ? `${title} · ${t(lang).site}` : t(lang).site;
}

export const careersFocus = "focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-current";
export const careersPrimary = "inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-gold px-6 py-3 text-center text-sm font-bold text-careers-navy transition-colors hover:bg-[#ffc66c] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
export const careersMasthead = "bg-careers-navy bg-[radial-gradient(ellipse_at_95%_0%,#145983_0%,transparent_65%)] text-white";
export const careersPanel = "rounded-2xl border border-careers-line bg-white";
export const careersEyebrow = "text-xs font-bold tracking-[.14em] uppercase";

export function Layout({ lang, rest, children, wide }: { lang: Lang; rest: string; children: ReactNode; wide?: boolean }) {
  const s = t(lang);
  const other: Lang = lang === "zh" ? "en" : "zh";
  return (
    <div className="flex min-h-screen flex-col bg-careers-paper text-careers-ink selection:bg-gold selection:text-careers-navy">
      <a href="#careers-main" className={cn("sr-only z-40 rounded-full bg-white px-4 py-3 text-sm font-bold text-careers-blue focus:not-sr-only focus:fixed focus:top-2 focus:left-4", careersFocus)}>
        {lang === "en" ? "Skip to content" : "跳到主要内容"}
      </a>
      <header className="sticky top-0 z-30 border-b border-careers-line bg-white">
        <div className={cn("mx-auto flex h-16 w-full items-center gap-2 px-4 sm:h-18 sm:gap-5 sm:px-6", wide ? "max-w-7xl" : "max-w-6xl")}>
          <Link to={href(lang, "/")} aria-label={s.site} className={cn("inline-flex min-h-11 shrink-0 items-center rounded-sm", careersFocus)}>
            <img src={`${BRAND.logo}`} alt={`${BRAND.name}`} className="h-8 w-auto sm:h-9" />
          </Link>
          <nav className="ml-auto flex items-center gap-1.5 text-sm font-semibold sm:gap-3">
            <Link to={href(lang, "/jobs")} aria-current={rest === "/jobs" ? "page" : undefined} className={cn("inline-flex min-h-11 items-center rounded-full px-2.5 text-careers-blue hover:bg-careers-ice aria-[current=page]:bg-careers-ice sm:px-4", careersFocus)}>
              {s.nav.jobs}
            </Link>
            <Link
              to={href(other, rest)}
              lang={other === "en" ? "en" : "zh-Hans"}
              aria-label={other === "en" ? "English" : "中文"}
              className={cn("inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-careers-line px-2.5 text-xs font-bold hover:bg-careers-ice", careersFocus)}
            >
              {s.switchTo}
            </Link>
          </nav>
        </div>
      </header>
      <main id="careers-main" tabIndex={-1} className="flex-1 scroll-mt-18">{children}</main>
      <footer className="border-t border-white/15 bg-careers-navy text-careers-ice">
        <div className={cn("mx-auto flex w-full flex-col items-start gap-3 px-4 py-7 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-6", wide ? "max-w-7xl" : "max-w-6xl")}>
          <span>
            © {new Date().getFullYear()} {s.footer.rights}
          </span>
          <Link to={href(lang, "/privacy")} className={cn("inline-flex min-h-11 items-center underline decoration-white/45 underline-offset-4 hover:text-gold", careersFocus)}>
            {s.footer.privacy}
          </Link>
        </div>
      </footer>
    </div>
  );
}

export function Container({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mx-auto w-full max-w-5xl px-4", className)}>{children}</div>;
}

export function jobMeta(job: Pick<PublicJob, "department" | "employment_type" | "employment_types" | "work_arrangement" | "location">, lang: Lang) {
  const s = t(lang);
  const types = (job.employment_types?.length ? job.employment_types : [job.employment_type]).map((x) => s.labels.employment[x]).filter(Boolean).join(" / ");
  return [job.department, types, s.labels.arrangement[job.work_arrangement]].filter(Boolean) as string[];
}

export function formatDate(iso: string, lang: Lang) {
  const d = new Date(`${iso}T00:00:00${TZ_ISO}`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(lang === "en" ? BRAND.locale : "zh-CN", { year: "numeric", month: "long", day: "numeric", timeZone: BRAND.timeZone });
}

export function Notice({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warn" }) {
  return (
    <p
      role="note"
      className={cn(
        "rounded-xl px-4 py-3 text-sm",
        tone === "info" ? "bg-brand-soft text-brand" : "bg-amber-50 text-amber-900 ring-1 ring-amber-200",
      )}
    >
      {children}
    </p>
  );
}

function Section({ title, items }: { title: string; items?: string[] }) {
  if (!items?.length) return null;
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      <ul className="space-y-2.5">
        {items.map((x, i) => (
          <li key={i} className="flex gap-3 text-[15px] leading-relaxed text-foreground/85">
            <span className="mt-[9px] size-1.5 shrink-0 rounded-full bg-brand" aria-hidden />
            <span className="min-w-0 break-words">{x}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The job description as candidates see it. Also used for the admin live preview. */
export function JobView({ job, lang, headingLevel = 1 }: { job: PublicJob; lang: Lang; headingLevel?: 1 | 2 }) {
  const s = t(lang);
  const H = headingLevel === 1 ? "h1" : "h2";
  const candidateView = headingLevel === 1;
  const meta = jobMeta(job, lang);
  return (
    <article className="space-y-8">
      <header className={cn("space-y-3", candidateView && "border-b border-careers-line pb-6 sm:pb-8")}>
        {meta.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {meta.map((m) => (
              <span key={m} className={cn("rounded-full px-3 py-1 text-xs font-semibold", candidateView ? "bg-careers-ice text-careers-blue" : "bg-brand-soft text-brand")}>
                {m}
              </span>
            ))}
          </div>
        )}
        <H className={cn("text-3xl font-bold tracking-tight break-words sm:text-4xl", candidateView && "text-careers-navy sm:text-5xl")}>{job.title || "—"}</H>
        <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-muted-foreground">
          {job.location && (
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="size-4" aria-hidden />
              {job.location}
            </span>
          )}
          {job.closing_date && (
            <span className="inline-flex items-center gap-1.5">
              <CalendarClock className="size-4" aria-hidden />
              {s.job.closing(formatDate(job.closing_date, lang))}
            </span>
          )}
          {job.salary && <span className="font-medium text-foreground">{s.job.salary(job.salary.min, job.salary.max)}</span>}
        </div>
      </header>
      {job.summary && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{s.job.summary}</h2>
          <p className="text-[15px] leading-relaxed whitespace-pre-line text-foreground/85">{job.summary}</p>
        </section>
      )}
      <Section title={s.job.responsibilities} items={job.responsibilities} />
      <Section title={s.job.requirements} items={job.requirements} />
      <Section title={s.job.nice_to_have} items={job.nice_to_have} />
      <Section title={s.job.benefits} items={job.benefits} />
    </article>
  );
}

export function JobCard({ job, lang }: { job: PublicJob; lang: Lang }) {
  const s = t(lang);
  return (
    <Link
      to={href(lang, `/${job.slug}`)}
      className={cn("group flex h-full min-w-0 flex-col p-6 transition-colors hover:border-brand/60 hover:bg-[#fbfdff]", careersPanel, careersFocus)}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs leading-relaxed font-semibold text-careers-blue">
        {job.pinned && <span className="rounded-full bg-gold/45 px-2.5 py-0.5 text-careers-navy">{s.jobs.pinned}</span>}
        <span className="min-w-0 break-words">{jobMeta(job, lang).join(" · ")}</span>
      </div>
      <h3 className="mt-2 text-xl leading-snug font-bold break-words group-hover:text-careers-blue">{job.title}</h3>
      {job.summary && <p className="mt-2 line-clamp-2 text-sm leading-relaxed break-words text-careers-muted">{job.summary}</p>}
      <div className="mt-auto pt-5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-careers-line pt-4 text-xs text-careers-muted">
          {job.location && (
            <span className="inline-flex min-w-0 items-center gap-1">
              <MapPin className="size-3.5 shrink-0" aria-hidden />
              <span className="break-words">{job.location}</span>
            </span>
          )}
          {job.salary && <span className="font-medium text-careers-ink">{s.job.salary(job.salary.min, job.salary.max)}</span>}
          <span className="ml-auto inline-flex items-center gap-1.5 font-bold text-careers-blue">{s.jobs.view}<ArrowUpRight className="size-4" aria-hidden /></span>
        </div>
      </div>
    </Link>
  );
}

export function NotFound({ lang, rest }: { lang: Lang; rest: string }) {
  const s = t(lang);
  useEffect(() => setTitle(s.notFound.title, lang), [lang, s.notFound.title]);
  return (
    <Layout lang={lang} rest={rest}>
      <Container className="py-20">
        <h1 className="text-2xl font-semibold">{s.notFound.title}</h1>
        <p className="mt-2 text-muted-foreground">{s.notFound.text}</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link to={href(lang, "/")} className="rounded-lg border px-4 py-2 text-sm font-medium hover:bg-muted">
            {s.notFound.home}
          </Link>
          <Link to={href(lang, "/jobs")} className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand/90">
            {s.nav.jobs}
          </Link>
        </div>
      </Container>
    </Layout>
  );
}
