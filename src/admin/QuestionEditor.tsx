// Editor for a job's own application questions (up to 3), with quick templates.

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  MAX_OPTIONS,
  MAX_QUESTIONS,
  QUESTION_TEMPLATES,
  QUESTION_TYPES,
  QUESTION_TYPE_LABELS,
  type Question,
  type QuestionType,
} from "../../shared/form";
import { selectClass } from "./ui";

function newId(existing: Question[]) {
  let n = existing.length + 1;
  while (existing.some((q) => q.id === `q${n}`)) n++;
  return `q${n}`;
}

export function QuestionEditor({ questions, onChange, hasApplications }: { questions: Question[]; onChange: (q: Question[]) => void; hasApplications: boolean }) {
  const full = questions.length >= MAX_QUESTIONS;
  const update = (i: number, patch: Partial<Question>) => onChange(questions.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const move = (i: number, d: -1 | 1) => {
    const next = [...questions];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  const add = (q: Omit<Question, "id">) => onChange([...questions, { ...q, id: newId(questions), options: q.options.map((o) => ({ ...o })) }]);

  return (
    <section className="space-y-4 rounded-xl border p-4">
      <div>
        <h2 className="text-sm font-semibold">Application questions</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Add up to {MAX_QUESTIONS} extra questions for this job, or leave this section blank.
          {hasApplications && " Existing applications keep their original questions and answers."}
        </p>
      </div>

      {questions.map((q, i) => {
        const choice = q.type === "single" || q.type === "multi";
        return (
          <div key={q.id} className="space-y-3 rounded-lg border bg-muted/30 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold whitespace-nowrap text-muted-foreground">Question {i + 1}</span>
              <select
                className={`${selectClass} ml-auto h-8 w-auto`}
                aria-label="Question type"
                value={q.type}
                onChange={(e) => {
                  const type = e.target.value as QuestionType;
                  const needs = type === "single" || type === "multi";
                  update(i, { type, options: needs ? (q.options.length >= 2 ? q.options : [{ zh: "", en: "" }, { zh: "", en: "" }]) : [] });
                }}
              >
                {QUESTION_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {QUESTION_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1.5 text-xs whitespace-nowrap">
                <input type="checkbox" className="size-4 accent-primary" checked={q.required} onChange={(e) => update(i, { required: e.target.checked })} />
                Required
              </label>
              <Button type="button" size="icon-sm" variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUp />
              </Button>
              <Button type="button" size="icon-sm" variant="ghost" aria-label="Move down" disabled={i === questions.length - 1} onClick={() => move(i, 1)}>
                <ArrowDown />
              </Button>
              <Button type="button" size="icon-sm" variant="ghost" aria-label="Delete question" onClick={() => onChange(questions.filter((_, j) => j !== i))}>
                <Trash2 />
              </Button>
            </div>
            <Input value={q.label.zh} lang="zh-Hans" maxLength={200} placeholder="Question (Chinese)" onChange={(e) => update(i, { label: { ...q.label, zh: e.target.value } })} />
            <Input value={q.label.en} maxLength={200} lang="en" placeholder="Question (English, optional)" onChange={(e) => update(i, { label: { ...q.label, en: e.target.value } })} />
            {choice && (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">Options (at least 2)</p>
                {q.options.map((o, k) => (
                  <div key={k} className="flex gap-2">
                    <Input
                      value={o.zh}
                      maxLength={80}
                      placeholder={`Option ${k + 1} (Chinese)`}
                      onChange={(e) => update(i, { options: q.options.map((x, j) => (j === k ? { ...x, zh: e.target.value } : x)) })}
                    />
                    <Input
                      value={o.en}
                      maxLength={80}
                      lang="en"
                      placeholder="English"
                      onChange={(e) => update(i, { options: q.options.map((x, j) => (j === k ? { ...x, en: e.target.value } : x)) })}
                    />
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Delete option"
                      className="mt-1"
                      onClick={() => update(i, { options: q.options.filter((_, j) => j !== k) })}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                ))}
                {q.options.length < MAX_OPTIONS && (
                  <Button type="button" size="sm" variant="outline" onClick={() => update(i, { options: [...q.options, { zh: "", en: "" }] })}>
                    <Plus /> Add option
                  </Button>
                )}
              </div>
            )}
          </div>
        );
      })}

      {full ? (
        <p className="text-xs text-muted-foreground">You have reached the limit of {MAX_QUESTIONS} questions.</p>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Add a question from a template</p>
          <div className="flex flex-wrap gap-2">
            {QUESTION_TEMPLATES.map((t) => (
              <Button key={t.name} type="button" size="sm" variant="outline" onClick={() => add(t.question)}>
                <Plus /> {t.name}
              </Button>
            ))}
            <Button type="button" size="sm" variant="ghost" onClick={() => add({ type: "long", required: true, label: { zh: "", en: "" }, options: [] })}>
              <Plus /> Write a question
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

/** Problems that stop the questions from saving cleanly (shown before sending). */
export function questionProblems(questions: Question[]): string[] {
  const out: string[] = [];
  questions.forEach((q, i) => {
    if (!q.label.zh.trim() && !q.label.en.trim()) out.push(`Question ${i + 1} needs question text`);
    if ((q.type === "single" || q.type === "multi") && q.options.filter((o) => o.zh.trim() || o.en.trim()).length < 2)
      out.push(`Question ${i + 1} needs at least 2 options`);
  });
  return out;
}
