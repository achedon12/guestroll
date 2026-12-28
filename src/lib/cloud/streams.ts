import "server-only";
import type { Readable } from "node:stream";

/**
 * Lets go of a file stream, sent or not. The stream gets an error listener
 * first: its file may still be opening (the open waits in libuv's thread pool,
 * busy with image work), and a photo deleted in the meantime would otherwise
 * end in an `error` event nobody listens to, which takes the process down.
 */
export function discard(stream: Readable): void {
  stream.on("error", () => {});
  stream.destroy();
}
