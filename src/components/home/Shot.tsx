import { cn } from "@/components/ui";
import type { Theme } from "@/lib/theme/theme";
import type { Shot as ShotData } from "./shots";

const srcSet = (list: [string, number][]) => list.map(([src, w]) => `${src} ${w}w`).join(", ");

/** One screenshot, or the same screen in both themes (same size). */
export type ShotSource = ShotData | { light: ShotData; dark: ShotData };

/**
 * A screenshot of the app, as AVIF with a WebP fallback, at the widths
 * `scripts/brand/home-shots.mjs` encoded. Width and height are set, so the
 * page never shifts while it loads; only the hero's images load eagerly.
 *
 * A screen that exists in both themes follows the page's: the visitor's
 * choice when they made one (only that variant is sent), the system's
 * otherwise (`prefers-color-scheme`, the browser downloads one variant).
 */
export function Shot({
  shot: source,
  theme,
  alt,
  sizes,
  priority = false,
  className,
}: {
  shot: ShotSource;
  theme: Theme;
  alt: string;
  sizes: string;
  priority?: boolean;
  className?: string;
}) {
  const themed = "light" in source;
  const shot = !themed ? source : theme === "dark" ? source.dark : source.light;
  const dark = themed && theme === "system" ? source.dark : null;
  const fallback = shot.webp[shot.webp.length - 1][0];
  return (
    <picture>
      {dark && <source media="(prefers-color-scheme: dark)" type="image/avif" srcSet={srcSet(dark.avif)} sizes={sizes} />}
      {dark && <source media="(prefers-color-scheme: dark)" type="image/webp" srcSet={srcSet(dark.webp)} sizes={sizes} />}
      <source type="image/avif" srcSet={srcSet(shot.avif)} sizes={sizes} />
      <img
        src={fallback}
        srcSet={srcSet(shot.webp)}
        sizes={sizes}
        width={shot.width}
        height={shot.height}
        alt={alt}
        loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : undefined}
        decoding={priority ? "sync" : "async"}
        className={cn("block h-auto w-full", className)}
      />
    </picture>
  );
}

/** A phone: dark bezel, rounded screen. */
export function PhoneFrame({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("rounded-[1.4rem] bg-device p-[3.5%] shadow-device ring-1 ring-line-2 sm:rounded-[2.4rem]", className)}>
      <div className="overflow-hidden rounded-[1.05rem] sm:rounded-[1.9rem]">{children}</div>
    </div>
  );
}

/** A laptop window: thin title bar with three dots, rounded corners. */
export function WindowFrame({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-xl bg-surface shadow-device ring-1 ring-line-2", className)}>
      <div aria-hidden className="flex h-7 items-center gap-1.5 bg-sunken px-3">
        {[0, 1, 2].map((i) => (
          <span key={i} className="size-2.5 rounded-full bg-line-2" />
        ))}
      </div>
      {children}
    </div>
  );
}
