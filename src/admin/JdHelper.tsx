// "Paste full JD" and "Draft with AI" in the job editor. Shows the AI result as a preview;
// HR ticks what to use, then it goes into the form (not saved until HR presses Save).

import { useState } from "react";
import { Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { api } from "../api";
import { LIST_SECTIONS, type Lang } from "../../shared/jobs";
import { applyJd, type ApplyChoice, type JdResult, type Part } from "../../shared/jdApply";

export { applyJd };
import type { EmploymentType } from "../../shared/form";
import { ErrorText, Field } from "./ui";

const PART_LABELS: Record<Part, string> = {
  title: "Job title",
  summary: "Job summary",
  responsibilities: "Responsibilities",
  requirements: "Requirements",
  nice_to_have: "Nice to have",
  benefits: "Benefits",
};
const HINT_LABELS: Record<keyof JdResult["hints"], string> = {
  salary: "Salary",
  location: "Location",
  closing_date: "Closing date",
  employment_type: "Employment type",
  how_to_apply: "How to apply",
};

function hasPart(r: JdResult, part: Part, lang: Lang) {
  if (part === "title") return Boolean(r.title[lang]);
  if (part === "summary") return Boolean(r.content.summary[lang]);
  return r.content[part][lang].length > 0;
}

export function JdHelperButtons({
  configured,
  defaults,
  useDefaultBenefits,
  onApply,
}: {
  configured: boolean;
  defaults: { title: string; department: string; employment_types: EmploymentType[] };
  useDefaultBenefits: boolean;
  onApply: (r: JdResult, c: ApplyChoice) => void;
}) {
  const [open, setOpen] = useState<null | "split" | "draft">(null);
  if (!configured)
    return (
      <p className="text-xs text-muted-foreground">
        <Sparkles className="mr-1 inline size-3.5" />
        AI help (paste a full JD or draft one) appears here once an admin adds the AI key in Settings.
      </p>
    );
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen("split")}>
          <Sparkles /> Paste full JD
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen("draft")}>
          <Sparkles /> Draft with AI
        </Button>
      </div>
      {open && (
        <JdDialog
          mode={open}
          defaults={defaults}
          useDefaultBenefits={useDefaultBenefits}
          onClose={() => setOpen(null)}
          onApply={(r, c) => {
            onApply(r, c);
            setOpen(null);
          }}
        />
      )}
    </>
  );
}

