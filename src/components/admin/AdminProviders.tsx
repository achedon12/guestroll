"use client";

import type { ReactNode } from "react";
import { ConfirmProvider, NoticeProvider } from "@/components/ui";

/** The one notice region and the one confirmation dialog of the admin panel. */
export function AdminProviders({ children }: { children: ReactNode }) {
  return (
    <NoticeProvider>
      <ConfirmProvider>{children}</ConfirmProvider>
    </NoticeProvider>
  );
}
