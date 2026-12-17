import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import { ApiError, api } from "../api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { DRIVE_LINK, MAX_PORTFOLIO_BYTES, PORTFOLIO_EXTS, type Lang } from "../../shared/jobs";
import { href } from "../../shared/routes";
import {
  careersEyebrow, careersFocus, careersMasthead, careersPanel, careersPrimary,
  Container, Layout, Link, NotFound, setTitle, useData, type PublicJob,
} from "./common";
import { t } from "./i18n";
import { jobTypes } from "../../shared/form";
import {
  AboutFields, HeardFields, QuestionFields, Section, SituationFields, TrackChoice, WhyField,
  collectExtras, formCopy, missingChoices,
} from "./ApplyDetails";
import { readSource } from "./source";
import { metaContext, trackLead } from "./meta";
import { AttachmentField, emptyAttachment, type Attachment } from "./AttachmentField";
import { BRAND } from "../../shared/brand";

const DEFAULT_CC = `+${BRAND.phoneCountryCode}`;
const BASE_CODES: string[][] = [
  ["+60", "MY +60"],
  ["+65", "SG +65"],
  ["+62", "ID +62"],
  ["+66", "TH +66"],
  ["+63", "PH +63"],
  ["+84", "VN +84"],
  ["+673", "BN +673"],
  ["+86", "CN +86"],
  ["+852", "HK +852"],
  ["+886", "TW +886"],
  ["+91", "IN +91"],
  ["+61", "AU +61"],
  ["+44", "UK +44"],
  ["+1", "US/CA +1"],
];
const COUNTRY_CODES = BASE_CODES.some(([c]) => c === DEFAULT_CC) ? BASE_CODES : [[DEFAULT_CC, DEFAULT_CC], ...BASE_CODES];

const MAX = 10 * 1024 * 1024;

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string;
      reset: (id?: string) => void;
    };
  }
}

function useTurnstile(siteKey: string, lang: Lang) {
  const ref = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const [token, setToken] = useState("");
  useEffect(() => {
    if (!siteKey || !ref.current) return;
    const render = () => {
      if (!window.turnstile || !ref.current || widget.current) return;
      widget.current = window.turnstile.render(ref.current, {
        sitekey: siteKey,
        language: lang === "en" ? "en" : "zh-cn",
        callback: (x: string) => setToken(x),
        "expired-callback": () => setToken(""),
        "error-callback": () => setToken(""),
      });
    };
    if (window.turnstile) render();
    else {
      const el = document.createElement("script");
      el.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      el.async = true;
      el.onload = render;
      document.head.appendChild(el);
    }
  }, [siteKey, lang]);
  const reset = () => {
    setToken("");
    if (widget.current) window.turnstile?.reset(widget.current);
  };
  return { ref, token, reset };
}

export function ApplyPage({ lang, rest, slug }: { lang: Lang; rest: string; slug: string }) {
  const s = t(lang);
  const data = useData<{ job: PublicJob; departments: string[] }>(`/api/public/jobs/${slug}?lang=${lang}`);
  const config = useData<{ turnstile_site_key: string }>("/api/public/config");
  const job = data.data?.job;
  const pool = job?.kind === "talent_pool";
  useEffect(() => {
    if (job) setTitle(pool ? s.apply.poolTitle : lang === "en" ? `Apply: ${job.title}` : `申请：${job.title}`, lang);
  }, [job, pool, lang, s.apply.poolTitle]);

  if (data.error?.status === 404) return <NotFound lang={lang} rest={rest} />;
  const siteKey = config.data ? config.data.turnstile_site_key : config.error ? "" : null;

  return (
    <Layout lang={lang} rest={rest}>
      <section className={cn("border-b-4 border-gold", careersMasthead)}>
        <Container className="max-w-2xl px-5 py-8 sm:px-6 sm:py-12">
          {!pool && (
            <Link to={href(lang, `/${slug}`)} className={cn("mb-4 inline-flex min-h-11 items-center gap-2 rounded-sm text-sm font-semibold text-careers-ice hover:text-gold", careersFocus)}>
              <ArrowLeft className="size-4 shrink-0" aria-hidden />
              {s.apply.backToJob}
            </Link>
          )}
          {job && (
            <>
              <p className={cn(careersEyebrow, "text-careers-ice")}>{pool ? s.jobs.poolTitle : s.apply.title}</p>
              <h1 className="mt-2 text-3xl leading-tight font-bold tracking-tight break-words sm:text-4xl">{pool ? s.apply.poolTitle : job.title}</h1>
              {pool && <p className="mt-3 text-sm leading-relaxed break-words text-careers-ice">{job.summary || s.jobs.poolText}</p>}
            </>
          )}
        </Container>
      </section>
      <Container className="max-w-2xl px-3.5 py-6 sm:px-6 sm:py-10">
        {!job && !data.error && <p className="text-sm text-muted-foreground">{s.loading}</p>}
        {data.error && <p className="text-sm text-destructive">{data.error.message}</p>}
        {job && (
          <div className={cn(careersPanel, "p-3.5 sm:p-8")}>
            {!job.accepting ? (
              <div>
                <p className="font-semibold">{s.apply.closed}</p>
                <Link to={href(lang, "/jobs")} className={cn("mt-3 inline-block rounded-sm text-sm font-bold text-careers-blue hover:underline", careersFocus)}>
                  {s.apply.backToJobs} →
                </Link>
              </div>
            ) : siteKey === null ? (
              <p className="text-sm text-muted-foreground">{s.loading}</p>
            ) : (
              <ApplicationForm key={`${slug}-${lang}`} job={job} lang={lang} siteKey={siteKey} departments={data.data?.departments || []} />
            )}
          </div>
        )}
      </Container>
    </Layout>
  );
}

