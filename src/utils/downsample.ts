// src/utils/downsample.ts
// Buckets a time series into fixed intervals per entity, so an hour of 5-second
// rows (720 per agent) reads as 60 one-minute rows with avg / min / max.
//
// Done in the MCP, not in MXQL: path queries are expanded on the server and
// cannot be rewritten, and the catalog's own GROUP steps differ per query.

import { parseDuration } from "./time.js";

type Row = Record<string, unknown>;

/** Numeric columns that identify a row rather than measure something. */
const IDENTITY_NUMERIC = /^(oid|pcode|okind|onode|stime|etime|_id_|.*_hash|.*Hash)$/;
/**
 * Server bookkeeping other than the entity columns (_rows_ on tx_error_okind):
 * neither a metric nor part of the entity, or a value that varies per row would
 * split one series into many. Dropped from the output.
 */
const BOOKKEEPING = /^_(?!id_$|name_$)/;

export interface Downsampled {
  /** A `_head_` row (units carried to _min/_max) followed by one row per entity and bucket. */
  rows: Row[];
  /** Rows that went in. */
  inputRows: number;
  /** Metric columns that were averaged. */
  metrics: string[];
  /** Time of the last input row. */
  lastTime: number;
  /** Set when the input was cut: start of the dropped partial bucket, where a next call should begin. */
  cutAt?: number;
}

/**
 * Returns null when the rows have no numeric `time` (not a time series) or no
 * metric column. Entity = every non-metric column except time, so _id_, oid,
 * oname, mount point and the like keep series apart.
 */
export function downsampleRows(result: Row[], bucketMs: number, inputCut = false): Downsampled | null {
  const head = result.find((r) => r["_head_"]);
  const data = result.filter((r) => !r["_head_"] && !r["error"]);
  if (!data.some((r) => typeof r["time"] === "number")) return null;

  const metrics = new Set<string>();
  for (const r of data) {
    for (const [k, v] of Object.entries(r)) {
      if (k !== "time" && typeof v === "number" && !IDENTITY_NUMERIC.test(k) && !BOOKKEEPING.test(k)) metrics.add(k);
    }
  }
  if (metrics.size === 0) return null;
  const metricList = [...metrics];

  interface Acc {
    time: number;
    entity: Row;
    n: number;
    sum: Record<string, number>;
    cnt: Record<string, number>;
    min: Record<string, number>;
    max: Record<string, number>;
  }
  const buckets = new Map<string, Acc>();
  let lastTime = -Infinity;
  for (const r of data) {
    const t = r["time"];
    if (typeof t !== "number") continue;
    lastTime = Math.max(lastTime, t);
    const start = Math.floor(t / bucketMs) * bucketMs;
    const entity: Row = {};
    for (const [k, v] of Object.entries(r)) {
      if (k !== "time" && !metrics.has(k) && !BOOKKEEPING.test(k)) entity[k] = v;
    }
    const ek = JSON.stringify(entity);
    const key = `${start}|${ek}`;
    let a = buckets.get(key);
    if (!a) {
      a = { time: start, entity, n: 0, sum: {}, cnt: {}, min: {}, max: {} };
      buckets.set(key, a);
    }
    a.n++;
    for (const m of metricList) {
      const v = r[m];
      if (typeof v !== "number" || !Number.isFinite(v)) continue;
      a.sum[m] = (a.sum[m] ?? 0) + v;
      a.cnt[m] = (a.cnt[m] ?? 0) + 1;
      a.min[m] = Math.min(a.min[m] ?? Infinity, v);
      a.max[m] = Math.max(a.max[m] ?? -Infinity, v);
    }
  }

  // A cut input stops inside its last bucket; that bucket's avg / max would read
  // as whole. Drop it and point the next call at its start.
  const cutAt = inputCut ? Math.floor(lastTime / bucketMs) * bucketMs : undefined;
  const out: Row[] = [...buckets.values()]
    .filter((a) => cutAt === undefined || a.time < cutAt)
    .sort((x, y) => x.time - y.time)
    .map((a) => {
      const row: Row = { time: a.time, ...a.entity };
      for (const m of metricList) {
        if (!a.cnt[m]) continue;
        row[m] = a.sum[m] / a.cnt[m];
        row[`${m}_min`] = a.min[m];
        row[`${m}_max`] = a.max[m];
      }
      row["samples"] = a.n;
      return row;
    });

  // Carry units (Format A head: {_head_: {cpu: "P"}}) to the new columns
  const types: Record<string, string> = {};
  const hv = head?.["_head_"];
  if (hv && typeof hv === "object") {
    for (const [k, v] of Object.entries(hv as Record<string, string>)) {
      const bare = k.replace(/\$$/, "");
      types[bare] = v;
      if (metrics.has(bare)) {
        types[`${bare}_min`] = v;
        types[`${bare}_max`] = v;
      }
    }
  }
  // The record interval is recordSpacing(), measured once by the caller
  return { rows: [{ _head_: types }, ...out], inputRows: data.length, metrics: metricList, lastTime, cutAt };
}

/**
 * Spacing of time-series rows: median over series (_id_ / oid / oname) of
 * each series' smallest gap. 5000 for raw data; 300000 or 3600000 when the
 * server answered a long window with rollups. Undefined without two times.
 */
