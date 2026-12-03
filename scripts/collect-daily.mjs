#!/usr/bin/env node
// Daily collector: reads one llm-hub instance over its HTTP API and writes a dated snapshot.
// Read-only. Makes no model call. Standard library only (Node 22+).
//
// Usage: node scripts/collect-daily.mjs [--base http://127.0.0.1:8888] [--out DIR] [--range 1d]
// Env:   LLM_HUB_URL, LLM_HUB_KEY (sent as Bearer when auth is on), LLM_HUB_COLLECT_DIR
//
// Writes:
//   <out>/<YYYY-MM-DD>.json   every endpoint's answer (or its error), for this run
//   <out>/history.jsonl       one summary line per run, for trends
// Exit 0 when /healthz answers ok, 1 otherwise.
import { mkdirSync, appendFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const DEFAULTS = {
  base: process.env.LLM_HUB_URL || "http://127.0.0.1:8888",
  out: process.env.LLM_HUB_COLLECT_DIR || join(homedir(), ".llm-hub", "collect"),
  range: "1d",
};

/** Reads `--name value` pairs into an object. Unknown flags throw. */
export function parseArgs(argv) {
  const args = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!/^--(base|out|range)$/.test(key)) throw new Error(`unknown argument '${key}'`);
    const value = argv[(i += 1)];
    if (value === undefined) throw new Error(`${key} needs a value`);
    args[key.slice(2)] = value;
  }
  return args;
}

/** The endpoints one run reads. `range` applies to the windowed ones. */
export function endpoints(range) {
  return [
    { name: "healthz", path: "/healthz", text: true },
    { name: "stats", path: `/api/stats?range=${range}` },
    { name: "errors", path: `/api/errors?range=${range}` },
    { name: "smart_auto_health", path: "/api/smart-auto/health" },
    { name: "copilot_usage", path: "/api/copilot/usage" },
    { name: "update", path: "/api/update" },
  ];
}

/** Trims bulky fields so the daily file stays readable: error rows, not groups. */
export function trim(name, data) {
  if (name === "errors") {
    const { recent, ...rest } = data;
    return { ...rest, groups: (data.groups ?? []).slice(0, 20) };
  }
  return data;
}

/** One summary line for history.jsonl. Missing fields become null, never a guess. */
export function summarize(date, results) {
  const get = (name) => (results[name]?.ok ? results[name].data : null);
  const stats = get("stats")?.overview ?? {};
  const errors = get("errors") ?? {};
  const quotas = get("copilot_usage")?.quotas ?? [];
  const premium = quotas.find((q) => q.id === "premium_interactions") ?? quotas[0] ?? null;
  return {
    date,
    healthy: results.healthz?.ok === true && results.healthz.data === "ok",
    requests: stats.requests ?? null,
    errors: stats.errors ?? null,
    open_errors: errors.open_errors ?? null,
    cache_hit_rate_pct: stats.cache_hit_rate_pct ?? null,
    p95_ms: stats.p95_ms ?? null,
    ttft_p95_ms: stats.ttft_p95_ms ?? null,
    copilot_remaining_pct: premium?.remainingPercentage ?? null,
    version: get("update")?.current_version ?? null,
  };
}

async function fetchOne(base, key, endpoint) {
  const headers = key ? { authorization: `Bearer ${key}` } : {};
  try {
    const response = await fetch(base + endpoint.path, { headers, signal: AbortSignal.timeout(15000) });
    const body = endpoint.text ? await response.text() : await response.json();
    if (!response.ok) return { ok: false, status: response.status, error: String(body).slice(0, 300) };
    return { ok: true, status: response.status, data: endpoint.text ? body.trim() : trim(endpoint.name, body) };
  } catch (error) {
    return { ok: false, status: null, error: String(error.message ?? error) };
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const key = process.env.LLM_HUB_KEY || "";
  const now = new Date();
  const date = now.toISOString().slice(0, 10);

  const list = endpoints(args.range);
  const answers = await Promise.all(list.map((endpoint) => fetchOne(args.base, key, endpoint)));
  const results = Object.fromEntries(list.map((endpoint, i) => [endpoint.name, answers[i]]));

  mkdirSync(args.out, { recursive: true });
  const snapshot = { collected_at: now.toISOString(), base: args.base, range: args.range, results };
  writeFileSync(join(args.out, `${date}.json`), JSON.stringify(snapshot, null, 2) + "\n");
  const summary = summarize(date, results);
  appendFileSync(join(args.out, "history.jsonl"), JSON.stringify(summary) + "\n");

  console.log(JSON.stringify(summary));
  process.exit(summary.healthy ? 0 : 1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
