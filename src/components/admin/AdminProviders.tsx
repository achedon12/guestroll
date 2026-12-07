"use client";

import type { ReactNode } from "react";
import { ConfirmProvider, NoticeProvider } from "@/components/ui";
import { UnsavedChangesProvider } from "./UnsavedChanges";

/** The one notice region, the one confirmation dialog and the unsaved-changes guard of the admin panel. */
export function AdminProviders({ children }: { children: ReactNode }) {
  return (
    <NoticeProvider>
      <ConfirmProvider>
        <UnsavedChangesProvider>{children}</UnsavedChangesProvider>
      </ConfirmProvider>
    </NoticeProvider>
  );
}
