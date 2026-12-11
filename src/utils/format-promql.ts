import { kstRange } from "./format.js";
// src/utils/format-promql.ts
// Formatter for PromQL/OpenMetrics results.
// Groups rows by label set and presents as labeled time series.

export interface PromqlFormatOptions {
  title?: string;
  maxRows?: number;
  maxSeries?: number;
  queryMeta?: { stime: number; etime: number };
}

/** Known label columns to exclude from metric grouping key. */
const META_KEYS = new Set([
  "time", "value", "_head_", "_id_", "_name_", "_type_", "_rows_", "error",
]);

/** Format PromQL results grouped by label set. */
export function formatPromqlResponse(
  data: unknown,
  options: PromqlFormatOptions = {}
): string {
  const { title, maxRows = 500, maxSeries = 20, queryMeta } = options;
  const lines: string[] = [];

  if (title) {
    lines.push(`## PromQL: ${title}`, "");
  }

  if (!Array.isArray(data) || data.length === 0) {
    return lines.concat("No OpenMetrics data found for the specified time range.").join("\n");
  }

  const allRows = data as Record<string, unknown>[];

  // Filter metadata rows
  const dataRows = allRows.filter(
    (row) => !row["_head_"] && !row["error"]
  );

  if (dataRows.length === 0) {
    return lines.concat("No OpenMetrics data found for the specified time range.").join("\n");
  }

  // Detect label columns (everything except time, value, and meta)
  const labelKeys = new Set<string>();
  for (const row of dataRows.slice(0, 50)) {
    for (const key of Object.keys(row)) {
      if (!META_KEYS.has(key)) labelKeys.add(key);
    }
  }

  // Determine result type
  const hasTime = dataRows.some((r) => "time" in r);
  const hasValue = dataRows.some((r) => "value" in r);

  // Group by label set
  const groups = new Map<string, Record<string, unknown>[]>();
  const groupLabels = new Map<string, Record<string, string>>();

  for (const row of dataRows.slice(0, maxRows)) {
    const labels: Record<string, string> = {};
    for (const key of labelKeys) {
      if (key !== "value" && key !== "time" && row[key] != null) {
        labels[key] = String(row[key]);
      }
    }
    const key = Object.entries(labels)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join(",");

    if (!groups.has(key)) {
      groups.set(key, []);
      groupLabels.set(key, labels);
    }
    groups.get(key)!.push(row);
  }

  // One point per series is an instant vector, not a matrix (a plain query is evaluated at the window end)
  const onePointEach = [...groups.values()].every((r) => r.length <= 1);
  const resultType = hasTime && groups.size > 0 && !onePointEach ? "matrix" : hasValue ? "vector" : "scalar";

  // Header
  lines.push(
    `**Result**: ${resultType} | **Series**: ${groups.size} | **Rows**: ${dataRows.length}${dataRows.length >= maxRows ? "+ (limit reached, more rows exist)" : ""}`
  );
  if (queryMeta) {
    lines.push(
      `**Period**: ${fmtTime(queryMeta.stime)} → ${fmtTime(queryMeta.etime)}${kstRange(queryMeta.stime, queryMeta.etime)}`
    );
  }
  // Measured 2026-12-11: OPENMX evaluates the expression once, at etime, so a
  // plain query over an hour returns one point per series. Say so, or the last
  // value reads as the whole window.
  // A subquery (expr[1h:10m]) returns points before stime: its range, not timeRange, sets the span.
  const times = dataRows.map((r) => r.time).filter((t): t is number => typeof t === "number");
  const first = times.length ? Math.min(...times) : NaN;
  if (queryMeta && first < queryMeta.stime - 1000) {
    const last = Math.max(...times);
    lines.push(
      `**Points span**: ${fmtTime(first)} → ${fmtTime(last)}${kstRange(first, last)} (set by the subquery range; the window only sets its end)`
    );
  }
  if (queryMeta && onePointEach && queryMeta.etime - queryMeta.stime > 60_000) {
    lines.push(
      "",
      "> **One point per series: the value at the window end**, not a series over the window. " +
        "For a series, wrap the query as a subquery, e.g. `(<query>)[1h:5m]`."
    );
  }
  if (dataRows.length >= maxRows) {
    lines.push(
      "",
      `> **Truncated at limit ${maxRows.toLocaleString("en-US")} rows.** Series or points past it are missing; raise limit or aggregate (sum by ...).`
    );
  }
  lines.push("");

  // Render each series. Points per series share the row limit (at least 20):
  // a fixed 20 cut a 1-minute series over an hour to its first 20 minutes.
  let seriesIdx = 0;
  const perSeries = Math.max(20, Math.floor(maxRows / Math.max(1, Math.min(groups.size, maxSeries))));
  // Summary covers every returned point, not only the ones shown
  const allValues: number[] = [...groups.values()]
    .flat()
    .map((r) => r.value)
    .filter((v): v is number => typeof v === "number");

  for (const [key, rows] of groups) {
    if (seriesIdx >= maxSeries) {
      lines.push(
        `(+${groups.size - maxSeries} more series truncated)`,
        ""
      );
      break;
    }

    const labels = groupLabels.get(key)!;
    const labelStr = Object.entries(labels)
      .map(([k, v]) => `${k}="${v}"`)
      .join(", ");

    lines.push(`### {${labelStr || "no labels"}}`, "");

    if (hasTime && hasValue) {
      // Time series table
      lines.push("| time | value |", "| --- | --- |");
      const shown = rows.slice(0, perSeries);
      for (const row of shown) {
        const t = typeof row.time === "number" && row.time > 1_000_000_000_000
          ? fmtTime(row.time as number)
          : String(row.time ?? "-");
        const v = typeof row.value === "number"
          ? fmtNum(row.value as number)
          : String(row.value ?? "-");
        lines.push(`| ${t} | ${v} |`);
      }
      if (rows.length > perSeries) {
        lines.push(`| ... | (${rows.length - perSeries} more rows; raise limit to see them) |`);
      }
    } else {
      // Instant vector or other format
      const colKeys = Array.from(
        new Set(rows.flatMap((r) => Object.keys(r)))
      ).filter((k) => !META_KEYS.has(k));
      if (colKeys.length > 0) {
        lines.push(`| ${colKeys.join(" | ")} |`);
        lines.push(`| ${colKeys.map(() => "---").join(" | ")} |`);
        for (const row of rows.slice(0, perSeries)) {
          lines.push(
            `| ${colKeys.map((k) => fmtCell(row[k])).join(" | ")} |`
          );
        }
      }
    }
    lines.push("");
    seriesIdx++;
  }

  // Summary stats
  if (allValues.length >= 2) {
    const min = Math.min(...allValues);
    const max = Math.max(...allValues);
    const avg = allValues.reduce((a, b) => a + b, 0) / allValues.length;
    lines.push(
      `**Summary** (${groups.size} series, ${dataRows.length} points): ` +
        `value ${fmtNum(min)}–${fmtNum(max)}, avg ${fmtNum(avg)}`
    );
  }

  return lines.join("\n");
}

