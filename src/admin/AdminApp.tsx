import type { FormEvent } from "react";
import { ArrowLeft, Briefcase, ChevronLeft, ChevronRight, ClipboardList, LogOut, Settings, Sun, Users } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ApiError, devIdentity, isLocalHost, setDevIdentity } from "../api";
import { navigate } from "../router";
import { ROLE_LABELS, type Role } from "../../shared/labels";
import { Field, StepKeys, readOrder, useLoad } from "./ui";
import { TodayPage } from "./TodayPage";
import { ApplicationsList } from "./ApplicationsList";
import { CandidateView } from "./candidate";
import { JobsPage } from "./JobsPage";
import { JobEditor } from "./JobEditor";
import { TeamPage } from "./TeamPage";
import { SettingsPage } from "./SettingsPage";
import { RequestAccess } from "./RequestAccess";
import { BRAND } from "../../shared/brand";

export interface Me {
  id: string;
  email: string;
  name: string;
  role: Role;
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="grid min-h-screen place-items-center bg-muted/40 p-4">{children}</div>;
}

function DevLogin({ error }: { error: ApiError }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setDevIdentity({ key: String(f.get("key")), email: String(f.get("email")) });
    location.reload();
  };
  return (
    <Centered>
      <form className="w-full max-w-sm space-y-4 rounded-2xl border bg-background p-6" onSubmit={submit}>
        <h1 className="text-lg font-semibold">Local development sign-in</h1>
        <p className="text-sm text-muted-foreground">This sign-in is for localhost only. The live site uses Cloudflare Access. ({error.message})</p>
        <Field label="LOCAL_DEV_KEY">
          <Input name="key" required />
        </Field>
        <Field label="Email">
          <Input name="email" type="email" required />
        </Field>
        <Button className="w-full">Sign in</Button>
      </form>
    </Centered>
  );
}

export function AdminApp({ path }: { path: string }) {
  const { data, error, loading } = useLoad<{ user: Me }>("/api/admin/me");
  const [pathname, search = ""] = path.split("?");
  const selected = new URLSearchParams(search).get("c");

  if (loading && !data) return <Centered>Loading…</Centered>;
  if (error) {
    if (isLocalHost && (["LOGIN_REQUIRED", "ACCESS_SETUP_REQUIRED"].includes(error.code) || !devIdentity())) return <DevLogin error={error} />;
    if (error.code === "NOT_ON_TEAM" || error.code === "DEACTIVATED") return <RequestAccess />;
    return (
      <Centered>
        <div className="w-full max-w-sm space-y-3 rounded-2xl border bg-background p-6">
          <h1 className="text-lg font-semibold">Unable to open the admin area</h1>
          <p className="text-sm text-muted-foreground">{error.message}</p>
          <a className="text-sm font-medium text-brand hover:underline" href="/cdn-cgi/access/logout">
            Sign in with another account
          </a>
        </div>
      </Centered>
    );
  }
  const me = data!.user;
  document.title = `${BRAND.name} ${BRAND.systemName}`;
  const isApps = pathname.startsWith("/admin/applications");
  const nav = [
    { to: "/admin", label: "Today", Icon: Sun, show: true, active: pathname === "/admin" },
    { to: "/admin/applications", label: "Applications", Icon: ClipboardList, show: true, active: isApps },
    { to: "/admin/jobs", label: "Jobs", Icon: Briefcase, show: me.role !== "interviewer", active: pathname.startsWith("/admin/jobs") },
    { to: "/admin/team", label: "Team", Icon: Users, show: me.role === "admin", active: pathname === "/admin/team" },
    { to: "/admin/settings", label: "Settings", Icon: Settings, show: me.role === "admin", active: pathname === "/admin/settings" },
  ].filter((x) => x.show);

  const detail = /^\/admin\/applications\/([\w-]+)$/.exec(pathname);
  const jobEdit = /^\/admin\/jobs\/([\w-]+)$/.exec(pathname);
  let page;
  if (detail) {
    const { ids, listUrl } = readOrder();
    const at = ids.indexOf(detail[1]);
    const prev = at > 0 ? ids[at - 1] : null;
    const next = at >= 0 && at < ids.length - 1 ? ids[at + 1] : null;
    page = (
      <div className="mx-auto max-w-4xl">
        <StepKeys prev={prev} next={next} go={(to) => navigate(`/admin/applications/${to}`)} />
        <div className="mb-3 flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="sm" className="-ml-2" onClick={() => navigate(listUrl)}>
            <ArrowLeft /> Back to list
          </Button>
          {at >= 0 && (
            <div className="ml-auto flex items-center gap-1">
              <Button variant="outline" size="sm" title="Previous candidate (K)" disabled={!prev} onClick={() => prev && navigate(`/admin/applications/${prev}`)}>
                <ChevronLeft /> Previous
              </Button>
              <span className="px-2 text-xs text-muted-foreground">
                {at + 1} / {ids.length}
              </span>
              <Button variant="outline" size="sm" title="Next candidate (J)" disabled={!next} onClick={() => next && navigate(`/admin/applications/${next}`)}>
                Next <ChevronRight />
              </Button>
            </div>
          )}
        </div>
        <CandidateView key={detail[1]} id={detail[1]} me={me} variant="page" />
      </div>
    );
  }
  else if (isApps) page = <ApplicationsList me={me} path={path} />;
  else if (pathname === "/admin/jobs" && me.role !== "interviewer") page = <JobsPage />;
  else if (jobEdit && me.role !== "interviewer") page = <JobEditor key={jobEdit[1]} id={jobEdit[1] === "new" ? null : jobEdit[1]} />;
  else if (pathname === "/admin/team" && me.role === "admin") page = <TeamPage me={me} />;
  else if (pathname === "/admin/settings" && me.role === "admin") page = <SettingsPage />;
  else page = <TodayPage me={me} selected={selected} />;

  const logout = () => {
    if (isLocalHost) {
      setDevIdentity(null);
      location.reload();
    } else location.href = "/cdn-cgi/access/logout";
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-4">
          <a
            href="/admin"
            className="mr-2 flex shrink-0 items-center gap-2"
            onClick={(e) => {
              e.preventDefault();
              navigate("/admin");
            }}
          >
            <img src={`${BRAND.logo}`} alt={`${BRAND.name}`} className="h-7 w-auto" />
            <span className="border-l pl-2 text-sm font-semibold text-brand"><span className="hidden sm:inline">Applicant Tracking System</span><span className="sm:hidden">ATS</span></span>
          </a>
          <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
            {nav.map(({ to, label, Icon, active }) => (
              <a
                key={to}
                href={to}
                aria-current={active ? "page" : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(to);
                }}
                className={cn(
                  "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground",
                  active && "bg-muted font-medium text-foreground",
                )}
              >
                <Icon className="size-4" />
                {label}
              </a>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2 text-sm">
            <span className="hidden text-muted-foreground sm:inline">
              {me.name} · {ROLE_LABELS[me.role]}
            </span>
            <Button variant="ghost" size="icon-sm" onClick={logout} aria-label="Sign out" title="Sign out">
              <LogOut />
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 pt-6 pb-24 md:pb-10">{page}</main>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 flex border-t bg-background md:hidden">
        {nav.map(({ to, label, Icon, active }) => (
          <a
            key={to}
            href={to}
            aria-current={active ? "page" : undefined}
            onClick={(e) => {
              e.preventDefault();
              navigate(to);
            }}
            className={cn("flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] text-muted-foreground", active && "text-brand")}
          >
            <Icon className="size-5" />
            {label}
          </a>
        ))}
      </nav>
      <Toaster position="bottom-center" />
    </div>
  );
}
