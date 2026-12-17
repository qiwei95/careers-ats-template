import { Copy, ExternalLink, Plus, Trash2 } from "lucide-react";
import { api } from "../api";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { navigate } from "../router";
import { EMPLOYMENT_TYPES, JOB_STATUS_LABELS } from "../../shared/labels";
import { Empty, ErrorText, PageHeader, Pill, useLoad } from "./ui";
import type { AdminJob } from "./JobEditor";

const DAY = 86400000;

const publicPath = (j: AdminJob) => (j.kind === "talent_pool" ? "/talent-pool/apply" : `/${j.slug}`);

function openFor(j: AdminJob) {
  if (j.status !== "open" || !j.opened_at) return null;
  const days = Math.max(0, Math.floor((Date.now() - j.opened_at) / DAY));
  return days === 0 ? "Opened today" : `Days open: ${days}`;
}

export function JobsPage() {
  const { data, error, reload } = useLoad<{ jobs: AdminJob[]; public_origin?: string }>("/api/admin/jobs");
  const origin = data?.public_origin || location.origin;
  const remove = async (j: AdminJob) => {
    if (j.application_count) {
      toast.error(`Applications for ${j.title}: ${j.application_count}. Close the job to stop applications. To delete it, move all applications to another job first.`);
      return;
    }
    if (!confirm(`Delete “${j.title}”? This cannot be undone. Its application link will stop working.`)) return;
    try {
      await api(`/api/admin/jobs/${j.id}`, { method: "DELETE" });
      toast.success("Job deleted");
      reload();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const copy = async (j: AdminJob) => {
    const url = `${origin}${publicPath(j)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Job link copied");
    } catch {
      prompt("Copy this job link", url);
    }
  };
  const go = (to: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    navigate(to);
  };
  const jobs = data?.jobs.filter((j) => j.kind === "job") || [];
  const pool = data?.jobs.find((j) => j.kind === "talent_pool");

  return (
    <div>
      <PageHeader
        title="Jobs"
        description={
          <>
            Open jobs appear on the{" "}
            <a className="text-brand hover:underline" href={`${origin}/jobs`} target="_blank" rel="noopener noreferrer">
              careers site
            </a>
            .
          </>
        }
        actions={
          <Button asChild>
            <a href="/admin/jobs/new" onClick={go("/admin/jobs/new")}>
              <Plus /> Add job
            </a>
          </Button>
        }
      />
      <ErrorText error={error} />
      {data && jobs.length === 0 && <Empty title="No jobs yet">Add a job, enter the details and select Save and open.</Empty>}
      {jobs.length > 0 && (
        <ul className="divide-y rounded-xl border">
          {jobs.map((j) => {
            const opened = openFor(j);
            return (
              <li key={j.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                <a href={`/admin/jobs/${j.id}`} onClick={go(`/admin/jobs/${j.id}`)} className="group min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium group-hover:text-brand group-hover:underline">{j.title}</span>
                    <Pill tone={j.status === "open" ? "green" : "grey"}>{JOB_STATUS_LABELS[j.status]}</Pill>
                    {Boolean(j.pinned) && <Pill tone="blue">Pinned</Pill>}
                    {j.past_closing && j.status === "open" && <Pill tone="amber">Past closing date</Pill>}

                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {[j.department, (j.employment_types?.length ? j.employment_types : [j.employment_type]).map((t) => EMPLOYMENT_TYPES[t]).join(" / "), opened, j.closing_date && `Closes ${j.closing_date}`].filter(Boolean).join(" · ")}
                  </p>
                </a>
                <div className="flex flex-wrap items-center gap-2">
                  {!j.title_en && (
                    <Button size="sm" variant="ghost" asChild>
                      <a href={`/admin/jobs/${j.id}?tab=en`} onClick={go(`/admin/jobs/${j.id}?tab=en`)} title="The English careers page shows the main title until you add one">
                        Add English title
                      </a>
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" asChild>
                    <a href={`/admin/applications?job=${j.id}`} onClick={go(`/admin/applications?job=${j.id}`)}>
                      Applications ({j.application_count || 0})
                    </a>
                  </Button>
                  {j.status === "open" && (
                    <Button size="sm" variant="outline" onClick={() => copy(j)}>
                      <Copy /> Copy link
                    </Button>
                  )}
                  {j.status !== "draft" && (
                    <Button size="sm" variant="ghost" asChild>
                      <a href={`${origin}${publicPath(j)}`} target="_blank" rel="noopener noreferrer" aria-label="View public page" title="View public page">
                        <ExternalLink />
                      </a>
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => remove(j)}
                    aria-label={`Delete “${j.title}”`}
                    title={j.application_count ? "Close jobs that still have applications" : "Delete job"}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {pool && (
        <section className="mt-6 flex flex-col gap-3 rounded-xl border border-dashed p-4 sm:flex-row sm:items-center">
          <a href={`/admin/jobs/${pool.id}`} onClick={go(`/admin/jobs/${pool.id}`)} className="group min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="font-medium group-hover:text-brand group-hover:underline">Talent pool (general applications)</span>
              <Pill tone={pool.status === "open" ? "green" : "grey"}>{JOB_STATUS_LABELS[pool.status]}</Pill>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">Candidates can send a resume here if no job fits. Check the pool when a job opens.</p>
          </a>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" asChild>
              <a href={`/admin/applications?job=${pool.id}`} onClick={go(`/admin/applications?job=${pool.id}`)}>
                Applications ({pool.application_count || 0})
              </a>
            </Button>
            {pool.status === "open" && (
              <Button size="sm" variant="outline" onClick={() => copy(pool)}>
                <Copy /> Copy link
              </Button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
