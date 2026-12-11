// src/yard/sqlstat-group.ts
// The catalog's MySQL Top SQL queries (mxql/v2/db/db_mysql_sqlstat_top_*)
// return one row per collection interval, so a statement that ran all hour
// shows as many small rows and loses to one long single run. The console's
// Top SQL screen sums per statement over the window. Measured 2026-12-11
// (one MySQL project, one hour): with the GROUP below the top 8 matched the
// console exactly; without it the console's #1 (48 over 31 runs) was split
// into rows of 2–4.
//
// MySQL only: other engines name their columns differently and are unverified.

const SUM = ["elapsed_time", "execute_count"];
const MAX = ["elapsed_max"];
const KEY = ["oname", "query_hash"];
const LAST = ["datname", "usename", "client_hostname"];
const KNOWN = new Set([...SUM, ...MAX, ...KEY, ...LAST]);

/** Path → grouped MXQL, or null when the path is not a MySQL Top SQL query or its columns are unknown. */
export function groupSqlstat(path: string, raw: string): string | null {
  if (!/(^|\/)db_mysql_sqlstat_top_/.test(path)) return null;
  const sel = raw.match(/^\s*SELECT\s*\[([^\]]*)\]\s*$/m);
  const unfold = raw.match(/^\s*UNFOLD\s*\[[^\]]*\]\s*$/m);
  if (!sel || !unfold) return null;
  const cols = sel[1].split(",").map((c) => c.trim()).filter(Boolean);
  if (!cols.every((c) => KNOWN.has(c)) || !KEY.every((k) => cols.includes(k))) return null;
  const sum = SUM.filter((c) => cols.includes(c));
  const max = MAX.filter((c) => cols.includes(c));
  const last = LAST.filter((c) => cols.includes(c));
  const steps = [
    // datname / usename / client_hostname arrive as hashes the API does not resolve; they read as numbers, so drop them.
    ...(last.length ? [`DELETE [${last.join(", ")}]`] : []),
    `GROUP {pk:[${KEY.join(", ")}], merge:[${[...sum, ...max].join(", ")}]}`,
    ...(sum.length ? [`UPDATE {key:[${sum.join(", ")}], value:sum}`] : []),
    ...max.map((c) => `UPDATE {key:${c}, value:max}`),
  ];
  return raw.replace(unfold[0], `${unfold[0]}\n${steps.join("\n")}`);
}
