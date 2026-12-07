"use client";

import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useT } from "@/components/I18nProvider";
import { cn } from "./cn";
import { Input } from "./Field";

type PasswordInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  /** Classes for the wrapper, e.g. a width: the eye button sits at its right edge. */
  wrapperClassName?: string;
};

/**
 * A password field with an eye button that shows or hides what was typed, so a
 * long password can be checked on a phone before sending it. Submitting the
 * form hides it again, so it never stays readable on screen afterwards.
 */
export function PasswordInput({ className, wrapperClassName, ...props }: PasswordInputProps) {
  const t = useT();
  const ref = useRef<HTMLInputElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const hide = () => setVisible(false);
    form.addEventListener("submit", hide);
    return () => form.removeEventListener("submit", hide);
  }, []);

  const label = visible ? t("common.hidePassword") : t("common.showPassword");
  return (
    <div className={cn("relative", wrapperClassName)}>
      <Input
        {...props}
        ref={ref}
        type={visible ? "text" : "password"}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className={cn("pr-11", className)}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={label}
        aria-pressed={visible}
        title={label}
        className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-md text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink"
      >
        {visible ? <EyeOff className="size-4.5" aria-hidden /> : <Eye className="size-4.5" aria-hidden />}
      </button>
    </div>
  );
}