function JdDialog({
  mode,
  defaults,
  useDefaultBenefits,
  onClose,
  onApply,
}: {
  mode: "split" | "draft";
  defaults: { title: string; department: string; employment_types: EmploymentType[] };
  useDefaultBenefits: boolean;
  onClose: () => void;
  onApply: (r: JdResult, c: ApplyChoice) => void;
}) {
  const [text, setText] = useState("");
  const [translate, setTranslate] = useState(true);
  const [title, setTitle] = useState(defaults.title);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [result, setResult] = useState<JdResult | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [listMode, setListMode] = useState<"append" | "replace">("append");

  const parts: Part[] = ["title", "summary", ...LIST_SECTIONS.filter((s) => s !== "benefits" || !useDefaultBenefits)];

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const r =
        mode === "split"
          ? await api<JdResult>("/api/admin/jobs/ai/split", { method: "POST", json: { text, translate } })
          : await api<JdResult>("/api/admin/jobs/ai/draft", {
              method: "POST",
              json: { title, department: defaults.department.slice(0, 80), employment_types: defaults.employment_types, notes },
            });
      setResult(r);
      // Tick everything the AI filled; leave the title alone if the editor already has one.
      const all = new Set<string>();
      for (const p of parts) for (const l of ["zh", "en"] as Lang[]) if (hasPart(r, p, l) && !(p === "title" && defaults.title)) all.add(`${p}:${l}`);
      setPicked(all);
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (k: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const apply = () => {
    if (!result) return;
    onApply(result, {
      mode: listMode,
      parts: [...picked].map((k) => {
        const [part, lang] = k.split(":") as [Part, Lang];
        return { part, lang };
      }),
    });
    toast.success("Added to the form. Check it, then save.");
  };

  const hints = result ? (Object.keys(HINT_LABELS) as (keyof JdResult["hints"])[]).filter((k) => result.hints[k]) : [];

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{mode === "split" ? "Paste a full job description" : "Draft a job description with AI"}</DialogTitle>
          <DialogDescription>
            {mode === "split"
              ? "The AI sorts the text into the job's sections, keeping your wording. Nothing is saved until you press Save."
              : "The AI writes a first draft from the title and your notes. Check every line before you open the job."}
          </DialogDescription>
        </DialogHeader>

        {!result ? (
          <div className="space-y-3">
            {mode === "split" ? (
              <>
                <Field label="Job description" hint="Paste the whole JD: Chinese, English or both. Up to 20,000 characters.">
                  <Textarea rows={12} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste here…" />
                </Field>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={translate} onChange={(e) => setTranslate(e.target.checked)} className="size-4" />
                  Also fill the other language (AI translation)
                </label>
              </>
            ) : (
              <>
                <Field label="Job title">
                  <Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
                </Field>
                <Field label="Notes for the AI" hint="Key duties, must-haves, anything special. A few lines is enough. Don't put salary here.">
                  <Textarea rows={6} maxLength={3000} value={notes} onChange={(e) => setNotes(e.target.value)} />
                </Field>
                <p className="text-xs text-muted-foreground">
                  Department and job type come from the form{defaults.department ? ` (${defaults.department})` : ""}. The draft is written in Chinese and English.
                </p>
              </>
            )}
            {error && <ErrorText error={error} />}
          </div>
        ) : (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="text-muted-foreground">Tick what to use.</span>
              <label className="flex items-center gap-1.5">
                <input type="radio" name="jd-mode" checked={listMode === "append"} onChange={() => setListMode("append")} />
                Add to existing items
              </label>
              <label className="flex items-center gap-1.5">
                <input type="radio" name="jd-mode" checked={listMode === "replace"} onChange={() => setListMode("replace")} />
                Replace existing items
              </label>
            </div>
            {parts.map((p) => {
              const langs = (["zh", "en"] as Lang[]).filter((l) => hasPart(result, p, l));
              if (!langs.length) return null;
              return (
                <div key={p} className="rounded-lg border p-3">
                  <p className="mb-2 font-medium">{PART_LABELS[p]}</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {langs.map((l) => {
                      const k = `${p}:${l}`;
                      const v = p === "title" ? result.title[l] : p === "summary" ? result.content.summary[l] : result.content[p][l];
                      return (
                        <label key={k} className={cn("flex gap-2 rounded-md p-2", picked.has(k) ? "bg-brand-soft" : "bg-muted/50")}>
                          <input type="checkbox" checked={picked.has(k)} onChange={() => toggle(k)} className="mt-0.5 size-4 shrink-0" />
                          <span lang={l === "zh" ? "zh-Hans" : "en"} className="min-w-0">
                            <span className="text-xs text-muted-foreground">{l === "zh" ? "Chinese" : "English"}</span>
                            {Array.isArray(v) ? (
                              <ul className="list-disc space-y-0.5 pl-4">
                                {v.map((x, i) => (
                                  <li key={i}>{x}</li>
                                ))}
                              </ul>
                            ) : (
                              <span className="block">{v}</span>
                            )}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {hints.length > 0 && (
              <div className="rounded-lg border border-warning-line bg-warning-soft p-3 text-xs">
                <p className="mb-1 font-medium">Also found in the text (fill these fields yourself if needed):</p>
                <ul className="space-y-0.5">
                  {hints.map((k) => (
                    <li key={k}>
                      <span className="font-medium">{HINT_LABELS[k]}:</span> {result.hints[k]}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {result.unplaced.length > 0 && (
              <div className="rounded-lg border p-3 text-xs">
                <p className="mb-1 font-medium">Not placed in any section (copy them in yourself if you need them):</p>
                <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                  {result.unplaced.map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          {!result ? (
            <>
              <Button variant="ghost" onClick={onClose} disabled={busy}>
                Cancel
              </Button>
              <Button onClick={run} disabled={busy || (mode === "split" ? text.trim().length < 30 : title.trim().length < 2)}>
                <Sparkles /> {busy ? "Working… (up to a minute)" : mode === "split" ? "Sort into sections" : "Write draft"}
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={() => setResult(null)}>
                Back
              </Button>
              <Button onClick={apply} disabled={!picked.size}>
                Use {picked.size} selected
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
