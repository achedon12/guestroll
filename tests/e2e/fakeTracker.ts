import { execFileSync } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

/**
 * A stand-in for Matomo, Plausible and Umami: an https server on 127.0.0.1
 * (with a certificate made for the run; the browser context must ignore
 * HTTPS errors) serving small scripts that behave like the real ones where
 * it matters, and recording every request it gets, headers and body
 * included. Each stub falls back to the real address, title and referrer
 * when Guestroll doesn't override them, so a leak shows up in the hits.
 */

// matomo.js: processes `_paq` like Matomo, then replaces it with an object that has `push`.
const MATOMO_JS = `(function () {
  var s = { cookies: true };
  function run(c) {
    var n = c[0];
    if (n === "setTrackerUrl") s.tracker = c[1];
    else if (n === "setSiteId") s.site = c[1];
    else if (n === "setCustomUrl") s.url = c[1];
    else if (n === "setDocumentTitle") s.title = c[1];
    else if (n === "setReferrerUrl") s.ref = c[1];
    else if (n === "disableCookies") s.cookies = false;
    else if (n === "trackPageView") {
      var p = new URLSearchParams({
        idsite: s.site, rec: "1",
        url: s.url !== undefined ? s.url : location.href,
        action_name: s.title !== undefined ? s.title : document.title,
        urlref: s.ref !== undefined ? s.ref : document.referrer,
        cookies: s.cookies ? "1" : "0"
      });
      fetch(s.tracker, { method: "POST", body: p, keepalive: true });
    }
  }
  var queue = window._paq || [];
  for (var i = 0; i < queue.length; i++) run(queue[i]);
  window._paq = { push: function () { for (var i = 0; i < arguments.length; i++) run(arguments[i]); } };
})();`;

// script.js: Umami's API (track with a function), and its automatic page view unless data-auto-track="false".
const UMAMI_JS = `(function () {
  var el = document.currentScript;
  var website = el.getAttribute("data-website-id");
  var host = el.getAttribute("data-host-url") || new URL(el.src).origin;
  function defaults() {
    return { website: website, hostname: location.hostname, url: location.pathname + location.search, title: document.title, referrer: document.referrer, language: navigator.language, screen: screen.width + "x" + screen.height };
  }
  function send(payload) {
    fetch(host + "/api/send", { method: "POST", body: JSON.stringify({ type: "event", payload: payload }), headers: { "Content-Type": "application/json" }, keepalive: true });
  }
  window.umami = { track: function (fn) { send(typeof fn === "function" ? fn(defaults()) : defaults()); } };
  if (el.getAttribute("data-auto-track") !== "false") send(defaults());
})();`;

export interface TrackerRequest {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** One page view as the tracker stored it. */
export interface Hit {
  provider: "matomo" | "plausible" | "umami";
  site: string;
  /** The address sent, reduced to its path when it is absolute. */
  path: string;
  title?: string;
  referrer: string;
  raw: string;
}

const pathOf = (url: string) => (/^https?:\/\//.test(url) ? new URL(url).pathname : url);

function toHit(request: TrackerRequest): Hit | null {
  if (request.path === "/matomo.php") {
    const p = new URLSearchParams(request.body);
    return { provider: "matomo", site: p.get("idsite") ?? "", path: pathOf(p.get("url") ?? ""), title: p.get("action_name") ?? "", referrer: p.get("urlref") ?? "", raw: request.body };
  }
  if (request.path === "/api/send") {
    const { payload } = JSON.parse(request.body) as { payload: Record<string, string> };
    return { provider: "umami", site: payload.website, path: payload.url, title: payload.title, referrer: payload.referrer, raw: request.body };
  }
  if (request.path === "/api/event") {
    const body = JSON.parse(request.body) as Record<string, string | null>;
    return { provider: "plausible", site: body.domain ?? "", path: pathOf(body.url ?? ""), referrer: body.referrer ?? "", raw: request.body };
  }
  return null;
}

export async function startFakeTracker() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guestroll-tracker-"));
  const key = path.join(dir, "key.pem");
  const cert = path.join(dir, "cert.pem");
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "1",
    "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", key, "-out", cert,
  ], { stdio: "ignore" });

  const requests: TrackerRequest[] = [];
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "https://127.0.0.1");
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      if (req.method === "OPTIONS") return res.writeHead(204).end();
      requests.push({ method: req.method ?? "", path: url.pathname, headers: req.headers, body: Buffer.concat(chunks).toString("utf8") });
      const script = url.pathname === "/matomo.js" ? MATOMO_JS : url.pathname === "/script.js" ? UMAMI_JS : null;
      if (script) return res.writeHead(200, { "Content-Type": "text/javascript" }).end(script);
      res.writeHead(url.pathname === "/api/event" ? 202 : 204).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    origin,
    requests,
    /** Page views received so far, in order. */
    hits: () => requests.map(toHit).filter((hit): hit is Hit => hit !== null),
    /** Script downloads so far. */
    scripts: () => requests.filter((r) => r.path.endsWith(".js")).map((r) => r.path),
    reset: () => void requests.splice(0),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
        fs.rmSync(dir, { recursive: true, force: true });
      }),
  };
}

export type FakeTracker = Awaited<ReturnType<typeof startFakeTracker>>;
