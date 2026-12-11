# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.5.3-psh10066-2] - 2026-12-11

Checked against the WhaTap console statistics screens, the kafka-exporter
/metrics endpoint and raw rows on 2026-12-11.

### Added (fork)
- `whatap_error_summary` from JaejinSong/feat/error-summary (closed PR #24), with
  its follow-up fixes, now taking `stime`/`etime`.
- `whatap_transaction_summary`: transactions and SQL ranked by total time, calls,
  errors or max time over a window, with names, from the console's
  `transaction_stat*` / `sql_stat*` templates. Reports the exact total and the
  share the 10,000-group cut left out.
- `whatap_query_data` `downsample` ("1m", "5m", "1h"): fetches up to 100,000 raw
  rows and returns per-entity buckets with avg / `_min` / `_max` / `samples`.
  A capped input drops its partial last bucket and says where to continue.
- Table output cap: cells cut at 300 characters on one line, tables at 60,000
  characters at a row boundary. `fullTable` turns the table cap off for
  programs that parse the result.
- `whatap_list_agents` shows the OID of server and APM agents that reported in
  the last few minutes (the agents API has none), so a question about one server
  by name can go straight to `$oid`.
- MySQL Top SQL paths (`mxql/v2/db/db_mysql_sqlstat_top_*`) sum per statement over
  the window, as the console's Top SQL screen does; the catalog query returns one
  row per collection interval. Matched the console's top 8 on 2026-12-11.
- `downsample` says when the server returned rollup records (long windows), that
  `_min` / `_max` are then ranges of those records, and that day buckets are UTC.
- Statistics templates get a 90s per-query timeout (a 30-day SQL query took 27s
  against the default 30s).
- Params named after one of the query's SELECT columns filter rows on the
  server by equality, e.g. `{"$oname": "web-01", "$mountPoint": "/"}` on
  `server_disk_usedPercent`; the result says which filters were applied, and
  `whatap_describe_query` lists each query's filterable columns.
- Times in KST after the UTC ones on Period / Window lines and truncation notes.
  Table times stay UTC.
- The grain reports the measured record interval (e.g. `5-minute bucket (server
  rollup)`) and up to which window a query reads 5-second data.
- `downsample` says when it had no effect because records were already that large.

### Fixed (fork)
- Descriptions now match behaviour: `sensitivity` lists the actual anomaly
  thresholds (only the TPS drop uses σ), the shared timeRange text no longer
  claims a 5m default where the tool defaults to 1h, projectCode no longer
  says to call list_projects first, and PromQL hints point to
  `whatap_query_data(query=...)` instead of `whatap_create_promql`.
- Outputs: Summary of downsampled rows takes each metric's range from
  `_min` / `_max` instead of listing them (they pushed `memory_pused` out of the
  five slots); the 10,000-group note points at the table above it; error
  summary time columns say UTC; anomaly spike times and the topology window
  carry KST; a spike over a median under 1ms no longer prints a ratio like
  3619×; next-step hints follow the tool guidance (query_data first,
  describe_query only for $field or filter columns).
- Field Guide no longer shows analysis advice as a field's description, and
  multi-line descriptions no longer break the table (MySQL counters).
- transaction_summary: an empty SQL or transaction table no longer says it
  "may be incomplete" or "top 0".
- PromQL subqueries report the span their points cover (`**Points span**`),
  which starts before the Period.
- Downsample notes that clock-aligned first and last buckets can be partial.
- MySQL Top SQL drops `datname` / `usename` / `client_hostname`, which this API
  returns as unresolved hashes (same 119 grouped rows as before, 2026-12-11).
- A cut downsampled result advises a larger limit or bucket instead of
  downsample again.
- query_data no longer reports an argument error as "path not found" when its
  message holds "404" by chance (a time ending in .404Z in the 32-day message;
  the source of an intermittent test failure). Only the API's "(404)" counts.
- Downsampled results name the bucket in Grain (`15-minute bucket (downsampled
  from 5-minute records)`) instead of the raw record interval; describe_query's
  exceptions line lists both cases ($field, filter columns). When the bucket is
  no larger than one record (no effect), Grain keeps the record interval.
- describe_query states each query's own rollup windows from its CATEGORY line;
  the fixed "{m5} past 1h, {h1} past 3d" text was right for 46 of 311 queries
  (APM counters switch at 6h, LLM at 2h; 51 queries read only one rollup).
  query_data's rollup note says when a query only ever reads rollups, and
  quoted durations ("2h") parse.
- KST follows the remaining UTC-only times in notes (all rows at one time,
  anomaly row cap, downsample row cap), through one `kstAt` helper; the
  downsample description points to describe_query for each query's windows.
- Rollup detection compares the record interval with the query's own grain
  (15s active transactions, 5m daily) instead of a fixed 5s, rewrites any
  grain, and says "raw data" instead of "5-second data"; when the rows cannot
  show their interval (one timestamp left after the limit), the CATEGORY map
  and the window give it, so a cut 4-day query no longer reads "5s bucket".
- `_month` queries read `{h1}` but were labelled "1d bucket": a query that reads
  only one rollup now takes its grain from that rollup. One CATEGORY parser
  (`categoryEntries`) serves `categoryWindows` and `expectedSpacing`; it reads
  single-quoted keys, keeps the last tier past a map without `unlimit`, and
  `rawWindowOf` gives none for a map that starts with a rollup. Grain accepts
  seconds ("30-second bucket"). `kstTime` is the one place that shifts to KST.
- The rollup note and Grain rewrite apply only to time series: a 15s snapshot
  or 5-minute stat rows no longer read "server rollup". One rule
  (`isSummaryMetric`) picks Summary columns for both the combined and the
  per-series summary, so the latter no longer summarises `stime`, `okind` or
  hashes. `rawWindowOf` uses the same CATEGORY parser.
- "Filtered on the server" lists `$oid` only when the query uses it; a param
  the query neither takes nor has as a column gets a `**Not applied**` note
  (the server ignores it and returns every server's rows).
- Truncation advice suggests a downsample bucket larger than the records
  ("15m" for 5-minute rollups, "6h" for hourly) instead of always "1m".
  A plain GROUP (a project total) no longer makes a query a time series
  (64 catalog queries with no time column now read as snapshots). PromQL
  with one point per series is labelled "vector". list_agents points to
  `$oname` for agents listed without an OID (DB projects). Descriptions of the
  monthly queries say 1h, the response-time ones no longer say TPS, and the
  visitor ones no longer say concurrent users.
- One definition of when to call describe_query (`DESCRIBE_QUERY_CASES` /
  `DESCRIBE_QUERY_HINT`) for both tool descriptions and every Next hint.
- Saved-query hints say `whatap_create_promql` only where it is offered;
  transaction_summary gets a Next hint like error_summary.
- `tests/output-contract.test.ts` pins the output lines a downstream link
  builder parses (Period, Window, Grain, truncation phrases, agent OID line).
- README lists the 12 tools under their real names (it said 8, with the old
  `describe_mxql` / `query_mxql` names) and adds `whatap_transaction_summary`.
- `whatap_apm_anomaly`: TPS and errors were always 0 (rows were grouped by an
  `oid` the TPS and error paths do not return), active TX >8s was always 0
  (`act8`, not `active_tx_8`), sub-queries read only the first ~200 rows, and
  the error rate counted tps instead of tps × interval. Latency spikes now need
  a 1-minute average of at least 3× the median and 1s (medium), instead of one
  sample over mean + 2σ, which flagged every agent.
- PromQL: says when a result is one point per series at the window end and how
  to get a series (`expr[1h:5m]`); shows each series within the row limit
  instead of its first 20 points; summary covers every point; notes truncation.
- COMMON PATHS: K8s, container and DB entries pointed at paths the server does
  not have.
- `**Rows**: N+` appeared when every row came back and not when the limit cut
  the result.
- Summary of a time series with several series (mounts, agents) is per series;
  one range across them averaged an 89% root disk with a 14% /boot into 50.1%.
  Identifier columns that arrive as numbers are left out of Summary.
- A bare path without `mxql/` missed the catalog and returned 0 rows or an error;
  catalog paths now run their text.
- Threshold Alerts on downsampled rows use the bucket maximum (`_max`).
- The query_data description leads the describe_query hint with its condition
  (only for `$field` queries) and notes that 20 minutes of 5-second rows is 240,
  over the default limit of 100; the truncation note suggests downsample or a
  larger limit. describe_query's "not a prerequisite" line names the same `$field`
  exception and lists finding a query's filterable columns as a reason to call it,
  The filter note also shows `$oid`. query_data's skip line names the same exception, the description says table
  times are UTC, `**Rows**: N+` reads "(limit reached, more rows exist)",
  and the downsample description says from which window the server
  returns rollups (a bucket at or below that size has no effect).

## [1.5.3-psh10066-1] - 2026-12-11

Fork release on top of 1.5.3: whatap/whatap-open-mcp PR #23 (the entries below,
written for its proposed 1.5.4) plus the fixes in this section.

### Fixed (fork)
- `whatap_query_data` COMMON PATHS listed `v2/sys/server_disk` and `v2/sys/server_network`,
  which return "MXQL path not found". They now point at `mxql/v2/sys/server_disk_usedPercent`
  and `mxql/v2/sys/server_network_io`.
- `whatap_list_agents` claimed to return OIDs; the agents API returns only `oname`,
  `active` and `host_ip`. The description now says so and where to read a server OID.
- An absolute time typed into `timeRange` now gets an error that points to `stime`/`etime`.


### Added

- **`stime` / `etime` on every time-windowed tool** (`whatap_query_data`,
  `whatap_create_promql`, `whatap_apm_anomaly`, `whatap_service_topology`).
  `timeRange` always ended at *now*, so a past incident window — say
  2026-05-14 09:00–10:00 KST — could only be reached by querying everything from
  then until today, and anything older than the server's one-month cap could not
  be reached at all. The window now resolves as:

  | given | window |
  | --- | --- |
  | neither | `[now - timeRange, now]` (unchanged) |
  | `stime` | `[stime, stime + timeRange]` |
  | `etime` | `[etime - timeRange, etime]` |
  | both | `[stime, etime]`, `timeRange` ignored |

  Values are epoch milliseconds (or 10-digit seconds) as strings, or ISO 8601
  with an explicit offset (`2026-05-14T09:00:00+09:00`, `…Z`). An ISO value
  without an offset is rejected rather than read in the MCP process's local
  zone, which would silently shift the window by hours.

### Fixed

- **Bad `timeRange` / `stime` / `etime` arguments were reported as a wrong
  project code** ("Verify project code N is correct", "call
  `whatap_list_projects`"). They now say the time arguments need fixing and that
  no request was sent.
- **Requests over the server's limits are rejected before they are sent.**
  Measured on 2026-10-11, `/open-mcp/api/flush/mxql/*` answers HTTP 400 when
  `etime - stime` is 32 days or more (32 days - 1 ms passes; a fixed length, not
  a calendar month) and when `limit` exceeds 100,000. Those 400s used to come
  back with "Verify project code N is correct". Every time-windowed tool now
  checks the window locally and suggests a split that fits; `whatap_query_data`
  accepts `limit` from 1 to 100,000. A window whose `stime` is not before `etime`
  is rejected too: the server answers it with an empty result, which reads as
  "no data".
- **Server 400s that still get through name the server's reason.** The two
  limit messages above get their own hint, and any other 400 points at the
  server's message instead of the project code.
- **Error classification no longer keys on a project code.** A `401`, `403` or
  `429` inside the message (`for project 403: …`) was read as an auth or rate
  limit failure; only the HTTP status is matched now.
- **A result cut at `limit` now says which part of the window it covers.**
  The server fills rows from `stime` and stops at `limit` (measured
  2026-10-11), so a truncated `whatap_query_data` result is the start of the
  window, not a sample of it — yet only "Result may be truncated" was shown
  under a Period naming the whole window. When the rows carry `time` and end
  before `etime`, the notice now gives the span actually returned, warns that
  rows at the latest time may be partial, and gives the `stime` to continue
  from. When every returned row shares one time, that time alone exceeds the
  limit, so it asks for a larger limit instead of a `stime` that would return
  the same rows. Ranking results, and results without a `time` column, keep
  the old notice.

## [1.5.3] - 2026-09-16

### Fixed

- **An HTML-escaped `category` argument silently returned "No queries found".**
  Marker categories are spelled `<%SQLSTAT_CATEGORY%>`, and some MCP clients
  escape the angle brackets in transit, so the server received
  `&lt;%SQLSTAT_CATEGORY%&gt;`. That missed the index and answered "No queries
  found for category …" — which reads as *nothing uses this marker*, the opposite
  of the truth. It actually has two paths (`mxql/dbx/planchange/chart`,
  `mxql/dbx/planchange/summary`).

  Observed three times in the wild, including once against the live server, and
  it cost one session 7½ minutes of grepping `dist/index.js` to reach an answer
  the tool should have given in a single call. The `category` argument is now
  entity-decoded before lookup, so both spellings resolve identically and the
  echoed category shows the form the caller meant. No real MXQL category name
  contains `&`, so the decoding is unambiguous.

## [1.5.2] - 2026-09-16

### Fixed

- **`describe_query` displayed syntactically broken MXQL for 39 paths.** The raw
  body shown to the caller strips internal directives, but did so line by line.
  A multi-line directive lost only its first line, leaving the continuation lines
  and the closing bracket behind:

  ```
  UPDATE { key: [tx_count, tx_error, tx_time_sum], value:sum}
         ,[tx_count, count]
         ,[tx_error, error]
  ]
  ```

  The source `.mql` is well-formed — the display invented the defect, and readers
  reasonably concluded the collector's file was malformed. Stripping is now
  directive-aware (`src/utils/simplify-mxql.ts`): a directive is consumed whole,
  continuation lines included.

  `CREATE` is no longer hidden. It introduces derived output fields
  (`CREATE { key: timeAvg, expr: "tx_time_sum/tx_count" }`), which is precisely
  what a caller needs in order to understand the result; hiding it dropped real
  output semantics.

- **Marker categories became unanswerable in 1.5.1 (regression).** 1.5.1 removed
  unsubstituted yard markers such as `<%SQLSTAT_CATEGORY%>` from the browsable
  category list, which was the intent — every entry carrying one is a
  non-executable template, so they are never usable candidates. But it also
  dropped them from the reverse-lookup index, so "which paths use
  `<%SQLSTAT_CATEGORY%>`?" became a dead end rather than returning its two paths
  (`mxql/dbx/planchange/chart`, `mxql/dbx/planchange/summary`).

  Marker names are indexed again and remain excluded from the candidate list
  (150 browsable, unchanged). An explicit lookup now returns the template paths
  with a note that they are not executable via `whatap_query_data`.

### Added

- `tests/simplify-mxql.test.ts` asserts that no catalog body with balanced
  brackets is ever displayed with an unbalanced one, and that the running bracket
  depth never goes negative. Run against the 1.5.1 filter this flags 40 paths;
  against 1.5.2, zero.

## [1.5.1] - 2026-09-16

### Fixed

- **MCP responses showed Korean to non-Korean-speaking users.** Reported by a
  Japanese customer. The server's own prose was already English; Korean entered
  only through the two auto-generated data files and was passed straight through
  to the caller:

  | surface | leaked | tool |
  |---|---|---|
  | raw MXQL comments (`--`, `#`, `/* */`) | 294 lines across 192 of 931 paths | `whatap_describe_query` |
  | field/category descriptions from upstream YAML | 16, in 5 categories | `describe_query`, `query_data` Field Guide |

  Catalog descriptions were already covered by the existing `ENGLISH_DESCRIPTIONS`
  overlay; that layer simply never reached raw MXQL or field metadata. Added a
  comment-aware rewriter (`src/utils/mxql-comments.ts`) that translates the 135
  distinct Korean comment lines, and English overrides applied at the single
  `getCategoryMeta()` lookup point so they survive metadata regeneration.

  Translation is display-only — `whatap_query_data` still sends `CATALOG_RAW` to
  the text endpoint byte-identical to the yard source. The Korean in
  `mxql/techross/*` is left alone: those are real SCADA metric identifiers
  (`P1_PV_AI_UF_1차압`), not prose, so rewriting them would produce MXQL that
  matches nothing.

  Verified by sweeping all 931 paths through the built bundle over MCP stdio:
  zero Korean outside the techross identifiers.

- **A quarter of the catalog was duplicate rows.** The yard lives in a Maven
  project, so every `.mql` exists twice on disk — under `src/main/resources/` and
  as a byte-identical build copy under `target/classes/`. The generator walked
  both trees and registered each query twice, so 232 of 931 entries (24.9%) were
  duplicate pairs. Tool output goes straight into LLM context, so a `category=`
  listing could spend up to half its rows on copies.

  All 116 pairs were verified identical in raw body and metadata, with zero
  collisions against the 699 already-clean paths, so collapsing them loses no
  queries:

  | | before | after |
  |---|---|---|
  | catalog entries | 931 | **815** |
  | category listings containing copies | 45 of 164 | **0** |
  | duplicate rows across listings | 124 | 0 |
  | `dist/index.js` | 1.99 MB | **1.85 MB** |

  Fixed at the source in `scripts/generate-catalog.ts`. `canonicalCatalogPath()`
  still resolves the old prefixed spellings, so a path copied from a pre-1.5.1
  response keeps working.

- **Unusable category names were offered as query candidates.** 14 of the 164
  base categories were unsubstituted yard markers (`<%CATEGORY%>`,
  `db_oracle_dma_sqlstat<%TIMEUNIT%>`, a bare `<%`) rather than category names.
  All 62 entries carrying them are non-executable templates, so they were never
  usable candidates. They are now excluded from the category index and the
  browsable list (164 → 150), and asking for one by name returns an explanation
  instead of a bare "not found" — which would otherwise read as "this project has
  no such data".

  Not addressed here: `$category` (11 paths) is a runtime `$`-parameter in the
  same class, but all of its paths are executable, so removing it would hide
  working log paths from `category=` lookup. `db3_stat_httpc[h1}` is a brace typo
  in the upstream collector `.mql`, tracked in PLAT-854.

## [1.5.0] - 2026-09-11

### Fixed

- **`params` were silently ignored.** MXQL variables are written `$oid`, `$field`,
  `$okind` … and the server substitutes them by that exact name, so the request's
  `param` map must be keyed with the `$`. Every tool advertised the bare form
  (`params={"oid":"12345"}`), which the server dropped without a word:

  | sent | result (pcode 5490, `v2/app/tps_oid`) |
  |---|---|
  | `param {"oid":384770091}` | 9 agents — filter ignored |
  | `param {"$oid":384770091}` | 1 agent — filter applied |

  A caller asking for one agent silently received all of them, which an LLM would
  then attribute to that agent. 432 executable catalog paths take caller-supplied
  parameters (`$oid` 408, `$okind`/`$onode` 325, `$field` 32). Both spellings are
  now accepted and normalized before the request is sent.

- **Queries whose `SELECT` takes the metric as `$field` returned no metric.**
  Reported against `mxql/v2/app/app_gc` and `mxql/flexboard/app_gc`, whose
  `SELECT [time, pcode, oid, oname, $field]` came back with only time and entity
  columns — indistinguishable from "this project has no GC data". With the fix,
  `params={"field":"gc_time"}` returns the column. `whatap_describe_query` now
  announces the requirement, lists the metrics the query declares, and prints a
  working example.

- **`HEADER` entries with an unquoted type code were dropped by the parser**
  (`HEADER {gc_time$:ms, gc_count$:'I'}` kept only the quoted ones), losing the
  field from `describe_query`'s metric list on 82 catalog paths — `tps`,
  `resp_time`, `apdex` and `cpu_quota` among them.

- **Unit annotations never rendered for Format A `_head_` rows.** The server
  echoes HEADER keys as written (`{"gc_time$":"ms"}`) while data rows are keyed
  `gc_time`, so every lookup missed. Tables now show `gc_time (ms)`, `cpu (%)`,
  and byte units — the distinction v1.2.1's release notes were written about.

### Notes

- Reported by an engineer after upgrading to 1.4.1; `mxql/app/gc_oid` was already
  correct because it names its metrics directly. Urgency was low — the customer
  had switched to `gc_oid`.
- Verified live on pcode 5490 / 29763: the two reported paths return GC metrics,
  `$oid` filtering narrows 9 agents to 1, units render, and the 1.4.1 false-positive
  fix is unaffected. 126 unit tests, live MCP protocol suite 12/12.

## [1.4.1] - 2026-09-10

### Fixed

- **Regression from 1.3.0**: error statistics queries were reported as failed
  queries. `extractServerError()` treated a row containing a key named `msg` as
  a server error, but `mxql/app/stat_error_pcode` is a `FLEXLOAD` query with no
  `SELECT`, so it returns every field of the `stat_error` category — including
  `msg`, which holds a numeric error-message hash:

  ```json
  {"pcode":37751,"time":1789012800000,"oid":1343766450,"msg":-1233599648,"count":31}
  ```

  Every such row produced `Query failed on the WhaTap server. Server message:
  -1233599648 … Do NOT retry`, on a high-traffic path. Reported by an engineer
  against pcode 37751 and reproduced on 5490.

  A key name is not evidence of failure, and the same trap existed for the name
  `error` itself: 31 catalog paths `RENAME [[tx_error, error]]`. Detection now
  requires both discriminators that the real wire shapes satisfy and data rows do
  not — the value must be a **non-empty string** (these data columns hold
  numbers), and the row must carry **nothing but** the message (a result row
  identifies itself by having `time`/`pcode`/`oid`/`count` alongside).
  `msg`, `errorMessage` and `error_message` were dropped from the key list; only
  `error` and `err` remain, and `error` was the sole shape ever observed on the
  wire.

### Notes

- 1.3.0 shipped the `msg` key as a defensive guess. The analysis that preceded it
  listed exactly this risk as unverified and asked for a live response before
  merging; it was merged without that check. The regression tests now pin the
  reporter's row and a full `stat_error` response.
- Verified live: `mxql/app/stat_error_pcode` on pcode 5490 returns its 13 columns
  again, the real parse-error shape is still reported as an error, and all four
  response states plus `whatap_log_search` are unchanged. 115 unit tests, live MCP
  protocol suite 12/12.

## [1.4.0] - 2026-09-10

### Fixed

- Query results carried no entity identity for 362 catalog paths. Many catalog
  queries move the identity into the dashboard's series keys — either
  `CREATE {key:_name_, from:oname}` followed by `DELETE [oid,oname]`, or
  `RENAME {dst:_name_, src:oname}`, which consumes `oname` outright — and the
  formatter stripped `_id_`/`_name_` as internal metadata. The server was
  returning the identity all along; this client deleted it at the last step.
  `mxql/app/gc_oid` returned 9 rows per timestamp, one per agent, with nothing to
  tell them apart, and `v2/sys/server_base` — the path the tool descriptions
  advertise first — returned `time | cpu | memory_pused` with no host name.

### Changed

- `_name_` and `_id_` are now rendered as table columns, placed next to `time`,
  with a note explaining them: `_name_` is the entity display name (agent
  `oname`, or a project/node name), `_id_` is the query's series key, which may
  be a raw `oid` or a composite such as `pcode_oname` and is therefore only
  comparable within one query.
- They are deliberately **not** renamed to `name`/`id`: a real `name` column
  already exists in 16 catalog paths (process name, pod name, container name) and
  a real `id` in 3, so a rename would silently overwrite one of the two. Keeping
  the wire keys makes a collision impossible.
- An entity column is suppressed when another column already carries the same
  value in every row (e.g. `mxql/sys/process_oid`, where `_name_` copies `name`
  and `_id_` copies `hash`), so paths that already expose identity gain no
  duplicate column.
- Identity is never summarized as a metric, and `_head_`/`_type_`/`_rows_` stay
  hidden.

### Notes

- Responses for narrow timeseries tables grow measurably, because identity is
  repeated per row: `v2/sys/server_base` went from 4,781 to 8,549 characters and
  `v2/app/tps_pcode` from 2,553 to 5,171 in the live protocol suite. A follow-up
  can hoist a single-entity result's identity into one line above the table
  instead of repeating it.
- Verified live against pcodes 5490 / 29763 / 33194 on 2026-09-10, with the
  server's own wire rows captured as test fixtures. 110 unit tests, live MCP
  protocol suite 12/12.

## [1.3.1] - 2026-09-10

### Fixed

- `whatap_describe_query` rejected the path spelling its own documentation uses.
  Catalog keys all carry an `mxql/` prefix (`mxql/v2/sys/server_base`; the bare
  form has 0 keys against 340 prefixed ones), while `PARAM_MXQL_PATH` and the
  `whatap_query_data` description advertise the bare form — so
  `describe_query(path="v2/sys/server_base")` returned
  `isError: "Query path not found in the catalog."` Both spellings now resolve.
  Lookup only: execution routing is unchanged, since a bare path is still
  resolved by the server's path endpoint. The response names the canonical key,
  and its example block uses it so a copied call hits the catalog.
- The live acceptance assertion that hid this. Its `describe_query` case checked
  only `text.includes("tps")`, which the *error* response satisfied via the fuzzy
  "Did you mean" list — the gate stayed green over a broken documented path. It
  now asserts `isError` and the presence of catalog metadata.

## [1.3.0] - 2026-09-10

### Changed

- **BREAKING-ish for text consumers**: every empty-result and server-error response
  was reworded, and `isError: true` is now set in cases that previously returned a
  normal response. Anything matching on the old strings (`"No data found."`,
  `"No data found for the specified time range."`,
  `"No NPM topology data found."`) must be updated.
- `whatap_query_data`, `whatap_log_search`, `whatap_apm_anomaly` and
  `whatap_service_topology` no longer guess *why* a result was empty. The previous
  wording asserted three causes as fact ("time range may be too narrow",
  "no data was collected", "no active agents"); all three were false for the
  reported case, and because an LLM consumes these responses those guesses
  propagated into analyses as evidence. The response now separates what is known
  (zero rows for this query and window) from what is not, and states explicitly
  that it is not evidence of missing collection or absent agents.
- An empty result now echoes what was executed: endpoint, the MXQL text sent
  verbatim, `param`, `limit`, `pageKey`, the window in epoch-ms plus UTC and KST,
  and row counts before/after metadata filtering. For the path endpoint — where the
  server expands the `.mql` file and the executed text is not visible to this
  client — the catalog source is attached, labelled as such.
- `whatap_apm_anomaly` runs its 4 sub-queries with `Promise.allSettled` instead of
  `Promise.all`, so one failing sub-query no longer discards the three that
  succeeded. Partial results are labelled as partial.

### Fixed

- Server-reported query errors are no longer silently converted into "no data".
  The server returns HTTP 200 with `[{"error":"..."}]` for invalid MXQL; the tool
  only reported it when the message contained `"not found"` **and** it was the only
  row in the response, and the metadata filter then deleted the row. Every other
  server error — including the reported
  `A JSONObject text must begin with '{' at 1 [character 2 line 1]` — reached the
  caller as an absence of data. Any error row anywhere in the response is now an
  error, regardless of its message.
- Catalog paths whose raw MXQL still contains unresolved yard template markers
  (`<% AGENT %>`, `<% FILTER %>`) are rejected before execution instead of being
  sent and reported as empty. Nothing in this package substitutes those markers,
  so such a query can never match anything. 200 of 931 catalog entries are affected
  (100 logical paths, duplicated under `src/main/resources/` and `target/classes/`).
  The error names the missing markers and suggests executable paths over the same
  or a related category.
- `whatap_describe_query` marks a template path NOT EXECUTABLE and no longer prints
  a `whatap_query_data` example for it. Its parameter list is empty for these paths,
  which read as "no arguments needed".

### Added

- `src/yard/markers.ts` — `scanMarkers()` detects unresolved yard template markers.
- `extractServerError()` / `buildServerErrorResponse()` in `src/utils/response.ts`.

### Notes

- Verified live against `api.whatap.io` (pcodes 5490, 29763, 33194, 29762, 28458,
  32496) on 2026-09-10, plus 93 unit tests and the live MCP protocol and 30-prompt
  acceptance suites.
- Still open: catalog discovery is unchanged, so `whatap_data_availability(search=…)`
  can still return template paths — they now fail loudly with an alternative instead
  of reporting no data. `whatap_describe_query` also still requires the `mxql/`
  prefixed spelling, while the tool descriptions use the bare form.

## [1.2.1] - tag only

Released as tag `v1.2.1`; no changelog entry was written at the time. Notable
contents: DB SQL statistics catalog paths (640 → 914 entries), local catalog
priority for MXQL execution, `oname` on DB queries, version single-sourced in
`src/version.ts`.

## [1.2.0] - tag only

Released as tag `v1.2.0`; no changelog entry was written at the time. Notable
contents: PromQL / OpenMetrics support with query validation and reuse
(`whatap_create_promql`), OpenAgent install guide.

## [1.1.0] - tag only

Released as tag `v1.1.0`; no changelog entry was written at the time.

## [1.0.0] - 2025-01-01

### Added
- MCP server with stdio transport using `@modelcontextprotocol/sdk`
- WhatapApiClient with two-tier authentication (account + project tokens)
- Project token caching to minimize API calls
- MXQL text query execution pipeline
- 30 monitoring tools across 8 categories:
  - **Project Management** (3): list_projects, project_info, list_agents
  - **Server/Infrastructure** (7): cpu, memory, disk, network, process, cpu_load, top
  - **APM** (6): tps, response_time, error, apdex, active_transactions, transaction_stats
  - **Kubernetes** (6): node_list, node_cpu, node_memory, pod_status, container_top, events
  - **Database** (4): instance_list, db_stat, active_sessions, wait_analysis
  - **Log** (2): log_search, log_stats
  - **Alerts** (1): alerts (with event/kube_event fallback)
  - **Advanced** (1): mxql_query (raw MXQL)
- Human-readable time range parsing ("5m", "1h", "last 7 days")
- Markdown table formatting for AI-friendly responses
- ESM-only build via tsup targeting Node.js 18+
- Claude Desktop and Claude Code integration support
