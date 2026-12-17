import { StrictMode, Suspense, lazy, useEffect } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { usePath } from "./router";
import { routeOf } from "../shared/routes";
import { HomePage } from "./public/HomePage";
import { JobPage, JobsPage } from "./public/JobsPage";
import { ApplyPage } from "./public/ApplyPage";
import { PrivacyPage } from "./public/PrivacyPage";
import { BookingPage } from "./public/BookingPage";
import { NotFound } from "./public/common";
import { captureSource } from "./public/source";
import { startMeta, trackJobView, trackPageView } from "./public/meta";

captureSource();

// The admin is loaded only when needed, so candidates download less.
const AdminApp = lazy(() => import("./admin/AdminApp").then((m) => ({ default: m.AdminApp })));

function Root() {
  const path = usePath();
  const [pathname, query = ""] = path.split("?");
  const route = routeOf(pathname);
  useEffect(() => {
    document.documentElement.lang = route.kind === "admin" || route.lang === "en" ? "en" : "zh-Hans";
  }, [route.kind, route.lang]);
  // Meta pixel: public pages only, one PageView per page shown.
  useEffect(() => {
    if (route.kind === "admin") return;
    startMeta();
    trackPageView();
    if (route.kind === "job" && route.slug) trackJobView(route.slug);
  }, [pathname, route.kind, route.slug]);
  const props = { lang: route.lang, rest: route.rest };
  switch (route.kind) {
    case "admin":
      return (
        <Suspense fallback={<div className="grid min-h-screen place-items-center text-sm text-muted-foreground">Loading…</div>}>
          <AdminApp path={path} />
        </Suspense>
      );
    case "home":
      return <HomePage {...props} search={query} />;
    case "jobs":
      return <JobsPage {...props} />;
    case "job":
      return <JobPage key={route.slug} {...props} slug={route.slug!} />;
    case "apply":
      return <ApplyPage key={route.slug} {...props} slug={route.slug!} />;
    case "privacy":
      return <PrivacyPage {...props} />;
    case "book":
      return <BookingPage key={route.slug} {...props} token={route.slug!} />;
    default:
      return <NotFound {...props} />;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
