import { useState, type FormEvent } from "react";
import { Check, Pencil, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ApiError, api } from "../api";
import { ROLES, ROLE_LABELS, type Role } from "../../shared/labels";
import type { Me } from "./AdminApp";
import { ErrorText, Field, PageHeader, Pill, selectClass, useLoad } from "./ui";
import { formatMalaysiaShort } from "../../shared/time";

interface Member {
  id: string;
  email: string;
  name: string;
  role: Role;
  active: number;
  upcoming_interviews?: number;
  upcoming_owned?: number;
}

const ROLE_HELP: Record<Role, string> = {
  admin: "Full access: jobs, all applications, phone screens, interviews, WhatsApp, export, team, settings and message templates.",
  hod: "Create and edit jobs, view all candidates and their resumes, and record results for interviews they are on.",
  interviewer: "View assigned candidates and their resumes, and record interview results.",
};

interface AccessRequest {
  email: string;
  name: string;
  note: string;
  requested_at: number;
}

function PendingRequests({ onApproved }: { onApproved: () => void }) {
  const { data, reload } = useLoad<{ pending: AccessRequest[]; rejected: { email: string; name: string; decided_at: number }[] }>("/api/admin/access-requests");
  const [roles, setRoles] = useState<Record<string, Role>>({});
  const act = async (path: string, json: Record<string, unknown>, ok: string) => {
    try {
      await api(`/api/admin/access-requests/${path}`, { method: "POST", json });
      toast.success(ok);
      reload();
      onApproved();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  if (!data || (data.pending.length === 0 && data.rejected.length === 0)) return null;
  return (
    <section className="space-y-3">
      {data.pending.length > 0 && (
        <div className="rounded-xl border border-brand/40 bg-brand-soft/40">
          <div className="flex items-center justify-between gap-2 border-b border-brand/20 px-4 py-2.5">
            <p className="text-sm font-semibold">Pending requests ({data.pending.length})</p>
            {data.pending.length > 3 && (
              <Button
                size="xs"
                variant="ghost"
                className="text-destructive"
                onClick={() => confirm(`Decline all ${data.pending.length} pending requests?`) && act("reject-all", {}, "All requests declined")}
              >
                Decline all
              </Button>
            )}
          </div>
          <ul className="divide-y divide-brand/10">
            {data.pending.map((r) => (
              <li key={r.email} className="flex flex-wrap items-center gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{r.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {r.email} · {formatMalaysiaShort(r.requested_at)}
                  </p>
                  {r.note && <p className="mt-1 text-xs">{r.note}</p>}
                </div>
                <select
                  className={cn(selectClass, "w-36 bg-background")}
                  value={roles[r.email] || "interviewer"}
                  onChange={(e) => setRoles((x) => ({ ...x, [r.email]: e.target.value as Role }))}
                  aria-label={`${r.name}’s role`}
                >
                  {ROLES.map((role) => (
                    <option key={role} value={role}>
                      {ROLE_LABELS[role]}
                    </option>
                  ))}
                </select>
                <Button size="sm" onClick={() => act("approve", { email: r.email, role: roles[r.email] || "interviewer" }, `Approved ${r.name}`)}>
                  <Check /> Approve
                </Button>
                <Button size="sm" variant="ghost" className="text-destructive" onClick={() => act("reject", { email: r.email }, "Request declined")}>
                  <X /> Decline
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {data.rejected.length > 0 && (
        <details className="rounded-xl border px-4 py-2.5 text-sm">
          <summary className="cursor-pointer text-muted-foreground">Declined requests ({data.rejected.length})</summary>
          <ul className="mt-2 space-y-2">
            {data.rejected.map((r) => (
              <li key={r.email} className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate">
                  {r.name} · <span className="text-muted-foreground">{r.email}</span>
                </span>
                <Button size="xs" variant="ghost" onClick={() => act("forget", { email: r.email }, "Request cleared. They can now apply again.")}>
                  Allow a new request
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function NameEditor({ member, me, onSaved }: { member: Member; me: Me; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(member.name);
  const [busy, setBusy] = useState(false);
  const self = member.id === me.id;
  const canEdit = me.role === "admin" || self;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || name.trim() === member.name) return setEditing(false);
    setBusy(true);
    try {
      if (self) await api("/api/admin/me", { method: "PATCH", json: { name } });
      else await api(`/api/admin/staff/${member.id}`, { method: "PATCH", json: { name } });
      toast.success("Name updated");
      setEditing(false);
      // The top bar shows your own name, so reload after renaming yourself.
      if (self) location.reload();
      else onSaved();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (editing)
    return (
      <form className="flex flex-wrap items-center gap-2" onSubmit={save}>
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus aria-label="Name" className="h-7 w-48" />
        <Button size="xs" disabled={busy}>
          Save
        </Button>
        <Button
          size="xs"
          type="button"
          variant="ghost"
          onClick={() => {
            setName(member.name);
            setEditing(false);
          }}
        >
          Cancel
        </Button>
      </form>
    );
  return (
    <p className="flex items-center gap-1.5 font-medium">
      {member.name}
      {self && <span className="text-xs font-normal text-muted-foreground">(you)</span>}
      {canEdit && (
        <button
          className="-my-1.5 grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={() => setEditing(true)}
          aria-label={`Edit ${member.name}’s name`}
          title="Edit name"
        >
          <Pencil className="size-3.5" />
        </button>
      )}
    </p>
  );
}

const ROLE_SHORT: Record<Role, string> = {
  admin: "Everything, including team and settings.",
  hod: "Jobs and all candidates; records results for their interviews.",
  interviewer: "Only the candidates assigned to them.",
};

function MemberRow({ s, me, onUpdate, onSaved }: { s: Member; me: Me; onUpdate: (s: Member, json: Record<string, unknown>) => void; onSaved: () => void }) {
  const isAdmin = me.role === "admin";
  const self = s.id === me.id;
  const ivs = s.upcoming_interviews || 0;
  const owned = s.upcoming_owned || 0;
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  // What still depends on this person, said before the change, so HR can move those interviews first.
  const busyNote = [
    ivs > 0 && `${self ? "You are" : "They are"} on ${plural(ivs, "upcoming interview")}`,
    owned > 0 && `${self ? "You are" : "They are"} the HR contact for ${plural(owned, "upcoming interview")}`,
  ].filter(Boolean);
  const changeRole = (role: Role) => {
    if (s.role === "admin" && role !== "admin") {
      const msg = self
        ? `Change your own role to ${ROLE_LABELS[role]}? You will lose access to Team and Settings straight away.`
        : `Change ${s.name} from ${ROLE_LABELS.admin} to ${ROLE_LABELS[role]}? They will lose access to Team and Settings.`;
      const own = owned > 0 ? `\n\n${busyNote[busyNote.length - 1]}. The HR contact must be an Admin, so change the HR contact on those interviews when you next edit them.` : "";
      if (!confirm(msg + own)) return;
    }
    onUpdate(s, { role });
  };
  const toggleActive = () => {
    const base = self
      ? "Deactivate your own account? You will be signed out of the tracker straight away."
      : `Deactivate ${s.name}? They will not be able to sign in until reactivated.`;
    const msg = busyNote.length
      ? `${base}\n\n${busyNote.join(". ")}. Those interviews stay booked and in the calendar, but ${self ? "you" : "they"} cannot open them or add results. Consider swapping in someone else first.`
      : base;
    if (s.active && !confirm(msg)) return;
    onUpdate(s, { active: !s.active });
  };
  return (
    <li className={cn("flex flex-wrap items-center gap-3 p-4", !s.active && "opacity-70")}>
      {/* On a phone the name and email get their own line, with role and button underneath. */}
      <div className="min-w-0 flex-1 basis-full sm:basis-0">
        <NameEditor member={s} me={me} onSaved={onSaved} />
        <p className="truncate text-xs text-muted-foreground">
          {s.email}
          {ivs > 0 && ` · on ${plural(ivs, "upcoming interview")}`}
          {owned > 0 && ` · HR contact for ${owned}`}
        </p>
      </div>
      {isAdmin ? (
        <>
          <select className={cn(selectClass, "w-36")} value={s.role} onChange={(e) => changeRole(e.target.value as Role)} aria-label={`${s.name}’s role`}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </select>
          <Button size="sm" variant={s.active ? "ghost" : "outline"} className={cn("w-24", s.active && "text-muted-foreground")} onClick={toggleActive}>
            {s.active ? "Deactivate" : "Reactivate"}
          </Button>
        </>
      ) : (
        <Pill tone="grey">{ROLE_LABELS[s.role]}</Pill>
      )}
    </li>
  );
}

export function TeamPage({ me }: { me: Me }) {
  const { data, error, reload } = useLoad<{ staff: Member[] }>("/api/admin/staff");
  const [addError, setAddError] = useState<ApiError | null>(null);
  const [adding, setAdding] = useState(false);
  const isAdmin = me.role === "admin";
  const update = async (s: Member, json: Record<string, unknown>) => {
    try {
      await api(`/api/admin/staff/${s.id}`, { method: "PATCH", json });
      toast.success("Updated");
      // Your own role decides which pages you can open, so reload after changing it.
      if (s.id === me.id) location.reload();
      else reload();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    try {
      await api("/api/admin/staff", { method: "POST", json: Object.fromEntries(new FormData(form)) });
      form.reset();
      setAddError(null);
      setAdding(false);
      toast.success("Team member added");
      reload();
    } catch (err) {
      setAddError(err as ApiError);
    }
  };
  const active = data?.staff.filter((s) => s.active) ?? [];
  const inactive = data?.staff.filter((s) => !s.active) ?? [];
  return (
    <div className="space-y-6">
      <PageHeader
        title="Team"
        description="New people sign in with Google or an email code, then ask for access. You approve them here."
        actions={
          isAdmin &&
          !adding && (
            <Button onClick={() => setAdding(true)}>
              <UserPlus /> Add member
            </Button>
          )
        }
      />
      <ErrorText error={error} />
      {isAdmin && <PendingRequests onApproved={reload} />}
      {isAdmin && adding && (
        <form className="space-y-3 rounded-xl border p-4" onSubmit={add}>
          <p className="text-sm font-semibold">Add a team member</p>
          <div className="grid items-end gap-3 md:grid-cols-[1fr_1.4fr_160px]">
            <Field label="Name">
              <Input name="name" required maxLength={80} autoFocus />
            </Field>
            <Field label="Email" hint="They sign in with this email.">
              <Input name="email" type="email" required />
            </Field>
            <Field label="Role">
              <select name="role" className={selectClass} defaultValue="interviewer">
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <ErrorText error={addError} />
          <div className="flex gap-2">
            <Button>Add</Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setAdding(false);
                setAddError(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Members ({active.length})</h2>
        <div className="grid gap-2 text-xs sm:grid-cols-3">
          {ROLES.map((r) => (
            <p key={r} className="rounded-lg bg-muted/50 px-3 py-2">
              <span className="font-medium">{ROLE_LABELS[r]}</span>
              <span className="block text-muted-foreground">{ROLE_SHORT[r]}</span>
            </p>
          ))}
        </div>
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">More about each role</summary>
          <div className="mt-2 space-y-1">
            {ROLES.map((r) => (
              <p key={r}>
                <span className="font-medium">{ROLE_LABELS[r]}</span>
                <span className="text-muted-foreground">: {ROLE_HELP[r]}</span>
              </p>
            ))}
          </div>
        </details>
        <ul className="divide-y rounded-xl border">
          {active.map((s) => (
            <MemberRow key={s.id} s={s} me={me} onUpdate={update} onSaved={reload} />
          ))}
        </ul>
      </section>

      {inactive.length > 0 && (
        <details className="rounded-xl border">
          <summary className="cursor-pointer px-4 py-2.5 text-sm text-muted-foreground">Inactive ({inactive.length}) · cannot sign in</summary>
          <ul className="divide-y border-t">
            {inactive.map((s) => (
              <MemberRow key={s.id} s={s} me={me} onUpdate={update} onSaved={reload} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
