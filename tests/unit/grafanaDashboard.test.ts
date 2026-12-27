import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The dashboard shipped with the docs (docs/configuration.md#metrics) must only
// query metrics /api/metrics serves: read both files as text, no Grafana needed.
const root = join(__dirname, "..", "..");
const dashboard = JSON.parse(readFileSync(join(root, "docs/public/grafana-dashboard.json"), "utf8"));
const source = readFileSync(join(root, "src/lib/metrics.ts"), "utf8");

/** Metric names and types declared in metrics.ts, from its `{ name: "…", help: "…", type: "…" }` literals. */
const declared = new Map<string, string>(
  [...source.matchAll(/name:\s*"(guestroll_[a-z0-9_]+)",\s*help:\s*"(?:[^"\\]|\\.)*",\s*type:\s*"(gauge|counter)"/g)].map((m) => [m[1], m[2]]),
);
/** Label names metrics.ts sets on its samples, plus the ones Prometheus adds on scrape. */
const labels = new Set(["instance", "job", ...[...source.matchAll(/labels:\s*\{\s*([a-z_]+)\s*[:,}]/g)].map((m) => m[1])]);

interface Panel {
  type: string;
  title: string;
  datasource?: { type: string; uid: string };
  targets?: { expr: string; datasource?: { uid: string } }[];
  panels?: Panel[];
}
const panels: Panel[] = (dashboard.panels as Panel[]).flatMap((p) => [p, ...(p.panels ?? [])]);
const targets = panels.flatMap((p) => (p.targets ?? []).map((t) => ({ panel: p.title, ...t })));
const exprs = [...targets.map((t) => t.expr), ...dashboard.templating.list.map((v: { definition?: string }) => v.definition ?? "")];
const referenced = (expr: string) => [...expr.matchAll(/\bguestroll_[a-z0-9_]+\b/g)].map((m) => m[0]);

describe("Grafana dashboard", () => {
  it("finds the metric list in metrics.ts", () => {
    // a reshaped metrics.ts must fail here, not silently pass the checks below
    expect(declared.size).toBeGreaterThanOrEqual(10);
    expect(declared.get("guestroll_photos")).toBe("gauge");
    expect(labels).toContain("status");
    expect(labels).toContain("version");
  });

  it("only queries metrics that exist", () => {
    const used = new Set(exprs.flatMap(referenced));
    expect(used.size).toBeGreaterThan(0);
    for (const name of used) expect(declared.has(name), `${name} is not in src/lib/metrics.ts`).toBe(true);
  });

  it("covers photos, the queues, storage, backups, version and uptime", () => {
    const used = new Set(exprs.flatMap(referenced));
    for (const name of [
      "guestroll_photos",
      "guestroll_mail_queue",
      "guestroll_webhook_queue",
      "guestroll_cloud_exports",
      "guestroll_storage_free_bytes",
      "guestroll_storage_total_bytes",
      "guestroll_backup_last_success",
      "guestroll_backup_last_run_timestamp_seconds",
      "guestroll_info",
      "guestroll_uptime_seconds",
    ])
      expect(used, name).toContain(name);
  });

  it("uses rate() or increase() on counters only", () => {
    for (const { panel, expr } of targets) {
      for (const name of referenced(expr)) {
        const wrapped = new RegExp(`\\b(rate|irate|increase)\\(\\s*${name}\\b`).test(expr);
        if (declared.get(name) === "counter") expect(wrapped, `${panel}: ${name} is a counter`).toBe(true);
        else expect(wrapped, `${panel}: ${name} is a gauge`).toBe(false);
      }
    }
  });

  it("only filters on labels the metrics have", () => {
    for (const { panel, expr } of targets) {
      for (const selector of expr.matchAll(/guestroll_[a-z0-9_]+\{([^}]*)\}/g)) {
        for (const m of selector[1].matchAll(/([a-z_]+)\s*(=~|!~|!=|=)/g)) expect(labels, `${panel}: label ${m[1]}`).toContain(m[1]);
      }
      for (const m of expr.matchAll(/\b(?:by|without)\s*\(([^)]*)\)/g)) {
        for (const label of m[1].split(",").map((s) => s.trim())) expect(labels, `${panel}: label ${label}`).toContain(label);
      }
    }
  });

  it("imports with a Prometheus data source variable", () => {
    expect(dashboard.__inputs).toEqual([expect.objectContaining({ name: "DS_PROMETHEUS", type: "datasource", pluginId: "prometheus" })]);
    const variable = dashboard.templating.list.find((v: { name: string }) => v.name === "datasource");
    expect(variable).toMatchObject({ type: "datasource", query: "prometheus", current: { value: "${DS_PROMETHEUS}" } });
    for (const p of panels.filter((p) => p.type !== "row")) {
      expect(p.datasource, p.title).toEqual({ type: "prometheus", uid: "${datasource}" });
      for (const t of p.targets ?? []) expect(t.datasource?.uid, p.title).toBe("${datasource}");
    }
    expect(dashboard.id).toBeNull();
    expect(dashboard.schemaVersion).toBeGreaterThanOrEqual(39);
  });

  it("gives every panel a unique id", () => {
    const ids = panels.map((p) => (p as unknown as { id: number }).id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
