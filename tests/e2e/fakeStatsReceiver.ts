import { execFileSync } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

/**
 * A stand-in for the anonymous statistics receiver: an https server on
 * 127.0.0.1 with a certificate made for the run, following the receiver's
 * contract as Guestroll sends it (`POST /v1/ping`, JSON with exactly
 * instance, version, arch and the seven usage fields, each one of its
 * documented values: 204, anything else: 400), and recording every request
 * it gets, headers and body included. Stricter than the real receiver, which
 * drops an unknown usage value: here it fails the test, so the suite proves
 * nothing else is sent.
 *
 * The app under test trusts the certificate through NODE_EXTRA_CA_CERTS
 * (`env`), Node's own setting: STATS_URL keeps its production rules (https
 * only), nothing in the app is relaxed for the tests.
 */

export interface StatsRequest {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const KEYS = ["instance", "version", "arch", "deploy", "updater", "storage", "mail", "sso", "backups", "events"];

/** The validation: exactly the ten keys, each in its form, booleans as JSON booleans. */
function valid(request: StatsRequest): boolean {
  if (request.method !== "POST" || request.path !== "/v1/ping") return false;
  if (!String(request.headers["content-type"] ?? "").startsWith("application/json")) return false;
  try {
    const body = JSON.parse(request.body) as Record<string, unknown>;
    if (!body || typeof body !== "object" || Array.isArray(body)) return false;
    if (Object.keys(body).sort().join() !== [...KEYS].sort().join()) return false;
    const oneOf = (value: unknown, values: string[]) => typeof value === "string" && values.includes(value);
    return (
      typeof body.instance === "string" &&
      UUID_V4.test(body.instance) &&
      typeof body.version === "string" &&
      /^\d+\.\d+\.\d+$/.test(body.version) &&
      oneOf(body.arch, ["amd64", "arm64", "other"]) &&
      oneOf(body.deploy, ["docker", "other"]) &&
      oneOf(body.storage, ["local", "s3"]) &&
      oneOf(body.events, ["0", "1-5", "6-20", "21+"]) &&
      [body.updater, body.mail, body.sso, body.backups].every((value) => typeof value === "boolean")
    );
  } catch {
    return false;
  }
}

export async function startFakeStatsReceiver() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guestroll-stats-"));
  const key = path.join(dir, "key.pem");
  const cert = path.join(dir, "cert.pem");
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "1",
    "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", key, "-out", cert,
  ], { stdio: "ignore" });

  const requests: StatsRequest[] = [];
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const request: StatsRequest = { method: req.method ?? "", path: new URL(req.url ?? "/", "https://127.0.0.1").pathname, headers: req.headers, body: Buffer.concat(chunks).toString("utf8") };
      requests.push(request);
      res.writeHead(valid(request) ? 204 : 400).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    origin,
    requests,
    /** What the app's process needs to reach it: the receiver's address, and trust in its certificate. */
    env: { STATS_URL: origin, NODE_EXTRA_CA_CERTS: cert },
    /** Whether a request follows the contract (the receiver answered 204). */
    valid,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
        fs.rmSync(dir, { recursive: true, force: true });
      }),
  };
}

export type FakeStatsReceiver = Awaited<ReturnType<typeof startFakeStatsReceiver>>;
