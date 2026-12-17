import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import type { Lang } from "../../shared/jobs";
import { href } from "../../shared/routes";
import { cn } from "@/lib/utils";
import {
  careersFocus, careersMasthead, careersPanel, careersPrimary,
  Container, JobCard, JobView, Layout, Link, Notice, NotFound, setTitle, useData, type JobsResponse, type PublicJob,
} from "./common";
import { t } from "./i18n";

function Chips({ label, value, options, onChange, all }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void; all: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
      <span className="mr-1 text-xs font-semibold text-muted-foreground">{label}</span>
      {[["", all] as [string, string], ...options].map(([v, l]) => (
        <button
          key={v || "all"}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={cn(
            "min-h-11 rounded-full border border-careers-line px-4 py-2 text-sm font-semibold transition-colors",
            careersFocus,
            value === v ? "border-careers-navy bg-careers-navy text-white focus-visible:outline-brand" : "bg-white text-careers-blue hover:bg-careers-ice",
          )}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

function PoolCard({ lang }: { lang: Lang }) {
  const s = t(lang);
  return (
    <Link
      to={href(lang, "/talent-pool/apply")}
      className={cn("flex h-full flex-col justify-between rounded-2xl border border-careers-line bg-careers-ice p-6 transition-colors hover:border-brand/60", careersFocus)}
    >
      <div>
        <h3 className="text-xl leading-snug font-bold">{s.jobs.poolTitle}</h3>
        <p className="mt-2 text-sm leading-relaxed text-careers-muted">{s.jobs.poolText}</p>
      </div>
      <span className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-careers-blue">
        {s.jobs.poolCta}
        <ArrowRight className="size-4" aria-hidden />
      </span>
    </Link>
  );
}

export function JobsPage({ lang, rest }: { lang: Lang; rest: string }) {
  const s = t(lang);
  const data = useData<JobsResponse>(`/api/public/jobs?lang=${lang}`);
  const [dep, setDep] = useState("");
  const [type, setType] = useState("");
  useEffect(() => setTitle(s.jobs.title, lang), [lang, s.jobs.title]);
  const jobs = data.data?.jobs || [];
  const showFilters = jobs.length >= 6;
  const deps = useMemo(() => [...new Set(jobs.map((j) => j.department).filter(Boolean))].map((d) => [d, d] as [string, string]), [jobs]);
  const types = useMemo(
    () => [...new Set(jobs.flatMap((j) => j.employment_types || [j.employment_type]))].map((v) => [v, s.labels.employment[v] || v] as [string, string]),
    [jobs, s.labels.employment],
  );
  const activeDep = deps.some(([value]) => value === dep) ? dep : "";
  const activeType = types.some(([value]) => value === type) ? type : "";
  const shown = jobs.filter((j) => (!activeDep || j.department === activeDep) && (!activeType || (j.employment_types || [j.employment_type]).includes(activeType)));

  return (
    <Layout lang={lang} rest={rest}>
      <section className={cn("border-b-4 border-gold", careersMasthead)}>
        <Container className="max-w-6xl px-5 py-12 sm:px-6 sm:py-16">
          <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">{s.jobs.title}</h1>
          {data.data && <p className="mt-3 text-sm text-careers-ice sm:text-base">{jobs.length ? s.jobs.count(jobs.length) : s.jobs.none}</p>}
        </Container>
      </section>
      <Container className="max-w-6xl px-5 py-8 sm:px-6 sm:py-12">
        {!data.data && !data.error && <p className="mt-4 text-sm text-muted-foreground">{s.loading}</p>}
        {data.error && <p className="mt-4 text-sm text-destructive">{data.error.message}</p>}

        {showFilters && (
          <div className={cn(careersPanel, "mb-6 space-y-3 p-4 sm:p-5")}>
            {deps.length > 1 && <Chips label={s.jobs.department} value={activeDep} options={deps} onChange={setDep} all={s.jobs.all} />}
            {types.length > 1 && <Chips label={s.jobs.type} value={activeType} options={types} onChange={setType} all={s.jobs.all} />}
          </div>
        )}

        {data.data && (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {shown.map((j) => (
              <JobCard key={j.slug} job={j} lang={lang} />
            ))}
            {data.data.talent_pool && <PoolCard lang={lang} />}
          </div>
        )}
        {data.data && !jobs.length && <p className="mt-4 text-sm text-muted-foreground">{s.jobs.noneText}</p>}
      </Container>
    </Layout>
  );
}

export function JobPage({ lang, rest, slug }: { lang: Lang; rest: string; slug: string }) {
  const s = t(lang);
  const data = useData<{ job: PublicJob }>(`/api/public/jobs/${slug}?lang=${lang}`);
  const job = data.data?.job;
  useEffect(() => {
    if (job) setTitle(job.title, lang);
  }, [job, lang]);

  if (data.error?.status === 404 || job?.kind === "talent_pool") return <NotFound lang={lang} rest={rest} />;
  const applyLink = href(lang, `/${slug}/apply`);

  return (
    <Layout lang={lang} rest={rest}>
      <Container className="max-w-6xl px-4 pt-5 pb-14 sm:px-6 sm:pt-8">
        <Link to={href(lang, "/jobs")} className={cn("inline-flex min-h-11 items-center gap-2 rounded-sm text-sm font-bold text-careers-blue hover:underline", careersFocus)}>
          <ArrowLeft className="size-4" aria-hidden />
          {s.job.back}
        </Link>
        {!job && !data.error && <p className="mt-6 text-sm text-muted-foreground">{s.loading}</p>}
        {data.error && data.error.status !== 404 && <p className="mt-6 text-sm text-destructive">{data.error.message}</p>}
        {job && (
          <div className="mt-4 grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_240px] lg:grid-cols-[minmax(0,1fr)_280px] lg:gap-7">
            <div className="min-w-0 space-y-6">
              {!job.accepting && (
                <Notice tone="warn">
                  <span className="font-semibold">{s.job.closed}</span>
                  <br />
                  {s.job.closedText}
                </Notice>
              )}
              {lang === "en" && (job.no_english || job.fell_back) && <Notice>{s.job.chineseOnly}</Notice>}
              <div lang={lang === "en" && job.no_english ? "zh-Hans" : undefined} className={cn(careersPanel, "border-t-4 border-t-gold p-5 sm:p-8")}>
                <JobView job={job} lang={lang} />
              </div>
            </div>
            <aside className="hidden md:sticky md:top-24 md:block">
              <div className={cn(careersPanel, "p-5")}>
                {job.accepting ? (
                  <>
                    <p className="font-semibold break-words">{job.title}</p>
                    <Link
                      to={applyLink}
                      className={cn(careersPrimary, "mt-4 w-full")}
                    >
                      {s.job.apply}
                      <ArrowRight className="size-4 shrink-0" aria-hidden />
                    </Link>
                  </>
                ) : (
                  <Link to={href(lang, "/jobs")} className={cn("flex min-h-11 items-center justify-center rounded-full border border-careers-line px-3 py-2 text-center text-sm font-bold text-careers-blue hover:bg-careers-ice", careersFocus)}>
                    {s.job.otherJobs}
                  </Link>
                )}
              </div>
            </aside>
          </div>
        )}
      </Container>
      {job && (
        <div className="sticky bottom-0 z-20 border-t border-careers-line bg-white px-4 pt-3 pb-[max(.75rem,env(safe-area-inset-bottom))] md:hidden">
          <Link to={job.accepting ? applyLink : href(lang, "/jobs")} className={cn(careersPrimary, "w-full")}>
            {job.accepting ? s.job.apply : s.job.otherJobs}
            <ArrowRight className="size-4 shrink-0" aria-hidden />
          </Link>
        </div>
      )}
    </Layout>
  );
}
