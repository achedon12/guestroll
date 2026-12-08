import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "./cn";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-accent text-accent-ink font-semibold hover:brightness-95 active:brightness-90",
  secondary: "bg-surface text-ink ring-1 ring-line-2 hover:bg-sunken",
  ghost: "text-ink-soft hover:text-ink hover:bg-sunken",
  danger: "bg-surface text-danger ring-1 ring-danger/40 hover:bg-danger hover:text-on-danger",
};

const SIZES: Record<Size, string> = {
  sm: "h-8 px-3 text-sm gap-1.5 rounded-md",
  md: "h-10 px-4 text-[15px] gap-2 rounded-lg",
  lg: "h-13 px-6 text-base gap-2.5 rounded-xl",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
}

export const buttonClass = (variant: Variant = "primary", size: Size = "md", className?: string) =>
  cn(
    // .btn: the admin raises it to 44 px on a touch screen (globals.css).
    "btn inline-flex items-center justify-center whitespace-nowrap font-medium transition-colors select-none",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink",
    "disabled:opacity-50 disabled:pointer-events-none",
    VARIANTS[variant],
    SIZES[size],
    className,
  );

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading, className, children, disabled, type = "button", ...props },
  ref,
) {
  return (
    // While loading, the spinner takes the icon's place so the label (and the width) stays.
    <button ref={ref} type={type} className={buttonClass(variant, size, cn(loading && "[&>svg]:hidden", className))} disabled={disabled || loading} aria-busy={loading || undefined} {...props}>
      {loading && <span className="size-4 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />}
      {children}
    </button>
  );
});
