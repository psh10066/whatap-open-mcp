// src/yard/column-filter.ts
// Equality filters on a catalog query's own columns, applied on the server.
// Many queries return one row per sub-entity with no $variable to pick one:
// server_disk_usedPercent has a row per mount, so a question about "/" got
// "/boot" too and twice the rows against the limit (2026-12-11). A param
// named after a SELECT column (e.g. {"$mountPoint": "/"}) becomes
// FILTER {key:mountPoint, value:"/"} right after SELECT, before the query
// deletes or renames the column. Checked live: 480 rows → 240, "/" only.

export interface ColumnFiltered {
  mql: string;
  /** column → value actually applied */
  applied: Record<string, string>;
  /** params left for the query's own $variables */
  params: Record<string, string> | undefined;
}

export function applyColumnFilters(raw: string, params: Record<string, string> | undefined): ColumnFiltered {
  const none = { mql: raw, applied: {}, params };
  if (!params) return none;
  const sel = raw.match(/^[ \t]*SELECT\s*\[([^\]]*)\][ \t]*$/m);
  if (!sel) return none;
  const cols = new Set(sel[1].split(",").map((c) => c.trim()));
  const applied: Record<string, string> = {};
  const rest: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    const name = k.replace(/^\$/, "");
    // A query's own variable ($oid, $field, …) stays a parameter
    if (cols.has(name) && !new RegExp(`\\$${name}\\b`).test(raw)) applied[name] = String(v);
    else rest[k] = v;
  }
  if (Object.keys(applied).length === 0) return none;
  const filters = Object.entries(applied).map(([c, v]) => `FILTER {key:${c}, value:${JSON.stringify(v)}}`);
  return {
    mql: raw.replace(sel[0], `${sel[0]}\n${filters.join("\n")}`),
    applied,
    params: Object.keys(rest).length ? rest : undefined,
  };
}

/**
 * Columns a caller can filter on with applyColumnFilters: the SELECT columns
 * that are not one of the query's $variables, minus time and the metric
 * columns named in `metrics` (equality on a measurement is not useful).
 * Listed by describe_query: a subagent found $mountPoint only by guessing
 * from output field names (2026-12-11).
 */
export function filterableColumns(raw: string, metrics: string[] = []): string[] {
  const sel = raw.match(/^[ \t]*SELECT\s*\[([^\]]*)\][ \t]*$/m);
  if (!sel) return [];
  // HEADER keys carry a "$" marker (usedPercent$); queries without HEADER name no metrics at all
  const skip = new Set(["time", ...metrics.map((m) => m.replace(/\$$/, ""))]);
  const MEASURE = /(time|count|max|min|sum|avg|percent|pct|rate|bytes|bps|iops|_ms)$/i;
  return sel[1]
    .split(",")
    .map((c) => c.trim())
    .filter((c) => c && !c.startsWith("$") && !skip.has(c) && !MEASURE.test(c) && !new RegExp(`\\$${c}\\b`).test(raw));
}
