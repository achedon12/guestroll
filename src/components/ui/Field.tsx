import { ChevronDown } from "lucide-react";
import { useId, type ComponentProps, type ReactNode, type TextareaHTMLAttributes } from "react";
import { cn } from "./cn";

// .field: the admin raises it to 44 px on a touch screen (globals.css).
const control =
  "field w-full rounded-md bg-surface px-3 py-2 text-[15px] text-ink ring-1 ring-line-2 placeholder:text-ink-faint " +
  "focus:outline-none focus:ring-2 focus:ring-ink aria-invalid:ring-danger";

/** Spread on the control: ties it to the label, the hint or error, and marks it invalid. */
export interface FieldControl {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
}

interface FieldProps {
  label: string;
  hint?: ReactNode;
  error?: string;
  children: (field: FieldControl) => ReactNode;
}

export function Field({ label, hint, error, children }: FieldProps) {
  const id = useId();
  const hintId = hint || error ? `${id}-hint` : undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
      </label>
      {children({ id, "aria-describedby": hintId, ...(error ? { "aria-invalid": true as const } : {}) })}
      {(hint || error) && (
        <p id={hintId} className={cn("text-xs", error ? "text-danger" : "text-ink-muted")}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(control, className)} {...props} />;
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(control, "min-h-24 resize-y", className)} {...props} />;
}

/** A native select, with a chevron so it doesn't read as a text field. */
export function Select({ className, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={cn("relative", className?.includes("w-auto") ? "inline-block" : "block")}>
      <select className={cn(control, "appearance-none pr-9", className)} {...props} />
      <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
    </span>
  );
}
