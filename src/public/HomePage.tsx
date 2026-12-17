import { useEffect, type ReactNode } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Laptop, Smile, BookOpen, Sprout, Instagram } from "lucide-react";
import type { Lang } from "../../shared/jobs";
import { href } from "../../shared/routes";
import { cn } from "@/lib/utils";
import {
  careersEyebrow, careersFocus, careersMasthead, careersPanel, careersPrimary,
  Container, JobCard, Layout, Link, Notice, setTitle, useData, type JobsResponse,
} from "./common";
import { HOME, HOME_EN_APPROVED, INSTAGRAM_POSTS, PHOTOS, VIDEO, type Photo } from "./home-content";
import { t } from "./i18n";

const section = "max-w-7xl px-5 py-14 sm:px-8 sm:py-20 lg:px-12";
const body = "max-w-3xl text-[15px] leading-relaxed text-careers-muted sm:text-base sm:leading-8";
const textLink = "inline-flex min-h-11 items-center gap-2 rounded-sm text-sm font-bold text-careers-blue hover:underline";
const secondary = "inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-careers-line bg-white px-6 py-3 text-center text-sm font-bold text-careers-blue hover:bg-careers-ice";
const outlineOnDark =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-full border-2 border-gold/80 bg-white/5 px-6 py-3 text-center text-sm font-bold text-white transition-colors hover:border-gold hover:bg-gold/15 hover:text-gold";
const PILLAR_ICONS = [Smile, BookOpen, Sprout];

function H2({ children, className }: { children: ReactNode; className?: string }) {
  return <h2 className={cn("max-w-3xl text-[1.8rem] leading-tight font-bold tracking-tight text-balance sm:text-4xl", className)}>{children}</h2>;
}

function Eyebrow({ children, dark }: { children: ReactNode; dark?: boolean }) {
  return <p className={cn(careersEyebrow, "mb-3", dark ? "text-gold" : "text-careers-blue")}>{children}</p>;
}

function CardIndex({ index }: { index: number }) {
  return (
    <span aria-hidden="true" className="mb-5 inline-flex min-w-10 items-center justify-center rounded-full bg-careers-ice px-2 py-1.5 text-xs font-bold tabular-nums text-careers-blue">
      {String(index + 1).padStart(2, "0")}
    </span>
  );
}

function Img({ photo, lang, className, eager }: { photo: Photo; lang: Lang; className?: string; eager?: boolean }) {
  return (
    <img
      src={photo.src}
      alt={photo.alt[lang]}
      width={photo.width}
      height={photo.height}
      loading={eager ? undefined : "lazy"}
      decoding="async"
      fetchPriority={eager ? "high" : undefined}
      className={cn("w-full bg-careers-ice object-cover", className)}
    />
  );
}

