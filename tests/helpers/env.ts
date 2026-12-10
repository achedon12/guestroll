import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { vi } from "vitest";

/**
 * Points DATA_DIR at a fresh temporary folder and reloads every module, so
 * config, the database and the rate limiters start from scratch. Returns the
 * folder and a cleanup function for afterEach.
 */
export async function freshEnv(extra: Record<string, string> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guestroll-test-"));
  vi.resetModules();
  // Module-level singletons live on globalThis to survive dev reloads: clear them too.
  const g = globalThis as Record<string, unknown>;
  delete g.guestrollDb;
  delete g.guestrollLimiters;
  delete g.guestrollUploadLocks;
  delete g.guestrollStorage;
  // The faces database lives in the data folder too (the face worker, stateless, stays).
  (g.guestrollFacesDb as { close(): void } | undefined)?.close();
  delete g.guestrollFacesDb;
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("ADMIN_PASSWORD", "test-admin-password");
  // Anonymous statistics: never the developer's shell settings, never towards the real receiver
  // (port 9 of 127.0.0.1 answers nothing). Tests of the ping pass their own.
  vi.stubEnv("ANONYMOUS_STATS", "");
  vi.stubEnv("STATS_URL", "https://127.0.0.1:9");
  for (const [key, value] of Object.entries(extra)) vi.stubEnv(key, value);
  return {
    dir,
    cleanup() {
      vi.unstubAllEnvs();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
