import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, ClipboardPaste, Copy, ExternalLink, Plus, Users, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { ApiError, api } from "../api";
import { navigate } from "../router";
import { EMPLOYMENT_TYPES, JOB_STATUS_LABELS } from "../../shared/labels";
import {
  LIST_SECTIONS,
  MAX_ITEMS,
  MAX_ITEM_LENGTH,
  emptyContent,
  localize,
  openingProblems,
  splitToItems,
  type JobContent,
  type Lang,
  type ListSection,
} from "../../shared/jobs";
import { JobView, type PublicJob } from "../public/common";
import { EMPLOYMENT_LABELS, EMPLOYMENT_TYPES as TYPE_LIST, typeSetProblem, type EmploymentType, type Question } from "../../shared/form";
import { QuestionEditor, questionProblems } from "./QuestionEditor";
import { JdHelperButtons, applyJd } from "./JdHelper";
import { ErrorText, Field, Notice, Pill, selectClass, useLoad } from "./ui";
import { BRAND } from "../../shared/brand";

export interface AdminJob {
  id: string;
  slug: string;
  kind: "job" | "talent_pool";
  title: string;
  title_en: string;
  department: string;
  location: string;
  employment_type: keyof typeof EMPLOYMENT_TYPES;
  employment_types: EmploymentType[];
  questions: Question[];
  work_arrangement: "onsite" | "hybrid" | "remote";
  salary_min: number | null;
  salary_max: number | null;
  show_salary: number;
  closing_date: string;
  pinned: number;
  content: JobContent;
  use_default_benefits: number;
  status: keyof typeof JOB_STATUS_LABELS;
  hod_staff_id?: string | null;
  opened_at: number | null;
  updated_at: number;
  application_count?: number;
  past_closing?: boolean;
}

interface Form {
  title: string;
  title_en: string;
  department: string;
  location: string;
  employment_types: EmploymentType[];
  questions: Question[];
  work_arrangement: AdminJob["work_arrangement"];
  salary_min: string;
  salary_max: string;
  show_salary: boolean;
  closing_date: string;
  pinned: boolean;
  use_default_benefits: boolean;
  status: AdminJob["status"];
  slug: string;
  content: JobContent;
  hod_staff_id: string;
}

const SECTION_LABELS: Record<ListSection, { label: string; hint?: string }> = {
  responsibilities: { label: "Responsibilities" },
  requirements: { label: "Requirements" },
  nice_to_have: { label: "Nice to have", hint: "optional" },
  benefits: { label: "Benefits", hint: "for this job only" },
};

const ARRANGEMENTS = { onsite: "On-site", hybrid: "Hybrid", remote: "Remote" } as const;

function toForm(job: AdminJob | null): Form {
  return {
    title: job?.title || "",
    title_en: job?.title_en || "",
    department: job?.department || "",
    location: job?.location ?? BRAND.defaultJobLocation,
    employment_types: job?.employment_types?.length ? job.employment_types : [job?.employment_type || "full_time"],
    questions: job?.questions || [],
    work_arrangement: job?.work_arrangement || "onsite",
    salary_min: job?.salary_min != null ? String(job.salary_min) : "",
    salary_max: job?.salary_max != null ? String(job.salary_max) : "",
    show_salary: Boolean(job?.show_salary),
    closing_date: job?.closing_date || "",
    pinned: Boolean(job?.pinned),
    use_default_benefits: job ? Boolean(job.use_default_benefits) : true,
    status: job?.status || "draft",
    slug: job?.slug || "",
    content: job?.content || emptyContent(),
    hod_staff_id: job?.hod_staff_id || "",
  };
}