export function HomePage({ lang, rest, search }: { lang: Lang; rest: string; search: string }) {
  const s = t(lang);
  const draft = new URLSearchParams(search).has("draft");
  // English copy is shown only once approved (or when previewing with ?draft=1).
  const contentLang: Lang = lang === "en" && (HOME_EN_APPROVED || draft) ? "en" : "zh";
  const c = HOME[contentLang];
  const data = useData<JobsResponse>(`/api/public/jobs?lang=${lang}`);
  const jobs = data.data?.jobs || [];
  const count = jobs.length;
  const departments = new Set(jobs.map((job) => job.department).filter(Boolean)).size;
  const pool = data.data?.talent_pool;
  const poolLink = href(lang, "/talent-pool/apply");
  const jobsLink = href(lang, "/jobs");
  const showPoolFirst = Boolean(pool && count === 0);
  useEffect(() => setTitle("", lang), [lang]);

  return (
    <Layout lang={lang} rest={rest} wide>
      <div lang={contentLang === "en" ? "en" : "zh-Hans"}>
        {lang === "en" && contentLang === "zh" && (
          <Container className="py-4">
            <Notice>{s.enNotReady}</Notice>
          </Container>
        )}
        {lang === "en" && draft && !HOME_EN_APPROVED && (
          <Container className="py-4">
            <Notice tone="warn">Draft preview — not approved yet. Visitors still see the Chinese version.</Notice>
          </Container>
        )}

        {/* 1. Hero */}
        <section className={cn(
          "relative isolate overflow-hidden",
          careersMasthead,
          "before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:bg-[linear-gradient(#ffffff0d_1px,transparent_1px),linear-gradient(90deg,#ffffff0d_1px,transparent_1px)] before:bg-size-[48px_48px] before:[mask-image:linear-gradient(100deg,transparent_8%,black_75%)]",
        )}>
          <Container className={cn("grid max-w-7xl items-center gap-8 px-5 pt-9 pb-12 sm:gap-14 sm:px-8 sm:py-16 lg:px-12 lg:py-24", PHOTOS.hero && "md:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)]")}>
            <div>
              <p className={cn("mb-5 flex items-center gap-3 text-careers-ice", careersEyebrow)}>
                <span className="size-1.5 rotate-45 bg-gold" aria-hidden="true" />
                {s.site}
              </p>
              <h1 className={cn(
                "text-[clamp(2.125rem,6vw,4.4rem)] leading-[1.12] font-bold tracking-[-.035em]",
                contentLang === "zh" && "text-[clamp(2.25rem,5.6vw,4.3rem)] leading-[1.2]",
              )}>
                <span className="block">{c.hero.titleStart}</span>
                <span className="relative mt-1 block w-fit max-w-full text-gold">
                  {c.hero.highlight}
                  <span className="pointer-events-none absolute -bottom-1 left-0 h-[.17em] w-11/12 -rotate-2 rounded-[80%_30%] border-t-[.075em] border-gold" aria-hidden="true" />
                </span>
              </h1>
              <p className="mt-6 max-w-xl text-base leading-relaxed text-careers-ice sm:text-lg">{c.hero.subtitle}</p>
              <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3 sm:mt-8">
                <Link to={showPoolFirst ? poolLink : jobsLink} className={cn(careersPrimary, "focus-visible:outline-white")}>
                  {showPoolFirst ? c.hero.ctaNone : c.hero.cta}
                  <ArrowRight className="size-4 shrink-0" aria-hidden />
                </Link>
                {pool && count > 0 && (
                  <Link to={poolLink} className={cn(outlineOnDark, careersFocus)}>
                    {c.hero.secondary}
                    <ArrowUpRight className="size-4 shrink-0" aria-hidden />
                  </Link>
                )}
              </div>
              {data.data && (
                <dl className="mt-7 flex flex-wrap gap-x-4 gap-y-3 border-t border-white/20 pt-4 text-careers-ice sm:mt-9 sm:gap-x-6 sm:pt-5">
                  <div className="flex items-center gap-2.5">
                    <dt className="order-last text-xs sm:text-sm">{s.jobs.title}</dt>
                    <dd className="text-2xl font-bold tabular-nums text-white">{count}</dd>
                  </div>
                  {departments > 0 && (
                    <div className="flex items-center gap-2.5 border-l border-white/20 pl-4 sm:pl-6">
                      <dt className="order-last text-xs sm:text-sm">{contentLang === "en" ? "Hiring departments" : "招聘部门"}</dt>
                      <dd className="text-2xl font-bold tabular-nums text-white">{departments}</dd>
                    </div>
                  )}
                </dl>
              )}
            </div>
            {PHOTOS.hero && (
            <figure className="relative mx-3 rotate-2 bg-white p-2 shadow-[8px_8px_0_#fcb040,0_20px_45px_#051b2c60] sm:mx-5 sm:p-2.5 lg:mx-4">
              <Img photo={PHOTOS.hero} lang={contentLang} eager className="aspect-[3/2]" />
              <figcaption className="flex items-center gap-2 px-1.5 pt-3 pb-1 text-xs font-semibold text-careers-ink">
                <span className="size-1.5 rounded-full bg-brand" aria-hidden="true" />
                {c.hero.caption}
              </figcaption>
              <span className="pointer-events-none absolute -top-2 -left-4 h-5 w-17 -rotate-18 bg-[#ffe3b1]/90 sm:h-6 sm:w-20" aria-hidden="true" />
              <span className="pointer-events-none absolute -top-2 -right-4 h-5 w-17 rotate-20 bg-[#ffe3b1]/90 sm:h-6 sm:w-20" aria-hidden="true" />
            </figure>
            )}
          </Container>
        </section>

        {/* Happy / learn / grow */}
        <section className="border-b border-careers-line bg-white">
          <Container className="grid max-w-7xl gap-3 px-5 py-8 sm:grid-cols-3 sm:gap-5 sm:px-8 sm:py-10 lg:px-12">
            {c.pillars.map((p, i) => {
              const Icon = PILLAR_ICONS[i] || Smile;
              return (
                <div key={p.title} className="flex gap-4 rounded-2xl bg-careers-ice p-5">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-gold text-careers-navy" aria-hidden>
                    <Icon className="size-5" />
                  </span>
                  <div>
                    <h2 className="text-xl font-bold text-careers-navy">{p.title}</h2>
                    <p className="mt-1 text-sm leading-relaxed text-careers-muted">{p.text}</p>
                  </div>
                </div>
              );
            })}
          </Container>
        </section>

        <nav aria-label={s.site} className="bg-gold text-careers-navy">
          <Container className="flex max-w-7xl flex-wrap items-center gap-x-5 gap-y-1 px-5 py-2 sm:gap-x-9 sm:px-8 lg:px-12">
            <Link to={jobsLink} className={cn("inline-flex min-h-11 items-center gap-2 rounded-sm text-xs font-bold", careersFocus)}>
              {s.nav.jobs}<ArrowUpRight className="size-4" aria-hidden />
            </Link>
            {[
              ["#culture", c.nav.culture],
              ["#why-us", c.nav.why],
              ...(PHOTOS.gallery.length ? [["#life-at-us", c.nav.life]] : []),
            ].map(([to, label]) => (
              <a key={to} href={to} className={cn("inline-flex min-h-11 items-center gap-2 rounded-sm text-xs font-bold", careersFocus)}>
                {label}<ArrowDownRight className="size-4" aria-hidden />
              </a>
            ))}
          </Container>
        </nav>

        {/* 2. Open positions */}
        <section className="border-b border-careers-line bg-white">
          <Container className={section}>
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
              <div>
                <H2>{c.jobs.title}</H2>
                <p className={cn(body, "mt-3")}>{c.jobs.text}</p>
              </div>
              {count > 0 && (
                <Link to={jobsLink} className={cn(textLink, careersFocus)} lang={lang === "en" ? "en" : "zh-Hans"}>
                  {s.jobs.count(count)}<ArrowUpRight className="size-4 shrink-0" aria-hidden />
                </Link>
              )}
            </div>
            {count > 0 ? (
              <div className="mt-6 grid gap-4 md:grid-cols-3">
                {jobs.slice(0, 6).map((job) => <JobCard key={job.slug} job={job} lang={lang} />)}
              </div>
            ) : (
              data.data && <p className="mt-6 text-careers-muted">{s.jobs.none}</p>
            )}
          </Container>
        </section>

        {/* 3. Environment & culture */}
        <section id="culture" className="scroll-mt-18">
          <Container className={section}>
            <Eyebrow>{c.culture.eyebrow}</Eyebrow>
            <H2 className="max-w-4xl">{c.culture.title}</H2>
            <div className={cn(body, "mt-4 space-y-2")}>
              {c.culture.intro.map((p) => <p key={p}>{p}</p>)}
            </div>

            <div className={cn("mt-9 grid gap-6 md:items-center md:gap-10", PHOTOS.culture.length > 0 && "md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]")}>
              {PHOTOS.culture.length > 0 && (
              <div className="grid grid-cols-2 gap-2 sm:gap-3">
                {PHOTOS.culture.slice(0, 2).map((p, i) => (
                  <Img key={p.src} photo={p} lang={contentLang} className={cn("aspect-[4/5] rounded-xl", i === 1 && "mt-8")} />
                ))}
              </div>
              )}
              <div className={cn(careersPanel, "p-6 sm:p-8", PHOTOS.culture.length === 0 && "max-w-3xl")}>
                {c.culture.hiring.highlight && <p className="text-5xl font-bold tabular-nums text-gold">{c.culture.hiring.highlight}</p>}
                <h3 className="mt-2 text-2xl leading-snug font-bold text-careers-navy">{c.culture.hiring.title}</h3>
                <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-careers-muted">
                  {c.culture.hiring.text.map((p) => <p key={p}>{p}</p>)}
                </div>
              </div>
            </div>

            <div className="mt-14">
              <h3 className="max-w-3xl text-2xl leading-snug font-bold tracking-tight sm:text-3xl">{c.culture.ideal.title}</h3>
              <p className={cn(body, "mt-3 font-semibold text-careers-blue")}>{c.culture.ideal.intro}</p>
              <div className={cn("mt-7 grid gap-4", PHOTOS.ideal ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)]" : "md:grid-cols-2")}>
                {[c.culture.ideal.relax, c.culture.ideal.push].map((col, i) => (
                  <div key={col.title} className={cn("rounded-2xl p-6 sm:p-7", i === 0 ? "bg-careers-ice" : "bg-careers-navy text-white")}>
                    <h4 className={cn("text-lg font-bold", i === 0 ? "text-careers-navy" : "text-gold")}>{col.title}</h4>
                    <ul className="mt-4 space-y-3 text-[15px] leading-relaxed">
                      {col.items.map((item) => (
                        <li key={item} className="flex gap-3">
                          <span className={cn("mt-2 size-1.5 shrink-0 rounded-full", i === 0 ? "bg-brand" : "bg-gold")} aria-hidden />
                          <span className={i === 0 ? "text-careers-ink" : "text-careers-ice"}>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                {PHOTOS.ideal && <Img photo={PHOTOS.ideal} lang={contentLang} className="aspect-[4/3] h-full rounded-2xl lg:aspect-auto" />}
              </div>
            </div>
          </Container>
        </section>

        {/* 4. Why join us */}
        <section id="why-us" className="scroll-mt-18 bg-careers-ice">
          <Container className={section}>
            <Eyebrow>{c.why.eyebrow}</Eyebrow>
            <H2>{c.why.title}</H2>
            <ol className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {c.why.items.map((w, index) => (
                <li key={w.title} className={cn(careersPanel, "p-6 sm:p-7")}>
                  <CardIndex index={index} />
                  <h3 className="text-lg font-bold text-careers-navy">{w.title}</h3>
                  <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-careers-muted">
                    {w.points.map((p) => (
                      <li key={p} className="flex gap-2.5">
                        <span className="mt-[.55em] size-1 shrink-0 rounded-full bg-brand" aria-hidden />
                        <span>{p}</span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
              {PHOTOS.why.slice(0, 2).map((p) => (
                <li key={p.src} className="overflow-hidden rounded-2xl" aria-hidden="true">
                  <Img photo={p} lang={contentLang} className="aspect-[4/3] h-full" />
                </li>
              ))}
            </ol>
          </Container>
        </section>

        {/* Perk highlight (hidden when macbook.title is empty) */}
        {c.macbook.title && (
        <section className={cn("relative isolate overflow-hidden", careersMasthead)}>
          <Container className={cn(section, "grid items-center gap-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:gap-14")}>
            <div>
              <Eyebrow dark>{c.macbook.eyebrow}</Eyebrow>
              <h2 className="text-[2rem] leading-tight font-bold tracking-tight text-balance sm:text-5xl">{c.macbook.title}</h2>
              <p className="mt-5 max-w-xl text-base leading-relaxed text-careers-ice sm:text-lg">{c.macbook.text}</p>
              {c.macbook.tools && <p className="mt-3 max-w-xl text-sm leading-relaxed text-careers-ice/85">{c.macbook.tools}</p>}
            </div>
            {PHOTOS.macbook ? (
              <figure className="relative mx-3 -rotate-2 bg-white p-2 shadow-[8px_8px_0_#fcb040,0_20px_45px_#051b2c60] sm:p-2.5">
                <Img photo={PHOTOS.macbook} lang={contentLang} className="aspect-[3/2]" />
              </figure>
            ) : (
              <div className="flex aspect-[3/2] items-center justify-center rounded-3xl border-2 border-gold/60 bg-white/5" aria-hidden="true">
                <Laptop className="size-32 text-gold sm:size-44" strokeWidth={1.2} />
              </div>
            )}
          </Container>
        </section>
        )}

        {/* 5. Values */}
        <section className="border-b border-careers-line bg-white">
          <Container className={cn(section, "grid gap-10 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] md:gap-14")}>
            <div>
              <Eyebrow>{c.values.eyebrow}</Eyebrow>
              <H2>{c.values.title}</H2>
              <p className={cn(body, "mt-4")}>{c.values.intro}</p>
              <dl className="mt-6 divide-y divide-careers-line border-y border-careers-line">
                {c.values.items.map((v) => (
                  <div key={v.title} className="grid gap-1 py-3.5 sm:grid-cols-[minmax(110px,1fr)_2.2fr] sm:gap-4">
                    <dt className="text-lg font-bold text-careers-blue">{v.title}</dt>
                    <dd className="self-center text-careers-muted">{v.text}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="flex flex-col gap-5">
              {PHOTOS.values && <Img photo={PHOTOS.values} lang={contentLang} className="aspect-[4/3] rounded-2xl" />}
              <div className="rounded-2xl bg-careers-ice p-6 sm:p-7">
                <h3 className="text-lg font-bold text-careers-navy">{c.values.why.title}</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-careers-muted">{c.values.why.text}</p>
              </div>
            </div>
          </Container>
        </section>

        {/* Photo gallery */}
        {PHOTOS.gallery.length > 0 && (
        <section id="life-at-us" className="scroll-mt-18">
          <Container className={section}>
            <Eyebrow>{c.gallery.eyebrow}</Eyebrow>
            <H2>{c.gallery.title}</H2>
            <p className={cn(body, "mt-3")}>{c.gallery.text}</p>
            <div className="mt-8 columns-2 gap-2 sm:columns-3 sm:gap-4 lg:columns-4">
              {PHOTOS.gallery.map((p) => (
                <Img key={p.src} photo={p} lang={contentLang} className="mb-2 h-auto break-inside-avoid rounded-lg sm:mb-4 sm:rounded-xl" />
              ))}
            </div>
          </Container>
        </section>
        )}

        {/* Instagram */}
        {(c.instagram.accounts.length > 0 || INSTAGRAM_POSTS.length > 0) && (
        <section id="instagram" className="scroll-mt-18 border-t border-careers-line bg-white">
          <Container className={section}>
            <Eyebrow>{c.instagram.eyebrow}</Eyebrow>
            <H2>{c.instagram.title}</H2>
            <p className={cn(body, "mt-3")}>{c.instagram.text}</p>
            <div className="mt-7 grid gap-4 md:grid-cols-2">
              {c.instagram.accounts.map((a) => (
                <a
                  key={a.handle}
                  href={`https://www.instagram.com/${a.handle}/`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(careersPanel, "group flex items-start gap-4 p-5 transition-colors hover:border-careers-blue sm:p-6", careersFocus)}
                >
                  <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[linear-gradient(135deg,#f9ce34,#ee2a7b,#6228d7)] text-white" aria-hidden>
                    <Instagram className="size-6" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-lg font-bold text-careers-navy">{a.name}</span>
                    <span className="block text-sm font-semibold text-careers-blue">@{a.handle}</span>
                    <span className="mt-2 block text-sm leading-relaxed text-careers-muted">{a.text}</span>
                  </span>
                  <span className="hidden shrink-0 items-center gap-1 self-center text-sm font-bold text-careers-blue group-hover:underline sm:inline-flex">
                    {c.instagram.follow}<ArrowUpRight className="size-4" aria-hidden />
                  </span>
                </a>
              ))}
            </div>
            {INSTAGRAM_POSTS.length > 0 && (
              <div className="-mx-5 mt-8 flex snap-x snap-mandatory gap-4 overflow-x-auto px-5 pb-2 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-3">
                {INSTAGRAM_POSTS.map((post) => (
                  <iframe
                    key={post.id}
                    src={`https://www.instagram.com/${post.kind}/${post.id}/embed`}
                    title={`Instagram ${post.kind === "reel" ? "reel" : "post"} ${post.id}`}
                    loading="lazy"
                    className="h-[640px] w-[300px] shrink-0 snap-center rounded-2xl border border-careers-line bg-careers-ice sm:w-full"
                  />
                ))}
              </div>
            )}
          </Container>
        </section>
        )}

        {/* Video (shown once a video id is set) */}
        {VIDEO && (
          <section className="border-t border-careers-line bg-white">
            <Container className={section}>
              <Eyebrow>{c.video.eyebrow}</Eyebrow>
              <H2>{c.video.title}</H2>
              {c.video.text && <p className={cn(body, "mt-3")}>{c.video.text}</p>}
              <div className="mt-7 aspect-video overflow-hidden rounded-2xl bg-careers-navy">
                <iframe
                  className="size-full"
                  src={`https://www.youtube-nocookie.com/embed/${VIDEO.youtubeId}`}
                  title={VIDEO.title[contentLang]}
                  loading="lazy"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
            </Container>
          </section>
        )}

        {/* Team voices */}
        {c.voices.length > 0 && (
        <section className="border-t border-careers-line bg-careers-ice">
          <Container className={section}>
            <H2>{c.voicesTitle}</H2>
            <div className="mt-7 grid gap-4 md:grid-cols-2">
              {c.voices.map((v) => (
                <figure key={v.name} className={cn(careersPanel, "flex flex-col p-6 sm:p-7")}>
                  <h3 className="text-lg leading-snug font-bold">{v.title}</h3>
                  <blockquote className="mt-3 flex-1 text-sm leading-relaxed text-careers-muted">{v.quote}</blockquote>
                  <figcaption className="mt-5 border-t border-careers-line pt-3 text-sm">
                    <span className="font-bold text-careers-blue">{v.name}</span>
                    <span className="text-careers-muted"> · {v.role}</span>
                  </figcaption>
                </figure>
              ))}
            </div>
          </Container>
        </section>
        )}

        {pool && (
          <section className={careersMasthead}>
            <Container className={cn(section, "grid items-center gap-6 md:grid-cols-[minmax(0,1fr)_auto] md:gap-14")}>
              <div>
                <H2>{c.pool.title}</H2>
                <div className="mt-4 max-w-3xl space-y-3 text-sm leading-relaxed text-careers-ice sm:text-base">
                  {c.pool.paragraphs.map((p) => <p key={p}>{p}</p>)}
                </div>
              </div>
              <Link to={poolLink} className={cn(careersPrimary, "justify-self-start focus-visible:outline-white")}>
                {c.pool.cta}<ArrowRight className="size-4 shrink-0" aria-hidden />
              </Link>
            </Container>
          </section>
        )}

        <section>
          <Container className={cn(section, "text-center")}>
            <h2 className="mx-auto max-w-3xl text-[1.8rem] leading-tight font-bold tracking-tight text-balance sm:text-4xl">{c.finalCta.title}</h2>
            <p className="mt-3 text-careers-muted">{c.finalCta.text}</p>
            <div className="mt-7 flex flex-wrap justify-center gap-3">
              <Link to={jobsLink} className={careersPrimary}>
                {c.hero.cta}<ArrowRight className="size-4 shrink-0" aria-hidden />
              </Link>
              {pool && <Link to={poolLink} className={cn(secondary, careersFocus)}>{c.pool.cta}</Link>}
            </div>
          </Container>
        </section>
      </div>
    </Layout>
  );
}
