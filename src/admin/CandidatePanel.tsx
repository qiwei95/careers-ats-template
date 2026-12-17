import { useRef } from "react";
import { ChevronLeft, ChevronRight, Maximize2, X } from "lucide-react";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { navigate } from "../router";
import { Button } from "@/components/ui/button";
import type { Me } from "./AdminApp";
import { CandidateView } from "./candidate";
import { StepKeys, rememberOrder, setPanelParam } from "./ui";

/** Right-hand slide-over. Full screen on phones. `order` lets HR step through the list they came from. */
export function CandidatePanel({ id, me, order, onChanged }: { id: string | null; me: Me; order: string[]; onChanged?: () => void }) {
  // Keep the order from when the panel opened, so prev/next still work after a status change drops the row from the list.
  const frozen = useRef<string[]>([]);
  if (!id || frozen.current.length === 0 || !frozen.current.includes(id)) frozen.current = order;
  const steps = frozen.current;
  const index = id ? steps.indexOf(id) : -1;
  const prev = index > 0 ? steps[index - 1] : null;
  const next = index >= 0 && index < steps.length - 1 ? steps[index + 1] : null;
  return (
    <Sheet open={Boolean(id)} onOpenChange={(o) => !o && setPanelParam(null)}>
      <SheetContent side="right" showCloseButton={false} className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-3xl">
        <SheetTitle className="sr-only">Candidate details</SheetTitle>
        <SheetDescription className="sr-only">View and manage this application</SheetDescription>
        {id && <StepKeys prev={prev} next={next} go={setPanelParam} />}
        <div className="flex items-center gap-1 border-b px-3 py-2">
          {/* Words on wide screens, arrows only on phones, so Close always fits. */}
          <Button size="sm" variant="ghost" className="max-sm:size-9 max-sm:px-0" aria-label="Previous candidate" title="Previous candidate (K)" disabled={!prev} onClick={() => prev && setPanelParam(prev)}>
            <ChevronLeft /> <span className="max-sm:sr-only">Previous candidate</span>
          </Button>
          <Button size="sm" variant="ghost" className="max-sm:size-9 max-sm:px-0" aria-label="Next candidate" title="Next candidate (J)" disabled={!next} onClick={() => next && setPanelParam(next)}>
            <span className="max-sm:sr-only">Next candidate</span> <ChevronRight />
          </Button>
          {index >= 0 && (
            <span className="ml-auto px-2 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
              {index + 1} / {steps.length}
            </span>
          )}
          <Button
            size="icon"
            variant="ghost"
            className={index >= 0 ? "" : "ml-auto"}
            aria-label="Open full page"
            title="Open full page"
            disabled={!id}
            onClick={() => {
              if (!id) return;
              rememberOrder(steps, location.pathname + location.search.replace(/([?&])c=[^&]*&?/, "$1").replace(/[?&]$/, ""));
              navigate(`/admin/applications/${id}`);
            }}
          >
            <Maximize2 className="size-5" />
          </Button>
          <SheetClose asChild>
            <Button size="icon" variant="ghost" className="shrink-0" aria-label="Close" title="Close">
              <X className="size-5" />
            </Button>
          </SheetClose>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-5">{id && <CandidateView key={id} id={id} me={me} variant="panel" onChanged={onChanged} />}</div>
      </SheetContent>
    </Sheet>
  );
}
