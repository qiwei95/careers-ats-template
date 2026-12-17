import { useEffect, useState } from "react";
import { Download, Search, SlidersHorizontal, X } from "lucide-react";
import { toast } from "sonner";
import { api, authHeaders } from "../api";
import { EMPLOYMENT_STATUS, HEARD_FROM, trackLabel } from "../../shared/form";
import { sourceLabel } from "./ApplicationInfo";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { navigate } from "../router";
import { APPLICATION_STATUSES, APPLICATION_STATUS_LABELS, type ApplicationStatus } from "../../shared/labels";
import { formatMalaysiaShort } from "../../shared/time";
import type { Me } from "./AdminApp";
import { CandidatePanel } from "./CandidatePanel";
import { AppStatus, Empty, ErrorText, PageHeader, rememberOrder, selectClass, setPanelParam, useLoad } from "./ui";

interface Row {
  id: string;
  name: string;
  email: string;
  job_title: string;
  status: ApplicationStatus;
  submitted_at: number;
  updated_by_name: string | null;
  track: string | null;
  heard_from: string[];
  utm_source: string | null;
  utm_campaign: string | null;
}

const TRACKS = ["full_time", "part_time", "either", "internship", "contract"];
const FILTER_KEYS = ["q", "job", "status", "heard", "track", "emp", "from", "to"] as const;
const MORE_KEYS = ["heard", "track", "emp", "from", "to"] as const;

