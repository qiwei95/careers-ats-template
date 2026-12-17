import { useEffect, useState, type FormEvent } from "react";
import { CheckCircle2, Clock, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError, api, isLocalHost, setDevIdentity } from "../api";
import { ErrorText, Field, useLoad } from "./ui";
import { BRAND } from "../../shared/brand";

interface Status {
  email: string;
  status: "none" | "pending" | "rejected" | "approved" | "deactivated";
  request?: { name: string; requested_at: number } | null;
}

function signOut() {
  if (isLocalHost) {
    setDevIdentity(null);
    location.reload();
  } else location.href = "/cdn-cgi/access/logout";
}

/** Shown to people who signed in but are not on the team yet. */
export function RequestAccess() {
  const { data, error, reload } = useLoad<Status>("/api/admin/access-request");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<ApiError | null>(null);
  useEffect(() => {
    if (data?.status === "approved") location.reload();
  }, [data?.status]);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try {
      await api("/api/admin/access-request", { method: "POST", json: { name: f.get("name"), note: f.get("note") } });
      reload();
    } catch (err) {
      setFormError(err as ApiError);
    } finally {
      setBusy(false);
    }
  };

  let body;
  if (error) body = <ErrorText error={error} />;
  else if (!data) body = <p className="text-sm text-muted-foreground">Loading…</p>;
  else if (data.status === "approved") body = <p className="text-sm">Access approved. Opening the tracker…</p>;
  else if (data.status === "pending")
    body = (
      <div className="space-y-2 text-center">
        <Clock className="mx-auto size-9 text-warning" />
        <p className="font-medium">Request sent. Waiting for admin approval.</p>
        <p className="text-sm text-muted-foreground">Once an admin approves your request, reopen this page. You can also contact an admin to follow up.</p>
        <Button variant="outline" size="sm" onClick={reload}>
          Check access again
        </Button>
      </div>
    );
  else if (data.status === "rejected")
    body = (
      <div className="space-y-2 text-center">
        <XCircle className="mx-auto size-9 text-danger" />
        <p className="font-medium">Access request declined</p>
        <p className="text-sm text-muted-foreground">Contact an admin if you need access.</p>
      </div>
    );
  else if (data.status === "deactivated")
    body = (
      <div className="space-y-2 text-center">
        <XCircle className="mx-auto size-9 text-danger" />
        <p className="font-medium">This account is inactive</p>
        <p className="text-sm text-muted-foreground">Ask an admin to reactivate your account.</p>
      </div>
    );
  else
    body = (
      <form className="space-y-4" onSubmit={submit}>
        <p className="text-sm text-muted-foreground">Fill in your details to request access. You can use the tracker once an admin approves your request.</p>
        <Field label="Your name" hint="This name appears in the tracker and in your WhatsApp messages to candidates.">
          <Input name="name" required maxLength={80} />
        </Field>
        <Field label="Note (optional)" hint="e.g. I work in HR and interview candidates for Marketing jobs">
          <Input name="note" maxLength={300} />
        </Field>
        <ErrorText error={formError} />
        <Button className="w-full" disabled={busy}>
          {busy ? "Sending…" : "Request access"}
        </Button>
      </form>
    );

  return (
    <div className="grid min-h-screen place-items-center bg-muted/40 p-4">
      <div className="w-full max-w-sm space-y-5 rounded-2xl border bg-background p-6">
        <div className="flex items-center gap-2">
          <img src={`${BRAND.logo}`} alt={`${BRAND.name}`} className="h-7 w-auto" />
          <span className="border-l pl-2 text-sm font-semibold text-brand">Applicant Tracking System</span>
        </div>
        {data?.email && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <CheckCircle2 className="size-3.5 text-success" /> Signed in as {data.email}
          </p>
        )}
        {body}
        <button className="text-xs text-muted-foreground underline" onClick={signOut}>
          Sign in with another account
        </button>
      </div>
    </div>
  );
}