export function recordSpacing(result: Row[]): number | undefined {
  const times = new Map<string, number[]>();
  for (const r of result) {
    const t = r["time"];
    if (r["_head_"] || typeof t !== "number") continue;
    const k = String(r["_id_"] ?? r["oid"] ?? r["oname"] ?? r["_name_"] ?? "");
    (times.get(k) ?? times.set(k, []).get(k)!).push(t);
  }
  const gaps = [...times.values()]
    .map((ts) => {
      ts.sort((a, b) => a - b);
      let g = Infinity;
      for (let i = 1; i < ts.length; i++) if (ts[i] > ts[i - 1]) g = Math.min(g, ts[i] - ts[i - 1]);
      return g;
    })
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  return gaps.length ? gaps[Math.floor(gaps.length / 2)] : undefined;
}

/**
 * Longest window a catalog query reads raw data for: the first entry of its
 * category map, e.g. CATEGORY {"server_disk":1h, "server_disk{m5}":3d, ...} → "1h".
 */
export function rawWindowOf(mxql: string | undefined): string | undefined {
  const raw = categoryEntries(mxql)?.[0][1];
  return raw === "unlimit" ? undefined : raw;
}

/** "5-minute", "1-hour" */
export function spacingLabel(ms: number): string {
  return ms % 3_600_000 === 0 ? `${ms / 3_600_000}-hour` : ms % 60_000 === 0 ? `${ms / 60_000}-minute` : `${Math.round(ms / 1000)}-second`;
}

/**
 * The query's category map as [rollup modifier or undefined, duration] pairs, raw first:
 * {"x":1h, "x{m5}":3d, "x{h1}":unlimit} → [[undefined,"1h"],["m5","3d"],["h1","unlimit"]].
 * Keys and durations may be quoted with " or ' ("2h" in the LLM queries). Undefined unless the
 * map has a raw entry first and at least one rollup. The map holds braces of its own ("x{m5}"),
 * so the rest of the CATEGORY line is taken.
 */
function categoryEntries(mxql: string | undefined): Array<[string | undefined, string]> | undefined {
  const body = mxql?.match(/CATEGORY\s*\{(.*)\}\s*$/m)?.[1];
  if (!body) return undefined;
  const entries = [...body.matchAll(/["'][^"'{]+(?:\{(\w+)\})?["']\s*:\s*["']?([0-9]+[smhdw]|unlimit)/g)]
    .map((m) => [m[1], m[2]] as [string | undefined, string]);
  return entries.length >= 2 && !entries[0][0] ? entries : undefined;
}

const ROLLUP_LABEL: Record<string, string> = { m5: "5-minute rollup", h1: "1-hour rollup" };

/**
 * The category map in words, from the query's own CATEGORY line:
 * {"app_counter":6h, "app_counter{m5}":3d, "app_counter{h1}":unlimit} →
 * "raw data for windows up to 6h, `{m5}` (5-minute rollup) up to 3d, `{h1}` (1-hour rollup) beyond".
 * A fixed "{m5} past 1h" text was wrong for APM counters (6h), 2026-12-11. Undefined when it does not parse.
 */
export function categoryWindows(mxql: string | undefined): string | undefined {
  const only = onlyRollup(mxql);
  if (only) return `only \`{${only}}\` (${ROLLUP_LABEL[only] ?? "rollup"}) records, at any window`;
  const entries = categoryEntries(mxql);
  if (!entries) return undefined;
  return entries
    .map(([mod, dur], i) => {
      // The raw interval differs by category (5s for most, 15s for active transactions), so not "5-second"
      const what = i === 0 || !mod ? "raw data" : `\`{${mod}}\` (${ROLLUP_LABEL[mod] ?? "rollup"})`;
      const upTo = dur === "unlimit" ? "beyond" : i === 0 ? `for windows up to ${dur}` : `up to ${dur}`;
      return `${what} ${upTo}`;
    })
    .join(", ");
}

/**
 * The rollup a query always reads when its category map names only one, e.g.
 * CATEGORY app_counter{m5} or CATEGORY { "app_counter{h1}":unlimit } → "m5" / "h1". 80 catalog queries (2026-12-11).
 */
export function onlyRollup(mxql: string | undefined): string | undefined {
  const line = mxql?.match(/^\s*CATEGORY\s+(.*)$/m)?.[1]?.trim();
  if (!line) return undefined;
  const names = [...line.matchAll(/["']?([\w.-]+)(?:\{(\w+)\})?["']?\s*(?::\s*["']?(?:[0-9]+[smhdw]|unlimit)["']?)?/g)].filter((m) => m[1]);
  return names.length === 1 ? names[0][2] : undefined;
}

const ROLLUP_MS: Record<string, number> = { m5: 300_000, h1: 3_600_000 };

/**
 * Record interval the server will return for a window, from the query's CATEGORY map:
 * {"server_disk":1h, "server_disk{m5}":3d, "server_disk{h1}":unlimit} and a 4-day window → 1 hour.
 * Undefined for raw data or a map that does not parse. Used when the rows cannot show it
 * (all at one time when the limit cut them: a 4-day query still read "5s bucket", 2026-12-11).
 */
export function expectedSpacing(mxql: string | undefined, windowMs: number): number | undefined {
  const only = onlyRollup(mxql);
  if (only) return ROLLUP_MS[only];
  const entries = categoryEntries(mxql);
  if (!entries) return undefined;
  for (const [mod, dur] of entries) {
    if (dur === "unlimit" || windowMs <= parseDuration(dur)) return mod ? ROLLUP_MS[mod] : undefined;
  }
  // Past the last limit with no "unlimit" entry the last tier still applies
  const last = entries[entries.length - 1][0];
  return last ? ROLLUP_MS[last] : undefined;
}
