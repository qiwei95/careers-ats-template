// The v2 parts of the application form: track choice, about you, current situation (by job type),
// the job's own questions, why us, and how they heard of us.

import { useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  AFTER_INTERN,
  AGE_RANGES,
  EMPLOYMENT_STATUS,
  HEARD_FROM,
  PT_DAYS,
  PT_SLOTS,
  START_WHEN,
  STATES,
  WHY_MIN,
  YES_NO,
  pick,
  sectionsFor,
  trackChoices,
  trackLabel,
  type EmploymentType,
  type Option,
  type Question,
} from "../../shared/form";
import type { Lang } from "../../shared/jobs";
import { BRAND } from "../../shared/brand";

export const formCopy = {
  zh: {
    sectionAbout: "基本资料",
    sectionResume: "简历",
    sectionPortfolio: "作品集（选填）",
    sectionNow: "你现在的状况",
    sectionJob: "这个岗位的问题",
    sectionWhy: `为什么想加入 ${BRAND.shortName}？`,
    sectionLast: "最后",
    track: "你想申请哪一种？",
    preferred: "怎么称呼你",
    preferredHint: "例如 Alex",
    age: "年龄范围",
    state: "住在哪一州",
    area: "哪一区",
    areaHint: "例如 Cheras、Puchong",
    pick: "请选择",
    employment: "目前工作状态",
    startWhen: "最快几时可以上班",
    startWhenPt: "最快几时可以开始",
    salaryMonthly: `期望薪水（${BRAND.currency} / 月）`,
    salaryHourly: `期望薪水（${BRAND.currency} / 小时）`,
    ptDays: "每周可以做几天",
    ptSlots: "方便的时段",
    multi: "可以选多个",
    school: "学校名称",
    course: "科系 / 课程",
    internStart: "实习开始日期",
    internEnd: "实习结束日期",
    afterIntern: "实习完的打算",
    whyHint: "越详细越好。你看到我们哪一点？你想在这里学到 / 做到什么？",
    whyCount: (n: number) => (n >= WHY_MIN ? `${n} 字` : `${n} / 至少 ${WHY_MIN} 字`),
    heard: "你怎么知道我们",
    referredBy: "推荐你的朋友叫什么名字",
    contactHint: "我们会看完每一份申请；入选的话，HR 会用 WhatsApp 联系你。",
    needPick: "请完成标红的选项。",
    whyShort: `「为什么想加入 ${BRAND.shortName}」请写至少 ${WHY_MIN} 个字。`,
  },
  en: {
    sectionAbout: "About you",
    sectionResume: "Resume",
    sectionPortfolio: "Portfolio (optional)",
    sectionNow: "Where you are now",
    sectionJob: "Questions for this role",
    sectionWhy: `Why do you want to join ${BRAND.shortName}?`,
    sectionLast: "Last few things",
    track: "Which are you applying for?",
    preferred: "What should we call you?",
    preferredHint: "e.g. Alex",
    age: "Age range",
    state: "State you live in",
    area: "Area",
    areaHint: "e.g. Cheras, Puchong",
    pick: "Please choose",
    employment: "Current work status",
    startWhen: "When can you start?",
    startWhenPt: "When can you start?",
    salaryMonthly: `Expected salary (${BRAND.currency} / month)`,
    salaryHourly: `Expected rate (${BRAND.currency} / hour)`,
    ptDays: "Days per week you can work",
    ptSlots: "Times that suit you",
    multi: "Choose any",
    school: "School / university",
    course: "Course / major",
    internStart: "Internship start date",
    internEnd: "Internship end date",
    afterIntern: "After the internship, you plan to…",
    whyHint: "The more detail the better. What drew you to us? What do you want to learn or achieve here?",
    whyCount: (n: number) => (n >= WHY_MIN ? `${n} characters` : `${n} / at least ${WHY_MIN} characters`),
    heard: "How did you hear about us?",
    referredBy: "Your friend's name",
    contactHint: "We read every application. If you're shortlisted, HR will contact you on WhatsApp.",
    needPick: "Please complete the highlighted choices.",
    whyShort: `Please write at least ${WHY_MIN} characters about why you want to join ${BRAND.shortName}.`,
  },
};

