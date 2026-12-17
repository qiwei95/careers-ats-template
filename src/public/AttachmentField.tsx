import { FileText, Link2, Upload } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { careersFocus } from "./common";

export type Attachment = { mode: "file" | "link"; file: File | null; link: string };
export const emptyAttachment: Attachment = { mode: "file", file: null, link: "" };

/**
 * One "upload a file or paste a link" field. Used twice on the application form: Resume and Portfolio.
 * `name` is the data-field used to scroll to and highlight a problem.
 */
export function AttachmentField({
  name,
  label,
  value,
  onChange,
  onTab,
  accept,
  chooseText,
  chooseHint,
  fileTab,
  linkTab,
  linkPlaceholder,
  linkHint,
  changeText,
  invalid,
  onFile,
  maxLinkLength = 500,
}: {
  name: string;
  label: React.ReactNode;
  value: Attachment;
  onChange: (v: Attachment) => void;
  onTab: () => void;
  accept: string;
  chooseText: string;
  chooseHint: string;
  fileTab: string;
  linkTab: string;
  linkPlaceholder: string;
  linkHint: string;
  changeText: string;
  invalid: boolean;
  /** Picks a file: the page checks type and size and calls onChange when it is fine. */
  onFile: (f?: File | null) => void;
  maxLinkLength?: number;
}) {
  const bad = "border-destructive bg-destructive/5";
  const tab = (m: "file" | "link", text: string, Icon: typeof Upload) => (
    <button
      type="button"
      role="tab"
      aria-selected={value.mode === m}
      onClick={() => {
        onChange({ ...value, mode: m });
        onTab();
      }}
      className={cn(
        "flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-sm font-semibold transition-colors",
        careersFocus,
        value.mode === m ? "bg-white text-careers-navy shadow-sm" : "text-careers-muted hover:text-careers-navy",
      )}
    >
      <Icon className="size-4" aria-hidden />
      {text}
    </button>
  );
  const file = value.file;
  return (
    <div className="flex flex-col gap-1.5 text-sm font-medium" data-field={name}>
      <span id={`${name}-label`}>{label}</span>
      <div role="tablist" aria-labelledby={`${name}-label`} className="flex gap-1 rounded-lg bg-muted p-1">
        {tab("file", fileTab, Upload)}
        {tab("link", linkTab, Link2)}
      </div>
      {value.mode === "file" ? (
        <label
          className={cn(
            "relative flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-brand/50 bg-brand-soft/60 px-4 py-3.5 text-brand transition-colors focus-within:ring-3 focus-within:ring-ring/50 hover:bg-brand-soft",
            file && "border-solid bg-background",
            invalid && bad,
          )}
        >
          {file ? <FileText className="size-5 shrink-0" aria-hidden /> : <Upload className="size-5 shrink-0" aria-hidden />}
          <span className="min-w-0">
            <span className="block truncate font-medium">{file ? file.name : chooseText}</span>
            <span className="block text-xs font-normal text-muted-foreground">
              {file ? `${Math.max(1, Math.round(file.size / 1024))} KB · ${changeText}` : chooseHint}
            </span>
          </span>
          <input
            type="file"
            className="absolute inset-0 cursor-pointer opacity-0"
            aria-label={chooseText}
            accept={accept}
            onChange={(e) => {
              onFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
      ) : (
        <div className="space-y-1.5">
          <Input
            type="url"
            inputMode="url"
            value={value.link}
            onChange={(e) => onChange({ ...value, link: e.target.value })}
            placeholder={linkPlaceholder}
            aria-label={linkTab}
            maxLength={maxLinkLength}
            className={cn("h-11 bg-white text-base md:text-sm", invalid && bad)}
          />
          <p className="text-xs font-normal text-muted-foreground">{linkHint}</p>
        </div>
      )}
    </div>
  );
}
