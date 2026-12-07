import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { attemptTimeoutSetByUser, CONNECT_ATTEMPT_TIMEOUT_MS, raiseConnectAttemptTimeout } from "@/lib/network";

const initial = net.getDefaultAutoSelectFamilyAttemptTimeout();

describe("connect attempt timeout", () => {
  afterEach(() => net.setDefaultAutoSelectFamilyAttemptTimeout(initial));

  it("raises Node's default when nobody set it", () => {
    expect(raiseConnectAttemptTimeout([], "")).toBe(CONNECT_ATTEMPT_TIMEOUT_MS);
    expect(raiseConnectAttemptTimeout([], "--max-old-space-size=512")).toBe(CONNECT_ATTEMPT_TIMEOUT_MS);
  });

  it("leaves a value given on the command line or in NODE_OPTIONS alone", () => {
    net.setDefaultAutoSelectFamilyAttemptTimeout(300);
    expect(raiseConnectAttemptTimeout(["--network-family-autoselection-attempt-timeout=300"], "")).toBe(300);
    expect(raiseConnectAttemptTimeout([], "--max-old-space-size=512 --network-family-autoselection-attempt-timeout=300")).toBe(300);
  });

  it("recognizes the flag however Node accepts it", () => {
    expect(attemptTimeoutSetByUser([], "--network-family-autoselection-attempt-timeout=1000")).toBe(true);
    expect(attemptTimeoutSetByUser([], "--network-family-autoselection-attempt-timeout 1000")).toBe(true);
    expect(attemptTimeoutSetByUser([], "--network_family_autoselection_attempt_timeout=1000")).toBe(true);
    expect(attemptTimeoutSetByUser(["--network-family-autoselection-attempt-timeout", "1000"], "")).toBe(true);
    expect(attemptTimeoutSetByUser([], '"--network-family-autoselection-attempt-timeout=750"')).toBe(true);
    expect(attemptTimeoutSetByUser([], '--max-old-space-size=512 "--network-family-autoselection-attempt-timeout" "750"')).toBe(true);
  });

  it("ignores other flags that only look alike", () => {
    expect(attemptTimeoutSetByUser(["--no-network-family-autoselection"], "--enable-network-family-autoselection")).toBe(false);
    expect(attemptTimeoutSetByUser([], "--network-family-autoselection-attempt-timeoutx=1")).toBe(false);
    expect(attemptTimeoutSetByUser([], '"--no-network-family-autoselection"')).toBe(false);
    // Node ignores a single-quoted option: the default must still be raised.
    expect(attemptTimeoutSetByUser([], "'--network-family-autoselection-attempt-timeout=750'")).toBe(false);
    expect(attemptTimeoutSetByUser([], "")).toBe(false);
  });
});
