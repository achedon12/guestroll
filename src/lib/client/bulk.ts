import { api, ApiError } from "./api";

import { BULK_CHUNK } from "@/lib/constants";

export { BULK_CHUNK };

/**
 * A bulk run that stopped part way. `done` is what the server reported as changed
 * before the failing chunk; `sent` lists the ids of the chunks it accepted (a row
 * already in the target state counts in `sent` but not in `done`).
 */
export class BulkError extends ApiError {
  constructor(
    code: string,
    details: Record<string, string> | undefined,
    readonly done: number,
    readonly sent: readonly string[] = [],
  ) {
    super(code, details);
  }
}

/**
 * Sends `{ action, ids }` in chunks the server accepts, one after the other, and
 * returns the total the server reports as changed. A failing chunk stops the run.
 * `extra` adds fields to a chunk's body; `onResult` sees each chunk's answer.
 */
export async function runBulk(
  url: string,
  action: string,
  ids: readonly string[],
  extra?: (chunk: readonly string[]) => Record<string, unknown>,
  onResult?: (result: Record<string, unknown>) => void,
): Promise<number> {
  let done = 0;
  for (let i = 0; i < ids.length; i += BULK_CHUNK) {
    try {
      const chunk = ids.slice(i, i + BULK_CHUNK);
      const result = await api<{ changed?: number } & Record<string, unknown>>(url, { body: { ...extra?.(chunk), action, ids: chunk } });
      done += result.changed ?? 0;
      onResult?.(result);
    } catch (error) {
      const cause = error instanceof ApiError ? error : new ApiError("generic");
      throw new BulkError(cause.code, cause.details, done, ids.slice(0, i));
    }
  }
  return done;
}