export function ApplicationsList({ me, path }: { me: Me; path: string }) {
  const params = new URLSearchParams(path.split("?")[1] || "");
  const selected = params.get("c");
  const [q, setQ] = useState(params.get("q") || "");
  const job = params.get("job") || "";
  const status = params.get("status") || "";
  const heard = params.get("heard") || "";
  const track = params.get("track") || "";
  const emp = params.get("emp") || "";
  const from = params.get("from") || "";
  const to = params.get("to") || "";
  const page = Number(params.get("page") || 1);
  const filters = new URLSearchParams();
  for (const k of FILTER_KEYS) if (params.get(k)) filters.set(k, params.get(k)!);
  const query = new URLSearchParams([...filters, ["page", String(page)]]);
  const [exporting, setExporting] = useState(false);
  // Ticked rows for "change status of several". Cleared whenever the list itself changes.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkTo, setBulkTo] = useState<ApplicationStatus | "">("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const moreActive = MORE_KEYS.filter((k) => params.get(k)).length;
  const [showMore, setShowMore] = useState(moreActive > 0);
  const exportCsv = async () => {
    setExporting(true);
    try {
      const res = await fetch(`/api/admin/applications/export?${filters}`, { headers: authHeaders() });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message || "Export failed. Please try again.");
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")?.[1] || "applications.csv";
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  };
  const { data, error, loading, reload } = useLoad<{ applications: Row[]; total: number; page_size: number; status_counts?: Partial<Record<ApplicationStatus, number>> }>(`/api/admin/applications?${query}`);
  const jobs = useLoad<{ jobs: { id: string; title: string; status: string }[] }>(me.role === "interviewer" ? null : "/api/admin/jobs");

  const setParam = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) v ? next.set(k, v) : next.delete(k);
    if (!("page" in changes)) next.delete("page");
    next.delete("c");
    const s = next.toString();
    navigate(`/admin/applications${s ? `?${s}` : ""}`);
  };
  useEffect(() => {
    const t = setTimeout(() => {
      if (q !== (params.get("q") || "")) setParam({ q });
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  // `query` holds the filters and page but not the open candidate, so opening one keeps the ticks.
  const listKey = query.toString();
  useEffect(() => setPicked(new Set()), [listKey]);
  useEffect(() => {
    if (data) rememberOrder(data.applications.map((r) => r.id), `/admin/applications${filters.toString() ? `?${filters}` : ""}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  const rows = data?.applications || [];
  const canBulk = me.role === "admin";
  const allPicked = rows.length > 0 && rows.every((r) => picked.has(r.id));
  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const applyBulk = async () => {
    if (!bulkTo || picked.size === 0) return;
    const label = APPLICATION_STATUS_LABELS[bulkTo];
    const warn =
      bulkTo === "rejected"
        ? "\n\nNo not-selected message is sent automatically: send it from each applicant page if you want to. Waiting interview invitations and reminders are stopped."
        : "";
    if (!confirm(`Change ${picked.size} ${picked.size === 1 ? "application" : "applications"} to “${label}”?${warn}`)) return;
    setBulkBusy(true);
    try {
      const r = await api<{ changed: number; missing: number }>("/api/admin/applications/bulk-status", { method: "POST", json: { ids: [...picked], status: bulkTo } });
      toast.success(`${r.changed} changed to “${label}”`, r.changed < picked.size ? { description: "The others already had that status or were deleted." } : undefined);
      setPicked(new Set());
      setBulkTo("");
      reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBulkBusy(false);
    }
  };
  const filtered = [...filters.keys()].length > 0;
  const counts = data?.status_counts;
  const countAll = counts ? Object.values(counts).reduce((n, x) => n + (x || 0), 0) : null;
  // Statuses nobody is in are hidden, except the one being viewed.
  const chips = APPLICATION_STATUSES.filter((st) => (counts?.[st] || 0) > 0 || st === status);
  const chip = (active: boolean) =>
    cn(
      "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm whitespace-nowrap transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
      active ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted",
    );

  return (
    <div>
      <PageHeader
        title={me.role === "interviewer" ? "Candidates assigned to me" : "Applications"}
        description={data ? `Total: ${data.total}` : undefined}
        actions={
          me.role === "admin" ? (
            <Button size="sm" variant="outline" disabled={exporting || !data?.total} onClick={exportCsv}>
              <Download /> {exporting ? "Exporting…" : filtered ? "Export filtered results (Excel)" : "Export all (Excel)"}
            </Button>
          ) : undefined
        }
      />
      <div className="mb-3 flex flex-col gap-2 sm:flex-row">
        <div className="relative min-w-0 flex-[2]">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, email or phone" aria-label="Search" />
        </div>
        {me.role !== "interviewer" && (
          <div className="flex min-w-0 flex-1 gap-2">
            <select className={selectClass} value={job} onChange={(e) => setParam({ job: e.target.value })} aria-label="Job">
              <option value="">All jobs</option>
              {jobs.data?.jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title}
                  {j.status !== "open" ? " (not open)" : ""}
                </option>
              ))}
            </select>
            <Button variant="outline" className="shrink-0" aria-expanded={showMore} onClick={() => setShowMore((v) => !v)}>
              <SlidersHorizontal /> More filters{moreActive > 0 && ` (${moreActive})`}
            </Button>
          </div>
        )}
      </div>
      <div role="group" aria-label="Status" className="-mx-1 mb-3 flex gap-1.5 overflow-x-auto px-1 pb-1">
        <button type="button" aria-pressed={!status} className={chip(!status)} onClick={() => setParam({ status: "" })}>
          All{countAll != null && <span className="tabular-nums opacity-80">{countAll}</span>}
        </button>
        {chips.map((st) => (
          <button key={st} type="button" aria-pressed={status === st} className={chip(status === st)} onClick={() => setParam({ status: status === st ? "" : st })}>
            {APPLICATION_STATUS_LABELS[st]}
            <span className="tabular-nums opacity-80">{counts?.[st] || 0}</span>
          </button>
        ))}
      </div>
      {me.role !== "interviewer" && showMore && (
        <div className="mb-4 grid gap-2 rounded-xl border bg-muted/30 p-3 sm:grid-cols-3 lg:grid-cols-[repeat(3,minmax(0,1fr))_auto_auto]">
          <select className={selectClass} value={heard} onChange={(e) => setParam({ heard: e.target.value })} aria-label="Source">
            <option value="">All sources</option>
            {HEARD_FROM.map(([v, l]) => (
              <option key={v} value={v}>
                {l.en}
              </option>
            ))}
          </select>
          <select className={selectClass} value={track} onChange={(e) => setParam({ track: e.target.value })} aria-label="Employment type">
            <option value="">All employment types</option>
            {TRACKS.map((t) => (
              <option key={t} value={t}>
                {trackLabel(t, "en")}
              </option>
            ))}
          </select>
          <select className={selectClass} value={emp} onChange={(e) => setParam({ emp: e.target.value })} aria-label="Employment status">
            <option value="">All employment statuses</option>
            {EMPLOYMENT_STATUS.map(([v, l]) => (
              <option key={v} value={v}>
                {l.en}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
            From
            <Input type="date" className="w-auto min-w-0 flex-1" value={from} onChange={(e) => setParam({ from: e.target.value })} aria-label="Start date" />
          </label>
          <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
            To
            <Input type="date" className="w-auto min-w-0 flex-1" value={to} onChange={(e) => setParam({ to: e.target.value })} aria-label="End date" />
          </label>
        </div>
      )}
      {filtered && (
        <div className="mb-3">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setQ("");
              navigate("/admin/applications");
            }}
          >
            <X /> Clear all filters
          </Button>
        </div>
      )}
      {canBulk && picked.size > 0 && (
        <div role="region" aria-label="Change several" className="sticky top-2 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-xl border bg-background px-3 py-2 shadow-[0_6px_20px_-8px_rgb(0_0_0/0.25)]">
          <span className="text-sm font-medium tabular-nums">{picked.size} selected</span>
          <select className={cn(selectClass, "w-auto")} value={bulkTo} onChange={(e) => setBulkTo(e.target.value as ApplicationStatus)} aria-label="New status">
            <option value="">Change status to…</option>
            {APPLICATION_STATUSES.map((st) => (
              <option key={st} value={st}>
                {APPLICATION_STATUS_LABELS[st]}
              </option>
            ))}
          </select>
          <Button size="sm" disabled={!bulkTo || bulkBusy} onClick={applyBulk}>
            {bulkBusy ? "Changing…" : "Apply"}
          </Button>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setPicked(new Set())}>
            Clear selection
          </Button>
        </div>
      )}
      <ErrorText error={error} />
      {loading && !data && <p className="text-sm text-muted-foreground">Loading…</p>}
      {data && rows.length === 0 && (
        <Empty title={filtered ? "No matching applications" : me.role === "interviewer" ? "No interviews assigned to you yet" : "No applications yet"}>
          {!filtered && me.role !== "interviewer" && "Open a job on the Jobs page and share its application link."}
        </Empty>
      )}
      {rows.length > 0 && (
        <>
          <div className="hidden overflow-hidden rounded-xl border md:block">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40">
                  {canBulk && (
                    <TableHead className="w-10">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        aria-label="Select all on this page"
                        checked={allPicked}
                        onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map((r) => r.id)))}
                      />
                    </TableHead>
                  )}
                  <TableHead>Name</TableHead>
                  <TableHead>Job</TableHead>
                  <TableHead>Source</TableHead>
                  <TableHead>Applied on</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Last updated</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} className={cn("cursor-pointer", selected === r.id && "bg-brand-soft/60")} onClick={() => setPanelParam(r.id)}>
                    {canBulk && (
                      <TableCell className="w-10" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" className="size-4 accent-primary" aria-label={`Select ${r.name}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} />
                      </TableCell>
                    )}
                    <TableCell>
                      <button className="font-medium hover:underline" onClick={(e) => (e.stopPropagation(), setPanelParam(r.id))}>
                        {r.name}
                      </button>
                      <div className="text-xs text-muted-foreground">{r.email}</div>
                    </TableCell>
                    <TableCell>
                      {r.job_title}
                      {r.track && <div className="text-xs text-muted-foreground">{trackLabel(r.track, "en")}</div>}
                    </TableCell>
                    <TableCell className="max-w-48 truncate text-sm text-muted-foreground" title={sourceLabel({ utm_source: r.utm_source || "", utm_campaign: r.utm_campaign || "" }, r.heard_from)}>
                      {sourceLabel({ utm_source: r.utm_source || "", utm_campaign: r.utm_campaign || "" }, r.heard_from) || "—"}
                    </TableCell>
                    <TableCell className="tabular-nums">{formatMalaysiaShort(r.submitted_at)}</TableCell>
                    <TableCell>
                      <AppStatus status={r.status} />
                    </TableCell>
                    <TableCell className="text-muted-foreground">{r.updated_by_name || "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="space-y-2 md:hidden">
            {rows.map((r) => (
              <li key={r.id} className="flex items-stretch gap-2">
                {canBulk && (
                  <label className="grid w-9 shrink-0 cursor-pointer place-items-center rounded-xl border">
                    <input type="checkbox" className="size-4 accent-primary" aria-label={`Select ${r.name}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} />
                  </label>
                )}
                <button className="min-w-0 flex-1 rounded-xl border px-3 py-2.5 text-left" onClick={() => setPanelParam(r.id)}>
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-medium">{r.name}</span>
                    <AppStatus status={r.status} />
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {r.job_title} · {formatMalaysiaShort(r.submitted_at)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <div className="mt-4 flex items-center justify-center gap-3 text-sm">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setParam({ page: String(page - 1) })}>
                Previous
              </Button>
              <span>
                Page {page} / {pages}
              </span>
              <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setParam({ page: String(page + 1) })}>
                Next
              </Button>
            </div>
          )}
        </>
      )}
      <CandidatePanel id={selected} me={me} order={rows.map((r) => r.id)} onChanged={reload} />
    </div>
  );
}