function payload(f: Form, status: Form["status"], isNew: boolean, pool: boolean) {
  const slug = f.slug.replace(/-+/g, "-").replace(/^-|-$/g, "");
  const num = (v: string) => (v.trim() === "" ? null : Math.max(0, Math.round(Number(v))));
  if (pool) return { title: f.title, title_en: f.title_en, status, content: { summary: f.content.summary }, questions: f.questions };
  return {
    title: f.title,
    title_en: f.title_en,
    department: f.department,
    location: f.location,
    employment_types: f.employment_types,
    questions: f.questions,
    work_arrangement: f.work_arrangement,
    salary_min: num(f.salary_min),
    salary_max: num(f.salary_max),
    show_salary: f.show_salary,
    closing_date: f.closing_date,
    pinned: f.pinned,
    use_default_benefits: f.use_default_benefits,
    status,
    content: f.content,
    hod_staff_id: f.hod_staff_id || null,
    ...(slug ? { slug } : {}),
  };
}

function ListEditor({ items, onChange, lang, placeholder }: { items: string[]; onChange: (v: string[]) => void; lang: Lang; placeholder?: string }) {
  const [draft, setDraft] = useState("");
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState("");
  const add = (more: string[]) => {
    const next = [...items, ...more].slice(0, MAX_ITEMS);
    if (items.length + more.length > MAX_ITEMS) toast.error(`Each section can have up to ${MAX_ITEMS} items.`);
    onChange(next);
  };
  const move = (i: number, d: -1 | 1) => {
    const next = [...items];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  return (
    <div className="space-y-2">
      {items.length > 0 && (
        <ol className="space-y-1.5">
          {items.map((x, i) => (
            <li key={i} className="flex items-start gap-1.5">
              <span className="mt-2 w-5 shrink-0 text-right text-xs text-muted-foreground">{i + 1}.</span>
              <Textarea
                value={x}
                rows={1}
                maxLength={MAX_ITEM_LENGTH}
                lang={lang === "en" ? "en" : "zh-Hans"}
                onChange={(e) => onChange(items.map((y, j) => (j === i ? e.target.value.replace(/\n/g, " ") : y)))}
                className="min-h-8 flex-1 resize-none py-1.5 text-sm [field-sizing:content]"
                aria-label={`Item ${i + 1}`}
              />
              <div className="flex shrink-0">
                <Button type="button" variant="ghost" size="icon-sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">
                  <ArrowUp />
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label="Move down">
                  <ArrowDown />
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label="Delete">
                  <X />
                </Button>
              </div>
            </li>
          ))}
        </ol>
      )}
      <div className="flex gap-1.5">
        <Input
          value={draft}
          maxLength={MAX_ITEM_LENGTH}
          placeholder={placeholder || "Type an item and press Enter to add it"}
          lang={lang === "en" ? "en" : "zh-Hans"}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (draft.trim()) add([draft.trim()]);
              setDraft("");
            }
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text");
            if (text.includes("\n")) {
              e.preventDefault();
              add(splitToItems(text));
            }
          }}
          className="h-8"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!draft.trim()}
          onClick={() => {
            add([draft.trim()]);
            setDraft("");
          }}
        >
          <Plus /> Add
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setPasting((p) => !p)} title="Paste several lines">
          <ClipboardPaste /> Paste list
        </Button>
      </div>
      {pasting && (
        <div className="space-y-2 rounded-lg bg-muted/60 p-3">
          <Textarea
            rows={5}
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder="Paste one item per line. Bullets and list numbers are removed automatically."
            className="bg-background text-sm"
            autoFocus
          />
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={!pasted.trim()}
              onClick={() => {
                add(splitToItems(pasted));
                setPasted("");
                setPasting(false);
              }}
            >
              Add {splitToItems(pasted).length} items
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setPasting(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function previewJob(f: Form, lang: Lang, defaultBenefits: Record<Lang, string[]>, pool: boolean): PublicJob & { fell_back: boolean } {
  const loc = localize(f.content, lang, f.use_default_benefits ? defaultBenefits : undefined);
  const min = f.salary_min ? Number(f.salary_min) : null;
  const max = f.salary_max ? Number(f.salary_max) : null;
  return {
    slug: f.slug,
    kind: pool ? "talent_pool" : "job",
    title: lang === "en" ? f.title_en || f.title : f.title,
    department: pool ? "" : f.department,
    location: pool ? "" : f.location,
    employment_type: pool ? "" : f.employment_types[0],
    employment_types: pool ? [] : f.employment_types,
    work_arrangement: pool ? "" : f.work_arrangement,
    salary: !pool && f.show_salary && (min || max) ? { min, max } : null,
    closing_date: pool ? null : f.closing_date || null,
    pinned: f.pinned,
    opened_at: null,
    summary: loc.summary,
    accepting: true,
    responsibilities: pool ? [] : loc.responsibilities,
    requirements: pool ? [] : loc.requirements,
    nice_to_have: pool ? [] : loc.nice_to_have,
    benefits: pool ? [] : loc.benefits,
    fell_back: loc.fellBack || (lang === "en" && !f.title_en && Boolean(f.title)),
  };
}

export function JobEditor({ id }: { id: string | null }) {
  const isNew = !id;
  const existing = useLoad<{ job: AdminJob; talent_pool_matches: number }>(id ? `/api/admin/jobs/${id}` : null);
  const careers = useLoad<{ departments: string[]; defaultBenefits: Record<Lang, string[]> }>("/api/admin/careers");
  const ai = useLoad<{ configured: boolean }>("/api/admin/ai/status");
  const team = useLoad<{ staff: { id: string; name: string; role: string; active: number }[] }>("/api/admin/staff");
  const job = existing.data?.job || null;
  const pool = job?.kind === "talent_pool";
  const [form, setForm] = useState<Form | null>(isNew ? toForm(null) : null);
  // ?tab=en opens the English version straight away (the "Add English title" link on the Jobs page).
  const startLang: Lang = new URLSearchParams(location.search).get("tab") === "en" ? "en" : "zh";
  const [tab, setTab] = useState<Lang>(startLang);
  const [previewLang, setPreviewLang] = useState<Lang>(startLang);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (job && !form) setForm(toForm(job));
  }, [job, form]);

  useEffect(() => {
    document.title = `${isNew ? "Add job" : job?.title || "Jobs"} · ${BRAND.name} ${BRAND.systemName}`;
  }, [isNew, job?.title]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const defaults = careers.data?.defaultBenefits || { zh: [], en: [] };
  const preview = useMemo(() => (form ? previewJob(form, previewLang, defaults, pool) : null), [form, previewLang, defaults, pool]);

  if (existing.error) return <ErrorText error={existing.error} />;
  if (!form) return <p className="text-sm text-muted-foreground">Loading…</p>;

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => (f ? { ...f, [k]: v } : f));
    setDirty(true);
  };
  const setContent = (fn: (c: JobContent) => JobContent) => {
    setForm((f) => (f ? { ...f, content: fn(f.content) } : f));
    setDirty(true);
  };
  const problems = pool ? (form.title.trim() ? [] : ["Job title"]) : openingProblems(form.title, form.content);
  const departments = [...new Set([...(careers.data?.departments || []), ...(form.department ? [form.department] : [])])];

  const save = async (status: Form["status"]) => {
    setError(null);
    setMissing([]);
    if (status === "open" && problems.length) {
      setMissing(problems);
      return;
    }
    if (form.title.trim().length < 2) {
      setMissing(["Job title (at least 2 characters)"]);
      return;
    }
    const typeProblem = pool ? "" : typeSetProblem(form.employment_types);
    const qProblems = questionProblems(form.questions);
    if (typeProblem || qProblems.length) {
      setMissing([...(typeProblem ? [typeProblem] : []), ...qProblems]);
      return;
    }
    setBusy(true);
    try {
      const body = payload(form, status, isNew, pool);
      const r = isNew
        ? await api<{ job: AdminJob }>("/api/admin/jobs", { method: "POST", json: body })
        : await api<{ job: AdminJob }>(`/api/admin/jobs/${id}`, { method: "PATCH", json: body });
      setDirty(false);
      setForm(toForm(r.job));
      toast.success(status === "open" ? "Job saved and opened" : status === "closed" ? "Job saved and closed" : "Saved");
      if (isNew) {
        history.replaceState(null, "", `/admin/jobs/${r.job.id}`);
        window.dispatchEvent(new Event("app:navigate"));
      } else existing.reload();
    } catch (e) {
      const x = e as ApiError;
      if (x.code === "INCOMPLETE") setMissing((x.extra.missing as string[]) || []);
      else setError(x);
    } finally {
      setBusy(false);
    }
  };

  const duplicate = async () => {
    if (dirty && !confirm("You have unsaved changes. Copy the last saved version?")) return;
    try {
      const r = await api<{ job: AdminJob }>(`/api/admin/jobs/${id}/duplicate`, { method: "POST" });
      toast.success("Job copied to a new draft");
      setDirty(false);
      navigate(`/admin/jobs/${r.job.id}`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const back = () => {
    if (dirty && !confirm("Leave without saving your changes?")) return;
    navigate("/admin/jobs");
  };

  const publicUrl = job ? `${location.origin}/${job.slug === "talent-pool" ? "talent-pool/apply" : job.slug}` : "";
  const status = job?.status || "draft";
  const matches = existing.data?.talent_pool_matches || 0;

  return (
    <div className="pb-24">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" className="-ml-2" onClick={back}>
          <ArrowLeft /> Jobs
        </Button>
        <h1 className="text-xl font-semibold tracking-tight">{isNew ? "Add job" : pool ? "Talent pool" : "Edit job"}</h1>
        {!isNew && <Pill tone={status === "open" ? "green" : "grey"}>{JOB_STATUS_LABELS[status]}</Pill>}
        {job?.past_closing && status === "open" && <Pill tone="amber">Past closing date</Pill>}
        <div className="ml-auto flex gap-2">
          {job && status !== "draft" && (
            <Button variant="outline" size="sm" asChild>
              <a href={publicUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink /> View public page
              </a>
            </Button>
          )}
          {job && !pool && (
            <Button variant="outline" size="sm" onClick={duplicate}>
              <Copy /> Copy job
            </Button>
          )}
        </div>
      </div>

      {matches > 0 && (
        <a
          href={`/admin/applications?job=talent-pool`}
          onClick={(e) => {
            e.preventDefault();
            navigate("/admin/applications?job=talent-pool");
          }}
          className="mb-4 flex items-center gap-2 rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand hover:underline"
        >
          <Users className="size-4" />
          View {matches} talent pool {matches === 1 ? "candidate" : "candidates"} interested in {form.department} →
        </a>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-5">
          {!pool && (
            <section className="space-y-4 rounded-xl border p-4">
              <h2 className="text-sm font-semibold">Job details</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Department">
                  <select className={selectClass} value={form.department} onChange={(e) => set("department", e.target.value)}>
                    <option value="">No department</option>
                    {departments.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Location">
                  <Input value={form.location} maxLength={200} onChange={(e) => set("location", e.target.value)} />
                </Field>
                <Field label="HOD for this job" hint="Gets a hidden copy of the emails sent to this job's candidates.">
                  <select className={selectClass} value={form.hod_staff_id} onChange={(e) => set("hod_staff_id", e.target.value)}>
                    <option value="">No HOD</option>
                    {(team.data?.staff || [])
                      .filter((p) => p.active && (p.role === "hod" || p.role === "admin" || p.id === form.hod_staff_id))
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.role === "hod" ? "HOD" : "Admin / HR"})
                        </option>
                      ))}
                  </select>
                </Field>
                <Field label="Employment type" hint="You can select more than one type, such as full-time and part-time. Create a separate job for internships." group>
                  <div className="flex flex-wrap gap-x-4 gap-y-2 pt-1">
                    {TYPE_LIST.map((t) => (
                      <label key={t} className="flex items-center gap-1.5 text-sm">
                        <input
                          type="checkbox"
                          className="size-4 accent-primary"
                          checked={form.employment_types.includes(t)}
                          onChange={(e) =>
                            set(
                              "employment_types",
                              e.target.checked
                                ? t === "internship"
                                  ? ["internship"]
                                  : [...form.employment_types.filter((x) => x !== "internship"), t]
                                : form.employment_types.filter((x) => x !== t),
                            )
                          }
                        />
                        {EMPLOYMENT_LABELS[t].en}
                      </label>
                    ))}
                  </div>
                </Field>
                <Field label="Work arrangement">
                  <select className={selectClass} value={form.work_arrangement} onChange={(e) => set("work_arrangement", e.target.value as Form["work_arrangement"])}>
                    {Object.entries(ARRANGEMENTS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Closing date" hint="The job closes automatically after this date. Leave it blank to keep the job open.">
                  <Input type="date" value={form.closing_date} onChange={(e) => set("closing_date", e.target.value)} />
                </Field>
                <Field
                  label="Job URL code"
                  hint={
                    job && job.status !== "draft" && form.slug !== job.slug ? (
                      <span className="text-warning">Changing the code will break the old link (/{job.slug}).</span>
                    ) : (
                      `${window.location.host}/${form.slug || "(auto-generated)"}`
                    )
                  }
                >
                  <Input
                    value={form.slug}
                    maxLength={60}
                    placeholder="Leave blank to use the English job title"
                    onChange={(e) => set("slug", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))}
                  />
                </Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <Field label={`Minimum monthly salary (${BRAND.currency})`}>
                  <Input type="number" min={0} inputMode="numeric" value={form.salary_min} onChange={(e) => set("salary_min", e.target.value)} />
                </Field>
                <Field label={`Maximum monthly salary (${BRAND.currency})`}>
                  <Input type="number" min={0} inputMode="numeric" value={form.salary_max} onChange={(e) => set("salary_max", e.target.value)} />
                </Field>
                <label className="flex h-8 items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4 accent-primary" checked={form.show_salary} onChange={(e) => set("show_salary", e.target.checked)} />
                  Show salary on the public page
                </label>
              </div>
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="size-4 accent-primary" checked={form.pinned} onChange={(e) => set("pinned", e.target.checked)} />
                  Pin this job and mark it as urgent
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={form.use_default_benefits}
                    onChange={(e) => set("use_default_benefits", e.target.checked)}
                  />
                  Use company benefits from Settings
                </label>
              </div>
            </section>
          )}

          <section className="space-y-4 rounded-xl border p-4">
            <div className="flex items-center gap-3">
              <h2 className="text-sm font-semibold">Job content</h2>
              <div role="tablist" className="ml-auto flex gap-1 rounded-lg bg-muted p-0.5">
                {(["zh", "en"] as Lang[]).map((l) => (
                  <button
                    key={l}
                    type="button"
                    role="tab"
                    aria-selected={tab === l}
                    onClick={() => {
                      setTab(l);
                      setPreviewLang(l);
                    }}
                    className={cn("rounded-md px-3 py-1 text-xs font-medium", tab === l ? "bg-background shadow-sm" : "text-muted-foreground")}
                  >
                    {l === "zh" ? "Main version (required)" : "English page (optional)"}
                  </button>
                ))}
              </div>
            </div>
            {!pool && (
              <JdHelperButtons
                configured={Boolean(ai.data?.configured)}
                defaults={{ title: form.title, department: form.department, employment_types: form.employment_types }}
                useDefaultBenefits={form.use_default_benefits}
                onApply={(r, choice) => {
                  const next = applyJd(form, r, choice);
                  setForm((f) => (f ? { ...f, title: next.title, title_en: next.title_en, content: next.content } : f));
                  setDirty(true);
                  if (next.dropped)
                    toast.warning(`${next.dropped} item${next.dropped > 1 ? "s were" : " was"} left out: each section holds up to ${MAX_ITEMS} items.`);
                }}
              />
            )}
            <p className="text-xs text-muted-foreground">
              {tab === "zh"
                ? "Shown on the Chinese careers page, and on the English page wherever the English version is blank. You can write it in English or Chinese."
                : "Only for the English careers page. Leave a field blank to show the main version there."}
            </p>
            <Field label={tab === "zh" ? "Job title" : "Job title (English)"}>
              <Input
                value={tab === "zh" ? form.title : form.title_en}
                maxLength={120}
                lang={tab === "en" ? "en" : "zh-Hans"}
                onChange={(e) => set(tab === "zh" ? "title" : "title_en", e.target.value)}
                className={cn(missing.some((m) => m.startsWith("Job title")) && tab === "zh" && "border-destructive")}
              />
            </Field>
            <Field label={pool ? "Description" : "Job summary"} hint="Describe the role in 1–3 sentences.">
              <Textarea
                rows={3}
                maxLength={600}
                value={form.content.summary[tab]}
                lang={tab === "en" ? "en" : "zh-Hans"}
                onChange={(e) => {
                  const v = e.target.value;
                  setContent((c) => ({ ...c, summary: { ...c.summary, [tab]: v } }));
                }}
                className={cn(missing.some((m) => m.startsWith("Job summary")) && tab === "zh" && "border-destructive")}
              />
            </Field>
            {!pool &&
              LIST_SECTIONS.filter((s) => s !== "benefits" || !form.use_default_benefits).map((s) => (
                <Field
                  key={s}
                  group
                  label={
                    <>
                      {SECTION_LABELS[s].label}
                      {SECTION_LABELS[s].hint && <span className="ml-1 font-normal text-muted-foreground">({SECTION_LABELS[s].hint})</span>}
                      {missing.some((m) => m.startsWith(SECTION_LABELS[s].label)) && tab === "zh" && <span className="ml-2 text-destructive">At least 1 item</span>}
                    </>
                  }
                >
                  <ListEditor
                    key={`${s}-${tab}`}
                    lang={tab}
                    items={form.content[s][tab]}
                    onChange={(items) => setContent((c) => ({ ...c, [s]: { ...c[s], [tab]: items } }))}
                  />
                </Field>
              ))}
            {!pool && form.use_default_benefits && (
              <p className="text-xs text-muted-foreground">
                Company benefits ({defaults[tab].length} items). To enter benefits for this job, clear the company benefits checkbox above.
              </p>
            )}
          </section>

          <QuestionEditor questions={form.questions} onChange={(q) => set("questions", q)} hasApplications={!isNew} />
        </div>

        <aside className="min-w-0 lg:sticky lg:top-20">
          <div className="rounded-xl border">
            <div className="flex items-center gap-2 border-b px-4 py-2.5">
              <span className="text-sm font-semibold">Candidate preview</span>
              <div className="ml-auto flex gap-1 rounded-lg bg-muted p-0.5">
                {(["zh", "en"] as Lang[]).map((l) => (
                  <button
                    key={l}
                    type="button"
                    aria-pressed={previewLang === l}
                    onClick={() => setPreviewLang(l)}
                    className={cn("rounded-md px-2.5 py-0.5 text-xs font-medium", previewLang === l ? "bg-background shadow-sm" : "text-muted-foreground")}
                  >
                    {l === "zh" ? "Chinese" : "English"}
                  </button>
                ))}
              </div>
            </div>
            <div className="max-h-[calc(100vh-11rem)] overflow-y-auto p-5">
              {previewLang === "en" && preview?.fell_back && (
                <Notice tone="warning" className="mb-4">Some sections will appear in Chinese because the English fields are blank.</Notice>
              )}
              {preview && <JobView job={preview} lang={previewLang} headingLevel={2} />}
            </div>
          </div>
        </aside>
      </div>

      <div className="fixed inset-x-0 bottom-14 z-20 border-t bg-background/95 md:bottom-0">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-3">
          <div className="mr-auto min-w-0 text-sm">
            {missing.length > 0 ? (
              <span className="text-destructive">Please complete: {missing.join(", ")}</span>
            ) : error ? (
              <span className="text-destructive">{error.message}</span>
            ) : dirty ? (
              <span className="text-muted-foreground">Unsaved changes</span>
            ) : null}
          </div>
          {status === "open" ? (
            <>
              <Button variant="outline" disabled={busy} onClick={() => save("closed")}>
                Close job
              </Button>
              <Button disabled={busy} onClick={() => save("open")}>
                Save
              </Button>
            </>
          ) : (
            <>
              {(!pool || status === "closed") && (
                <Button variant="outline" disabled={busy} onClick={() => save(isNew ? "draft" : status)}>
                  {status === "closed" ? "Save and keep closed" : "Save draft"}
                </Button>
              )}
              <Button disabled={busy} onClick={() => save("open")}>
                Save and open
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