const inputCls = "h-11 bg-white text-base md:text-sm";
const labelCls = "flex flex-col gap-1.5 text-sm font-medium";

function ApplicationForm({ job, lang, siteKey, departments }: { job: PublicJob; lang: Lang; siteKey: string; departments: string[] }) {
  const s = t(lang);
  const a = s.apply;
  const pool = job.kind === "talent_pool";
  const submissionKey = useMemo(() => crypto.randomUUID(), []);
  const [resume, setResume] = useState<Attachment>(emptyAttachment);
  const [portfolio, setPortfolio] = useState<Attachment>(emptyAttachment);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [badFields, setBadFields] = useState<string[]>([]);
  const [done, setDone] = useState(false);
  const [track, setTrack] = useState("");
  const turnstile = useTurnstile(siteKey, lang);
  const formRef = useRef<HTMLFormElement>(null);
  const types = jobTypes(job);
  const questions = job.questions || [];
  const c = formCopy[lang];

  // Bring the first problem into view after the server or the browser-side check flags fields.
  useEffect(() => {
    if (!badFields.length) return;
    const el = formRef.current?.querySelector<HTMLElement>(badFields.map((f) => `[data-field="${f}"]`).join(","));
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [badFields]);

  const chooseFile = (f?: File | null) => {
    setError("");
    if (!f) return;
    const ext = f.name.toLowerCase().split(".").pop();
    if (ext !== "pdf" && ext !== "docx") {
      setError(a.badType);
      return;
    }
    if (f.size > MAX) {
      setError(a.tooBig);
      return;
    }
    setResume((r) => ({ ...r, file: f }));
    setBadFields((b) => b.filter((x) => x !== "resume"));
  };

  const choosePortfolio = (f?: File | null) => {
    setError("");
    if (!f) return;
    const ext = f.name.toLowerCase().split(".").pop() || "";
    if (!PORTFOLIO_EXTS.includes(ext)) {
      setBadFields(["portfolio"]);
      setError(a.badPortfolioType);
      return;
    }
    if (f.size > MAX_PORTFOLIO_BYTES) {
      setBadFields(["portfolio"]);
      setError(a.portfolioTooBig);
      return;
    }
    setPortfolio((p) => ({ ...p, file: f }));
    setBadFields((b) => b.filter((x) => x !== "portfolio"));
  };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setError("");
    const { mode, file } = resume;
    const cleanLink = resume.link.trim();
    const cleanPortfolio = portfolio.link.trim();
    if (portfolio.mode === "link" && cleanPortfolio && !/^https?:\/\/\S+$/i.test(cleanPortfolio)) {
      setBadFields(["portfolio"]);
      setError(a.badPortfolioLink);
      return;
    }
    if (mode === "file" && !file) {
      setBadFields(["resume"]);
      setError(a.needResume);
      return;
    }
    if (mode === "link" && !DRIVE_LINK.test(cleanLink)) {
      setBadFields(["resume_link"]);
      setError(cleanLink ? a.badLink : a.needResume);
      return;
    }
    const form = new FormData(e.currentTarget);
    const { details, answers } = collectExtras(form, questions);
    const missing = missingChoices(details, answers, questions, types);
    if (missing.length) {
      setBadFields(missing);
      setError(c.needPick);
      return;
    }
    if ([...String(details.why_join || "").trim()].length < 30) {
      setBadFields(["why_join"]);
      setError(c.whyShort);
      return;
    }
    if (siteKey && !turnstile.token) {
      setError(a.verify);
      return;
    }
    form.set("details", JSON.stringify(details));
    form.set("answers", JSON.stringify(answers));
    form.set("source", JSON.stringify(readSource()));
    const meta = metaContext();
    if (meta) form.set("meta", JSON.stringify(meta));
    form.set("job_slug", job.slug);
    form.set("submission_key", submissionKey);
    form.set("lang", lang);
    form.delete("resume");
    form.delete("resume_link");
    form.delete("portfolio");
    form.delete("portfolio_file");
    if (mode === "file" && file) form.set("resume", file);
    else form.set("resume_link", cleanLink);
    if (portfolio.mode === "file" && portfolio.file) form.set("portfolio_file", portfolio.file);
    else form.set("portfolio", portfolio.mode === "link" ? cleanPortfolio : "");
    if (turnstile.token) form.set("cf-turnstile-response", turnstile.token);
    setBusy(true);
    try {
      await api("/api/public/applications", { method: "POST", body: form });
      trackLead(`lead-${submissionKey}`, job.slug);
      setDone(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      const x = err as ApiError;
      const fields = (x.extra?.fields as string[]) || [];
      setBadFields(fields);
      // Server messages are mostly English; show the candidate's language where we know the case.
      const known = x.code === "VALIDATION" && fields.length === 1 && fields[0] === "phone" ? s.errors.phone : s.errors[x.code];
      setError(x.code === "JOB_CLOSED" ? x.message : known || x.message);
      turnstile.reset();
    } finally {
      setBusy(false);
    }
  }

  if (done)
    return (
      <div className="py-6 text-center" role="status">
        <CheckCircle2 className="mx-auto size-10 text-emerald-600" aria-hidden />
        <h2 className="mt-3 text-lg font-semibold">{a.doneTitle}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{pool ? a.donePool : a.done(job.title)}</p>
        <Link to={href(lang, "/jobs")} className="mt-5 inline-block text-sm font-semibold text-brand hover:underline">
          {a.backToJobs} →
        </Link>
      </div>
    );

  const bad = (k: string) => badFields.includes(k);
  const invalid = "border-destructive bg-destructive/5";
  const optional = <span className="font-normal text-muted-foreground">（{a.optional}）</span>;
  const optionalEn = <span className="font-normal text-muted-foreground"> ({a.optional})</span>;
  const opt = lang === "en" ? optionalEn : optional;
  const clearErrors = () => {
    setError("");
    setBadFields([]);
  };
  const resumeBlock = (
    <AttachmentField
      name="resume"
      label={a.resume}
      value={resume}
      onChange={setResume}
      onTab={clearErrors}
      accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      chooseText={a.choose}
      chooseHint={a.chooseHint}
      fileTab={a.resumeFile}
      linkTab={a.resumeLink}
      linkPlaceholder={a.linkPlaceholder}
      linkHint={a.linkHint}
      changeText={a.change}
      invalid={bad("resume") || bad("resume_link")}
      onFile={chooseFile}
    />
  );
  const portfolioBlock = (
    <AttachmentField
      name="portfolio"
      label={a.portfolio}
      value={portfolio}
      onChange={setPortfolio}
      onTab={clearErrors}
      accept=".pdf,.pptx,.jpg,.jpeg,.png,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation,image/jpeg,image/png"
      chooseText={a.portfolioChoose}
      chooseHint={a.portfolioHint}
      fileTab={a.portfolioFile}
      linkTab={a.portfolioLink}
      linkPlaceholder={a.portfolioLinkPlaceholder}
      linkHint={a.portfolioLinkHint}
      changeText={a.change}
      invalid={bad("portfolio")}
      onFile={choosePortfolio}
      maxLinkLength={300}
    />
  );

  let n = 0;
  const situation = <SituationFields types={types} track={track} lang={lang} bad={bad} />;
  const showSituation = types.length === 1 || Boolean(track);

  return (
    <form ref={formRef} onSubmit={submit}>
      <fieldset disabled={busy} className="space-y-6">
        <Section n={++n} title={c.sectionAbout}>
          <TrackChoice types={types} lang={lang} bad={bad} onChange={setTrack} />
          <label className={labelCls} data-field="name">
            {a.name}
            <Input name="name" autoComplete="name" required minLength={2} maxLength={120} className={cn(inputCls, bad("name") && invalid)} />
          </label>
          <AboutFields lang={lang} bad={bad} />
          <label className={labelCls} data-field="email">
            {a.email}
            <Input name="email" type="email" autoComplete="email" required maxLength={200} className={cn(inputCls, bad("email") && invalid)} />
          </label>
          <div className={labelCls} data-field="phone">
            <span id="phone-label">{a.phone}</span>
            <div className="flex gap-2">
              <select
                name="country_code"
                defaultValue={DEFAULT_CC}
                aria-label={a.countryCode}
                className="h-11 w-28 shrink-0 rounded-lg border border-input bg-white px-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
              >
                {COUNTRY_CODES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              <Input
                name="phone"
                type="tel"
                autoComplete="tel-national"
                inputMode="tel"
                required
                minLength={6}
                maxLength={30}
                placeholder="12-345 6789"
                aria-labelledby="phone-label"
                className={cn(inputCls, bad("phone") && invalid)}
              />
            </div>
          </div>
        </Section>

        <Section n={++n} title={c.sectionResume}>
          {resumeBlock}
        </Section>

        <Section n={++n} title={c.sectionPortfolio}>
          {portfolioBlock}
        </Section>

        {showSituation && (
          <Section n={++n} title={c.sectionNow}>
            {situation}
          </Section>
        )}

        {pool && (
          <Section n={++n} title={a.interests}>
            <fieldset className="space-y-2.5">
              <legend className="text-sm font-normal text-muted-foreground">{a.interestsHint}</legend>
              <div className="flex flex-wrap gap-2">
                {departments.map((d) => (
                  <label key={d} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-full border bg-white px-3.5 py-2 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:checked]:text-brand">
                    <input type="checkbox" name="interests" value={d} className="size-4 accent-[#0f75bc]" />
                    {d}
                  </label>
                ))}
              </div>
              <label className={labelCls}>
                <span className="font-normal text-muted-foreground">
                  {a.interestNote}
                  {opt}
                </span>
                <Input name="interest_note" maxLength={300} className={inputCls} />
              </label>
            </fieldset>
          </Section>
        )}

        {questions.length > 0 && (
          <Section n={++n} title={c.sectionJob}>
            <QuestionFields questions={questions} lang={lang} bad={bad} />
          </Section>
        )}

        <Section n={++n} title={c.sectionWhy}>
          <WhyField lang={lang} bad={bad("why_join")} />
        </Section>

        <Section n={++n} title={c.sectionLast}>
          <HeardFields lang={lang} bad={bad} />
          <label className={labelCls}>
            <span>
              {a.note}
              {opt}
            </span>
            <Textarea name="note" rows={3} maxLength={3000} placeholder={a.notePlaceholder} className="bg-white text-base md:text-sm" />
          </label>
          <div className="space-y-3 pt-1 text-sm">
            <label className={cn("flex items-start gap-2.5", bad("privacy") && "text-destructive")}>
              <input type="checkbox" name="privacy" required className="mt-0.5 size-4 shrink-0 accent-[#0f75bc]" />
              <PrivacyConsent lang={lang} />
            </label>
            <label className={cn("flex items-start gap-2.5", bad("whatsapp") && "text-destructive")}>
              <input type="checkbox" name="whatsapp" required className="mt-0.5 size-4 shrink-0 accent-[#0f75bc]" />
              <span>{a.whatsapp}</span>
            </label>
          </div>
          <p className="rounded-lg bg-careers-ice px-3 py-2 text-sm text-careers-navy">{c.contactHint}</p>
          {siteKey && <div ref={turnstile.ref} className="min-h-[65px]" />}
          {error && (
            <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" className={cn(careersPrimary, "h-auto w-full text-base")}>
            {busy ? a.submitting : a.submit}
          </Button>
        </Section>
      </fieldset>
    </form>
  );
}

function PrivacyConsent({ lang }: { lang: Lang }) {
  const a = t(lang).apply;
  const marker = "\u0000";
  const [before, after] = a.privacy(marker).split(marker);
  return (
    <span>
      {before}
      <a href={href(lang, "/privacy")} target="_blank" rel="noopener noreferrer" className="font-medium text-brand underline">
        {a.privacyLink}
      </a>
      {after}
    </span>
  );
}
