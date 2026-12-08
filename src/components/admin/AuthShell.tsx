import type { ReactNode } from "react";
import { Brand } from "@/components/Brand";

/**
 * The pages before the panel (sign in, accept an invitation): the home page's
 * bar with the instance's name, then one sheet with the form. On a phone the
 * sheet is the page itself, so the fields keep the whole width.
 */
export function AuthShell({ appName, title, lead, children }: { appName: string; title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <div data-admin className="flex min-h-dvh flex-col">
      <header className="mx-auto flex h-16 w-full max-w-6xl items-center px-5 sm:px-8">
        {/* A plain link: the home page is a page load away, and the sign-in page keeps next/link out of its script. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- see above */}
        <a href="/" className="flex min-h-11 min-w-0 items-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink">
          <Brand name={appName} className="min-w-0 [&>span]:truncate [&>svg]:shrink-0" />
        </a>
      </header>
      <main className="flex flex-1 items-start justify-center px-5 pt-6 pb-16 sm:items-center sm:pt-0">
        <div className="w-full max-w-[26rem] sm:rounded-2xl sm:bg-surface sm:p-8 sm:shadow-sheet sm:ring-1 sm:ring-line">
          <div className="mb-8 space-y-2">
            <h1 className="font-display text-[2.5rem] leading-[1.02] [overflow-wrap:anywhere]">{title}</h1>
            {lead && <p className="text-pretty text-ink-soft">{lead}</p>}
          </div>
          <div className="space-y-6">{children}</div>
        </div>
      </main>
    </div>
  );
}