const inputCls = "h-11 bg-white text-base md:text-sm";
const labelCls = "flex flex-col gap-1.5 text-sm font-medium";
const selectCls =
  "h-11 w-full rounded-lg border border-input bg-white px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm";
const invalid = "border-destructive bg-destructive/5";

export function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="space-y-4 border-t border-careers-line pt-5 first:border-t-0 first:pt-0">
      <h2 className="flex items-center gap-2.5 text-base font-bold text-careers-navy">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-careers-navy text-sm text-white">{n}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Select({ name, options, lang, required, bad, label, defaultValue = "" }: {
  name: string; options: Option[]; lang: Lang; required?: boolean; bad: boolean; label: ReactNode; defaultValue?: string;
}) {
  return (
    <label className={labelCls} data-field={name.replace(/^d_/, "")}>
      {label}
      <select name={name} required={required} defaultValue={defaultValue} className={cn(selectCls, bad && invalid)}>
        <option value="" disabled>
          {formCopy[lang].pick}
        </option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l[lang]}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Pill-style radio or checkbox group. */
function Choices({ name, field, options, type, lang, legend, hint, bad, required, onChange }: {
  name: string; field: string; options: { value: string; label: string }[]; type: "radio" | "checkbox"; lang: Lang;
  legend: ReactNode; hint?: string; bad: boolean; required?: boolean; onChange?: (values: string[]) => void;
}) {
  return (
    <fieldset data-field={field} className={cn("space-y-2 rounded-lg", bad && "bg-destructive/5 p-2 ring-1 ring-destructive")}>
      <legend className="float-left mb-2 w-full text-sm font-medium">
        {legend}
        {hint && <span className="font-normal text-muted-foreground"> · {hint}</span>}
      </legend>
      <div className="clear-both flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-careers-line bg-white px-3.5 py-2 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:checked]:text-brand has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50"
          >
            <input
              type={type}
              name={name}
              value={o.value}
              required={type === "radio" ? required : undefined}
              className="size-4 accent-[#0f75bc]"
              onChange={(e) => {
                if (!onChange) return;
                const form = e.currentTarget.form;
                onChange(form ? [...form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]:checked`)].map((x) => x.value) : []);
              }}
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const opts = (list: Option[], lang: Lang) => list.map(([value, l]) => ({ value, label: l[lang] }));
const Opt = ({ lang }: { lang: Lang }) => (
  <span className="font-normal text-muted-foreground">{lang === "en" ? " (optional)" : "（选填）"}</span>
);

export function TrackChoice({ types, lang, bad, onChange }: { types: EmploymentType[]; lang: Lang; bad: (k: string) => boolean; onChange: (t: string) => void }) {
  const choices = trackChoices(types);
  if (!choices.length) return null;
  return (
    <Choices
      name="d_track"
      field="track"
      type="radio"
      required
      lang={lang}
      legend={formCopy[lang].track}
      bad={bad("track")}
      options={choices.map((c) => ({ value: c, label: trackLabel(c, lang) }))}
      onChange={(v) => onChange(v[0] || "")}
    />
  );
}

export function AboutFields({ lang, bad }: { lang: Lang; bad: (k: string) => boolean }) {
  const c = formCopy[lang];
  return (
    <>
      <label className={labelCls}>
        <span>
          {c.preferred}
          <Opt lang={lang} />
        </span>
        <Input name="d_preferred_name" maxLength={60} placeholder={c.preferredHint} className={inputCls} />
      </label>
      <Select name="d_age_range" options={AGE_RANGES} lang={lang} required bad={bad("age_range")} label={c.age} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Select name="d_state" options={STATES} lang={lang} required bad={bad("state")} label={c.state} />
        <label className={labelCls} data-field="area">
          {c.area}
          <Input name="d_area" required maxLength={80} placeholder={c.areaHint} className={cn(inputCls, bad("area") && invalid)} />
        </label>
      </div>
    </>
  );
}

export function SituationFields({ types, track, lang, bad }: { types: EmploymentType[]; track: string; lang: Lang; bad: (k: string) => boolean }) {
  const c = formCopy[lang];
  const sec = sectionsFor(types, track);
  if (!sec.work && !sec.intern) return null;
  if (sec.intern)
    return (
      <>
        <label className={labelCls} data-field="school">
          {c.school}
          <Input name="d_school" required maxLength={160} className={cn(inputCls, bad("school") && invalid)} />
        </label>
        <label className={labelCls} data-field="course">
          {c.course}
          <Input name="d_course" required maxLength={160} className={cn(inputCls, bad("course") && invalid)} />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={labelCls} data-field="intern_start">
            {c.internStart}
            <Input name="d_intern_start" type="date" required className={cn(inputCls, bad("intern_start") && invalid)} />
          </label>
          <label className={labelCls} data-field="intern_end">
            {c.internEnd}
            <Input name="d_intern_end" type="date" required className={cn(inputCls, bad("intern_end") && invalid)} />
          </label>
        </div>
        <Choices name="d_after_intern" field="after_intern" type="radio" required lang={lang} legend={c.afterIntern} bad={bad("after_intern")} options={opts(AFTER_INTERN, lang)} />
      </>
    );
  return (
    <>
      <Choices name="d_employment_status" field="employment_status" type="radio" required lang={lang} legend={c.employment} bad={bad("employment_status")} options={opts(EMPLOYMENT_STATUS, lang)} />
      <Choices
        name="d_start_when"
        field="start_when"
        type="radio"
        required
        lang={lang}
        legend={sec.monthly ? c.startWhen : c.startWhenPt}
        bad={bad("start_when")}
        options={opts(START_WHEN, lang)}
      />
      {sec.partTime && (
        <>
          <Choices name="d_pt_days" field="pt_days" type="radio" required lang={lang} legend={c.ptDays} bad={bad("pt_days")} options={opts(PT_DAYS, lang)} />
          <Choices name="d_pt_slots" field="pt_slots" type="checkbox" lang={lang} legend={c.ptSlots} hint={c.multi} bad={bad("pt_slots")} options={opts(PT_SLOTS, lang)} />
        </>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {sec.monthly && (
          <label className={labelCls} data-field="salary_monthly">
            <span>
              {c.salaryMonthly}
              <Opt lang={lang} />
            </span>
            <Input name="d_salary_monthly" type="number" inputMode="numeric" min={0} max={100000} step={50} className={cn(inputCls, bad("salary_monthly") && invalid)} />
          </label>
        )}
        {sec.partTime && (
          <label className={labelCls} data-field="salary_hourly">
            <span>
              {c.salaryHourly}
              <Opt lang={lang} />
            </span>
            <Input name="d_salary_hourly" type="number" inputMode="numeric" min={0} max={2000} step={1} className={cn(inputCls, bad("salary_hourly") && invalid)} />
          </label>
        )}
      </div>
    </>
  );
}

export function QuestionFields({ questions, lang, bad }: { questions: Question[]; lang: Lang; bad: (k: string) => boolean }) {
  const c = formCopy[lang];
  return (
    <>
      {questions.map((q) => {
        const label = (
          <>
            {pick(q.label, lang)}
            {!q.required && <Opt lang={lang} />}
          </>
        );
        const name = `q_${q.id}`;
        if (q.type === "short")
          return (
            <label key={q.id} className={labelCls} data-field={name}>
              {label}
              <Input name={name} required={q.required} maxLength={300} className={cn(inputCls, bad(name) && invalid)} />
            </label>
          );
        if (q.type === "long")
          return (
            <label key={q.id} className={labelCls} data-field={name}>
              {label}
              <Textarea name={name} required={q.required} rows={4} maxLength={3000} className={cn("bg-white text-base md:text-sm", bad(name) && invalid)} />
            </label>
          );
        const list = q.type === "yes_no" ? YES_NO : q.options;
        return (
          <Choices
            key={q.id}
            name={name}
            field={name}
            type={q.type === "multi" ? "checkbox" : "radio"}
            required={q.required}
            lang={lang}
            legend={label}
            hint={q.type === "multi" ? c.multi : undefined}
            bad={bad(name)}
            // The Chinese text is the stored value, so answers read the same in the admin.
            options={list.map((o) => ({ value: pick(o, "zh"), label: pick(o, lang) }))}
          />
        );
      })}
    </>
  );
}

export function WhyField({ lang, bad }: { lang: Lang; bad: boolean }) {
  const c = formCopy[lang];
  const [n, setN] = useState(0);
  return (
    <label className={labelCls} data-field="why_join">
      <span className="font-normal text-muted-foreground">{c.whyHint}</span>
      <Textarea
        name="d_why_join"
        required
        minLength={WHY_MIN}
        maxLength={3000}
        rows={5}
        onChange={(e) => setN([...e.target.value.trim()].length)}
        className={cn("bg-white text-base md:text-sm", bad && invalid)}
      />
      <span className={cn("text-right text-xs font-normal", n >= WHY_MIN ? "text-muted-foreground" : "text-careers-muted")} aria-live="polite">
        {c.whyCount(n)}
      </span>
    </label>
  );
}

export function HeardFields({ lang, bad }: { lang: Lang; bad: (k: string) => boolean }) {
  const c = formCopy[lang];
  const [friend, setFriend] = useState(false);
  return (
    <>
      <Choices
        name="d_heard_from"
        field="heard_from"
        type="checkbox"
        lang={lang}
        legend={c.heard}
        hint={c.multi}
        bad={bad("heard_from")}
        options={opts(HEARD_FROM, lang)}
        onChange={(v) => setFriend(v.includes("friend"))}
      />
      {friend && (
        <label className={labelCls}>
          <span>
            {c.referredBy}
            <Opt lang={lang} />
          </span>
          <Input name="d_referred_by" maxLength={120} className={inputCls} />
        </label>
      )}
    </>
  );
}

const ARRAY_FIELDS = new Set(["heard_from", "pt_slots"]);

/** Pulls the d_* and q_* fields out of the form into the two JSON payloads the server expects. */
export function collectExtras(form: FormData, questions: Question[]) {
  const details: Record<string, unknown> = {};
  const answers: Record<string, unknown> = {};
  for (const key of [...new Set(form.keys())]) {
    if (key.startsWith("d_")) {
      const k = key.slice(2);
      details[k] = ARRAY_FIELDS.has(k) ? form.getAll(key).map(String) : String(form.get(key) ?? "");
      form.delete(key);
    } else if (key.startsWith("q_")) {
      const id = key.slice(2);
      const q = questions.find((x) => x.id === id);
      answers[id] = q?.type === "multi" ? form.getAll(key).map(String) : String(form.get(key) ?? "");
      form.delete(key);
    }
  }
  return { details, answers };
}

/** Choices the browser can't enforce on its own (checkbox groups, the why length). */
export function missingChoices(details: Record<string, unknown>, answers: Record<string, unknown>, questions: Question[], types: EmploymentType[]) {
  const out: string[] = [];
  if (!(details.heard_from as string[] | undefined)?.length) out.push("heard_from");
  const sec = sectionsFor(types, String(details.track || ""));
  if (sec.partTime && !(details.pt_slots as string[] | undefined)?.length) out.push("pt_slots");
  for (const q of questions)
    if (q.required && q.type === "multi" && !(answers[q.id] as string[] | undefined)?.length) out.push(`q_${q.id}`);
  return out;
}