/** Format OpenMetrics list (from OPENMX ls) */
export function formatOpenMetricsList(
  data: unknown,
  projectCode: number
): { lines: string[]; metrics: Array<{ name: string; type: string; suggested: string }> } {
  const lines: string[] = [];
  const metrics: Array<{ name: string; type: string; suggested: string }> = [];

  if (!Array.isArray(data) || data.length === 0) {
    return { lines, metrics };
  }

  const rows = (data as Record<string, unknown>[]).filter(
    (r) => !r["_head_"] && !r["error"] && r["metric"]
  );

  if (rows.length === 0) {
    return { lines, metrics };
  }

  // Deduplicate by metric name
  const seen = new Set<string>();
  for (const row of rows) {
    const name = String(row["metric"] ?? "");
    if (!name || seen.has(name)) continue;
    seen.add(name);

    const type = String(row["type"] ?? "gauge").toLowerCase();
    const suggested = suggestPromql(name, type);
    metrics.push({ name, type, suggested });
  }

  lines.push(`### Available OpenMetrics (${metrics.length})`, "");
  for (const m of metrics.slice(0, 30)) {
    lines.push(`- \`${m.name}\` (${m.type}) → suggested: \`${m.suggested}\``);
  }
  if (metrics.length > 30) {
    lines.push(`  (+${metrics.length - 30} more — use \`whatap_data_availability(search="keyword")\` to filter)`);
  }
  lines.push("");

  // Workflow hint
  lines.push(
    `**PromQL Workflow**: run a metric above directly:`,
    "",
    `\`whatap_query_data(projectCode=${projectCode}, query="<suggested query>")\``,
    "",
    `Common patterns: counter→\`rate(m[5m])\`, gauge→\`m\`, histogram→\`histogram_quantile(0.95, rate(m_bucket[5m]))\``,
    ""
  );

  return { lines, metrics };
}

/** Generate suggested PromQL based on metric type. */
function suggestPromql(name: string, type: string): string {
  switch (type) {
    case "counter":
      return `rate(${name}[5m])`;
    case "histogram":
      return `histogram_quantile(0.95, rate(${name}_bucket[5m]))`;
    case "summary":
      return name;
    default: // gauge, untyped
      return name;
  }
}

function fmtTime(ms: number): string {
  return new Date(ms).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

function fmtNum(n: number): string {
  if (Number.isInteger(n)) return String(n);
  if (Math.abs(n) < 0.01) return n.toExponential(2);
  return n.toFixed(2);
}

function fmtCell(v: unknown): string {
  if (v === null || v === undefined) return "-";
  if (typeof v === "number") return fmtNum(v);
  return String(v);
}
