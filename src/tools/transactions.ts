// src/tools/transactions.ts
// whatap_transaction_summary — which transactions and which SQL took the time
// in a window, with readable names: the WhaTap UI's transaction and SQL
// statistics (yard templates mxql/apm/stat/transaction_stat* and sql_stat*,
// filled like error_stat; see src/yard/stat-adaptors.ts).
//
// Raw stat_tx / stat_sql rows are per 5 minutes per agent and carry only
// hashes; an hour of them is tens of thousands of rows. These templates group
// on the server by hash over the whole window and resolve the text (HVTEXT).

import { z } from "../mcp/schema.js";
import type { McpServer } from "../mcp/server.js";
import type { WhatapApiClient } from "../api/client.js";
import type { MxqlResult } from "../api/types.js";
import { resolveTimeWindow, requestedWindow } from "../utils/time.js";
import { PARAM_PROJECT_CODE, PARAM_STIME, PARAM_ETIME } from "../utils/descriptions.js";
import {
  classifyAndBuildError,
  appendNextSteps,
  buildServerErrorResponse,
  extractServerError,
} from "../utils/response.js";
import { MXQL_PAGE_KEY } from "../api/client.js";
import { STAT_TIMEOUT_MS, coverageOf, sqlStatQuery, statTotalMql, transactionStatQuery, type StatOrder } from "../yard/stat-adaptors.js";
import { cell, coverageNote, iso, n, pool, readCoverage, s, type Row } from "./errors.js";
import { kstRange } from "../utils/format.js";

const ORDER_LABEL: Record<StatOrder, string> = {
  time: "total time",
  count: "calls",
  error: "errors",
  max: "max time",
};

const ms = (v: number) => `${Math.round(v).toLocaleString("en-US")}ms`;
// The console statistics screens truncate averages (586.8 shows as 586); match them
const avgMs = (v: number) => `${Math.floor(v).toLocaleString("en-US")}ms`;
const count = (v: number) => Math.round(v).toLocaleString("en-US");

export function transactionTable(rows: Row[]): string[] {
  const out = [
    "| # | Transaction | Calls | Errors | Avg | Max | Total time | SQL time/call | HTTP call time/call |",
    "| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  rows.forEach((r, i) =>
    out.push(
      `| ${i + 1} | ${cell(s(r, "service") || `hash ${n(r, "hash")}`, 100)} | ${count(n(r, "count"))} | ${count(n(r, "error"))} | ` +
        `${avgMs(n(r, "timeAvg"))} | ${ms(n(r, "timeMax"))} | ${ms(n(r, "timeSum"))} | ${avgMs(n(r, "txSqlTimeAvg"))} | ${avgMs(n(r, "txHttpcTimeAvg"))} |`
    )
  );
  return out;
}

export function sqlTable(rows: Row[]): string[] {
  const out = [
    "| # | SQL | DB | Calls | Errors | Avg | Max | Total time | Tables | A caller |",
    "| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- |",
  ];
  rows.forEach((r, i) =>
    out.push(
      `| ${i + 1} | ${cell(s(r, "sql") || `hash ${n(r, "hash")}`, 160)} | ${cell(s(r, "db") || "-", 40)} | ${count(n(r, "countTotal"))} | ` +
        `${count(n(r, "countError"))} | ${avgMs(n(r, "timeAvg"))} | ${ms(n(r, "timeMax"))} | ${ms(n(r, "timeSum"))} | ` +
        `${cell(s(r, "crudMetrics") || "-", 60)} | ${cell(s(r, "service") || "-", 60)} |`
    )
  );
  return out;
}

