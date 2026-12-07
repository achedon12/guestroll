import net from "node:net";

/**
 * How long each address of a host gets to connect before Node tries the next
 * one (its "network family autoselection"). Node's own default is 250 ms on
 * Node 22: with the CPU busy resizing photos, an S3 endpoint's addresses can
 * all miss it and the upload fails. Five seconds still moves on from a dead
 * address, without failing a busy server.
 */
export const CONNECT_ATTEMPT_TIMEOUT_MS = 5000;

// Double quotes may wrap the flag (`docker run --env-file` keeps them): Node reads it
// all the same. Node ignores a single-quoted one, so that doesn't count as set.
const FLAG = /(?:^|[\s"])--network[-_]family[-_]autoselection[-_]attempt[-_]timeout(?:[=\s"]|$)/;

/** Whether the timeout was given to Node itself, on its command line or in NODE_OPTIONS. */
export function attemptTimeoutSetByUser(execArgv: readonly string[], nodeOptions = ""): boolean {
  return [...execArgv, nodeOptions].some((arg) => FLAG.test(arg));
}

/**
 * Raises the default connect attempt timeout for every outgoing connection of
 * the process, `fetch` included (S3, webhooks, cloud export), unless it was set
 * with `--network-family-autoselection-attempt-timeout`. Returns the value in effect.
 */
export function raiseConnectAttemptTimeout(execArgv: readonly string[] = process.execArgv, nodeOptions = process.env.NODE_OPTIONS ?? ""): number {
  if (!attemptTimeoutSetByUser(execArgv, nodeOptions)) net.setDefaultAutoSelectFamilyAttemptTimeout(CONNECT_ATTEMPT_TIMEOUT_MS);
  return net.getDefaultAutoSelectFamilyAttemptTimeout();
}
