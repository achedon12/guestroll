/**
 * Sends files one after the other to an import endpoint (the hosts' import, a
 * photographer link), full quality. A busy server (429) is waited for as it
 * asks, a dropped connection is tried again: a few times each, then the file
 * counts as failed and the next one goes.
 */

export interface SendProgress {
  done: number;
  total: number;
  failed: number;
}

const ATTEMPTS = 4;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function sendFiles(
  files: File[],
  url: string,
  fields: Record<string, string>,
  on: { progress: (p: SendProgress) => void; error: (file: File, code: string | undefined) => void },
): Promise<SendProgress> {
  const progress: SendProgress = { done: 0, total: files.length, failed: 0 };
  on.progress({ ...progress });
  for (const file of files) {
    let code: string | undefined;
    let sent = false;
    for (let attempt = 1; attempt <= ATTEMPTS && !sent; attempt++) {
      const body = new FormData();
      body.append("photo", file, file.name);
      for (const [key, value] of Object.entries(fields)) body.append(key, value);
      const res = await fetch(url, { method: "POST", body }).catch(() => null);
      if (res?.ok) {
        sent = true;
        break;
      }
      if (!res) {
        code = "offline";
        await wait(1_000 * attempt);
        continue;
      }
      code = ((await res.json().catch(() => ({}))) as { error?: string }).error;
      if (res.status !== 429) break;
      await wait(Math.max(1, Number(res.headers.get("Retry-After")) || 2) * 1_000);
    }
    progress.done++;
    if (!sent) {
      progress.failed++;
      on.error(file, code);
    }
    on.progress({ ...progress });
  }
  return progress;
}