export function registerTransactionTools(server: McpServer, client: WhatapApiClient): void {
  server.tool(
    "whatap_transaction_summary",
    "APM transaction and SQL statistics with readable names, as the WhaTap UI's statistics screens " +
      "show them: which transactions (URL or batch job) and which SQL statements took the most time, " +
      "ran most often, failed or peaked, over a window. Grouped on the server over the whole window. " +
      "Use this instead of whatap_query_data on stat_tx / stat_sql, whose rows are per 5 minutes per " +
      "agent and carry only hashes.\n\n" +
      "PREREQUISITES: projectCode of an APM project (whatap_list_projects).\n\n" +
      'Example: whatap_transaction_summary(projectCode=12345, stime="2026-12-10T14:00:00+09:00", ' +
      'etime="2026-12-10T15:00:00+09:00", orderBy="time")',
    {
      projectCode: z.number().describe(PARAM_PROJECT_CODE),
      timeRange: z
        .string()
        .default("1h")
        .describe('Window length (default "1h"). Must be under 32 days. From 1 day on, hourly statistics are read.'),
      stime: z.string().optional().describe(PARAM_STIME),
      etime: z.string().optional().describe(PARAM_ETIME),
      orderBy: z
        .enum(["time", "count", "error", "max"])
        .default("time")
        .describe('Rank by total time (default), calls, errors or max time.'),
      limit: z.number().default(20).describe("Rows per table (default 20, max 100)."),
    },
    async ({ projectCode, timeRange, stime: stimeArg, etime: etimeArg, orderBy, limit }) => {
      const tool = "whatap_transaction_summary";
      try {
        const { stime, etime, label } = resolveTimeWindow({ timeRange, stime: stimeArg, etime: etimeArg });
        const top = Math.max(1, Math.min(100, Math.floor(limit)));
        const order = orderBy as StatOrder;
        const tx = transactionStatQuery(stime, etime, top, order);
        const sql = sqlStatQuery(stime, etime, top, order);
        const queries = {
          tx: tx.mql,
          txCov: coverageOf(tx.mql, "tx_count"),
          sql: sql.mql,
          sqlCov: coverageOf(sql.mql, "sql_count"),
          txTotal: statTotalMql(stime, etime, "tx"),
          sqlTotal: statTotalMql(stime, etime, "sql"),
        };
        const names = Object.keys(queries) as (keyof typeof queries)[];
        // The yard runs at most 3 MXQL queries per project at once
        const settled = await pool(
          names.map((k) => () =>
            client.executeMxqlText(projectCode, { stime, etime, mql: queries[k], limit: 100_000 }, { timeoutMs: STAT_TIMEOUT_MS })
          ),
          3
        );
        const res = {} as Record<keyof typeof queries, MxqlResult>;
        for (let i = 0; i < names.length; i++) {
          const r = settled[i];
          if (r.status === "rejected") throw r.reason;
          const serverError = extractServerError(r.value);
          if (serverError !== null) {
            return buildServerErrorResponse({
              toolName: tool,
              serverMessage: serverError,
              projectCode,
              timeRange: label,
              echo: {
                endpoint: "mxql/text",
                sentMql: queries[names[i]],
                serverExpanded: false,
                stime,
                etime,
                limit: 100_000,
                pageKey: MXQL_PAGE_KEY,
                rawRowCount: r.value.length,
                dataRowCount: 0,
              },
            });
          }
          res[names[i]] = r.value;
        }

        // "error" is the error count in these rows, not a failure, so it is no filter
        const data = (rows: MxqlResult) => (rows as Row[]).filter((r) => !r["_head_"] && !("one" in r));
        const txRows = data(res.tx);
        const sqlRows = data(res.sql);
        const txCov = readCoverage(res.txCov, "tx_count");
        const sqlCov = readCoverage(res.sqlCov, "sql_count");
        // Exact totals (one group, nothing dropped); null when the query returned no row
        const total = (rows: MxqlResult, field: string) => {
          const r = (rows as Row[]).find((x) => "one" in x);
          return r ? n(r, field) : null;
        };
        const txTotal = total(res.txTotal, "tx_count");
        const sqlTotal = total(res.sqlTotal, "sql_count");

        const lines = [
          `## Transaction Summary — Project ${projectCode}`,
          "",
          `**Window**: ${iso(stime)} → ${iso(etime)}${kstRange(stime, etime)} | **Ranked by**: ${ORDER_LABEL[order]}` +
            (txTotal !== null ? ` | **Transactions**: ${count(txTotal)} calls` : ""),
          `**Source**: \`${tx.path}\` and \`${sql.path}\`, the queries behind the WhaTap UI statistics screens. Times are per call unless labelled total.`,
          "",
        ];
        if (txRows.length === 0 && sqlRows.length === 0) {
          lines.push(
            "**No transaction or SQL statistics rows.** The server reported no error, so this does not show the " +
              "application was idle: no APM agent in this project, no traffic in the window, or agents not reporting " +
              `are all consistent with it. Check \`whatap_list_agents(projectCode=${projectCode})\`.`
          );
          return { content: [{ type: "text" as const, text: appendNextSteps(lines.join("\n"), tool) }] };
        }

        lines.push(txRows.length ? `### Transactions (top ${txRows.length} by ${ORDER_LABEL[order]})` : "### Transactions", "");
        lines.push(...(txRows.length ? transactionTable(txRows) : ["No transaction rows in this window."]));
        // No rows means nothing to be incomplete; "the table may be incomplete" over an empty table misled (Go, 2026-12-11)
        const txNote = txRows.length ? coverageNote(txCov, txTotal) : null;
        if (txNote) lines.push("", txNote);
        lines.push("", sqlRows.length ? `### SQL (top ${sqlRows.length} by ${ORDER_LABEL[order]})` : "### SQL", "");
        lines.push(...(sqlRows.length ? sqlTable(sqlRows) : ["No SQL rows in this window."]));
        const sqlNote = sqlRows.length ? coverageNote(sqlCov, sqlTotal) : null;
        if (sqlNote) lines.push("", sqlNote);
        lines.push(
          "",
          "SQL text is cut at 160 characters; literals appear as ? or #. A caller is one transaction that ran the SQL, " +
            "not the only one: when several do, the server keeps an arbitrary one, so it can differ between runs and from the console."
        );

        return { content: [{ type: "text" as const, text: appendNextSteps(lines.join("\n"), tool) }] };
      } catch (err) {
        return classifyAndBuildError(err, {
          toolName: tool,
          projectCode,
          timeRange: requestedWindow(timeRange, stimeArg, etimeArg),
        });
      }
    }
  );
}
