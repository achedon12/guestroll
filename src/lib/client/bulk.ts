import { api, ApiError } from "./api";

/** The server takes at most this many ids per bulk request (see the admin photos and messages routes). */
export const BULK_CHUNK = 500;

/** A bulk run that stopped part way: `done` items were changed before the failing chunk. */
export class BulkError extends ApiError {
  constructor(
    code: string,
    details: Record<string, string> | undefined,
    readonly done: number,
  ) {
    super(code, details);
  }
}

/**
 * Sends `{ action, ids }` in chunks the server accepts, one after the other, and
 * returns the total the server reports as changed. A failing chunk stops the run.
 */
export async function runBulk(url: string, action: string, ids: readonly string[]): Promise<number> {
  let done = 0;
  for (let i = 0; i < ids.length; i += BULK_CHUNK) {
    try {
      const result = await api<{ changed?: number }>(url, { body: { action, ids: ids.slice(i, i + BULK_CHUNK) } });
      done += result.changed ?? 0;
    } catch (error) {
      const cause = error instanceof ApiError ? error : new ApiError("generic");
      throw new BulkError(cause.code, cause.details, done);
    }
  }
  return done;
}
