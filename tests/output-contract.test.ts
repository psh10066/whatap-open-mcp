// Output lines that downstream programs parse with regular expressions.
// A proxy in front of this server reads them to build console links, so
// changing any of these lines is a breaking change for it: update the
// expressions below together with that consumer, never one side alone.
import { describe, it, expect } from 'vitest';
import { formatMxqlResponse } from '../src/utils/format.ts';
import { classifyResultType } from '../src/utils/semantic.ts';
import { registerYardTools } from '../src/tools/yard.ts';
import { registerErrorTools } from '../src/tools/errors.ts';
import { registerTransactionTools } from '../src/tools/transactions.ts';
import { registerProjectTools } from '../src/tools/project.ts';
import { McpServer } from '../src/mcp/server.ts';
import type { WhatapApiClient } from '../src/api/client.ts';
import { MAX_LIMIT } from '../src/api/limits.ts';

// The consumer's expressions, copied as they are
const PERIOD = /\*\*Period\*\*: (\S+ \S+) UTC → (\S+ \S+) UTC/;
const WINDOW = /\*\*Window\*\*: (\S+Z) → (\S+Z)/;
const GRAIN = /\*\*Grain\*\*: [^|]*?(\d+)[- ]?(s|m|h|d|second|minute|hour|day)s? bucket/;
const TRUNCATED = /Result may be truncated|\*\*Truncated at limit |\*\*Display cut at |\*\*Raw rows hit the /;
const TIME = /\d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC/;
const AGENT_OID = /^- \*\*(.+?)\*\* - .*\(oid: (-?\d+)\)\s*$/m;
const FILTERED = /^> \*\*Filtered on the server\*\*: (.*)\.$/m;
const FILTER_PAIR = /`([^`]+)` = "([^"]*)"/g;

const T0 = Date.parse('2026-12-11T06:00:00Z');
const DISK = 'mxql/v2/sys/server_disk_usedPercent';

function server(rows: unknown[], extra: Partial<Record<string, unknown>> = {}) {
  const s = new McpServer({ name: 't', version: '0' });
  const ret = async () => rows;
  const client = {
    executeMxqlText: ret, executeMxqlPath: ret, executePromql: ret,
    resolveOids: async () => new Map(),
    getAgents: async () => [{ oname: 'srv-a', active: true, host_ip: '10.0.0.1' }],
    getProjectInfo: async () => ({ productType: 'SMS' }),
    ...extra,
  } as unknown as WhatapApiClient;
  registerYardTools(s, client);
  registerErrorTools(s, client);
  registerTransactionTools(s, client);
  registerProjectTools(s, client);
  return (name: string, args: Record<string, unknown>) =>
    (s as any)._tools.get(name).callback(args).then((r: any) => r.content[0].text as string);
}

const disk = (n: number, stepMs: number) =>
  Array.from({ length: n }, (_, i) => ({ time: T0 + i * stepMs, _name_: 'srv-a - /', _id_: '/123', usedPercent: 50 + (i % 7) }));

describe('lines a downstream link builder parses', () => {
  it('Period, table times in UTC', () => {
    const out = formatMxqlResponse(disk(3, 5_000), { title: DISK, queryMeta: { stime: T0, etime: T0 + 60_000 } });
    expect(out).toMatch(PERIOD);
    expect(out).toMatch(TIME);
  });

  it('every truncation phrase', async () => {
    const ts = formatMxqlResponse(disk(10, 5_000), {
      title: DISK, maxRows: 3, queryMeta: { stime: T0, etime: T0 + 60_000 },
      semantics: classifyResultType(DISK, {}),
    });
    expect(ts).toContain('**Truncated at limit ');
    const snapshot = formatMxqlResponse([{ oname: 'a', x: 1 }, { oname: 'b', x: 2 }, { oname: 'c', x: 3 }], {
      maxRows: 2, semantics: classifyResultType('mxql/v2/db/db_mysql_counter_perf', {}),
    });
    expect(snapshot).toContain('Result may be truncated');
    // A ranking cut by the limit is still the true top N, so it carries no truncation phrase;
    // the consumer relies on that and keeps table order for it
    const ranking = formatMxqlResponse([{ oname: 'a', x: 3 }, { oname: 'b', x: 2 }, { oname: 'c', x: 1 }], {
      maxRows: 2, semantics: classifyResultType('mxql/v2/db/db_mysql_sqlstat_top_elapse', {}),
    });
    expect(ranking).toContain('**Result**: ranking');
    expect(ranking).not.toMatch(TRUNCATED);
    const cut = formatMxqlResponse([{ sql: 'x'.repeat(250) }, { sql: 'y'.repeat(250) }], { maxTableChars: 400 });
    expect(cut).toContain('**Display cut at ');
    const capped = await server(disk(MAX_LIMIT, 5_000))('whatap_query_data', {
      projectCode: 1, path: DISK, stime: String(T0), etime: String(T0 + 7 * 86_400_000), downsample: '1h', limit: 100,
    });
    expect(capped).toContain('**Raw rows hit the ');
    for (const t of [ts, snapshot, cut, capped]) expect(t).toMatch(TRUNCATED);
  });

  it('Grain for raw rows, server rollups and downsampled buckets', async () => {
    const run = server(disk(24, 3_600_000));
    const rollup = await run('whatap_query_data', { projectCode: 1, path: DISK, stime: String(T0), etime: String(T0 + 4 * 86_400_000), limit: 100 });
    expect(rollup.match(GRAIN)?.slice(1, 3)).toEqual(['1', 'hour']);
    const ds = await server(disk(120, 5_000))('whatap_query_data', {
      projectCode: 1, path: DISK, stime: String(T0), etime: String(T0 + 600_000), downsample: '5m', limit: 100,
    });
    expect(ds.match(GRAIN)?.slice(1, 3)).toEqual(['5', 'minute']);
    // Cut to one timestamp the rows cannot show their interval; the window still makes them hourly
    const one = Array.from({ length: 5 }, () => ({ time: T0, _name_: 'srv-a - /', _id_: '/123', usedPercent: 50 }));
    const cutRollup = await server(one)('whatap_query_data', {
      projectCode: 1, path: DISK, stime: String(T0), etime: String(T0 + 4 * 86_400_000), limit: 5,
    });
    expect(cutRollup.match(GRAIN)?.slice(1, 3)).toEqual(['1', 'hour']);
    // A record interval in seconds (spacingLabel writes "30-second")
    const secs = await server(disk(10, 30_000))('whatap_query_data', { projectCode: 1, path: DISK, timeRange: '5m', limit: 100 });
    expect(secs.match(GRAIN)?.slice(1, 3)).toEqual(['30', 'second']);
    const raw = await server(disk(3, 5_000))('whatap_query_data', { projectCode: 1, path: DISK, timeRange: '1m', limit: 100 });
    expect(raw.match(GRAIN)?.slice(1, 3)).toEqual(['5', 's']);
  });

  it('Window on both summary tools', async () => {
    const run = server([]);
    const args = { projectCode: 1, stime: String(T0), etime: String(T0 + 3_600_000) };
    expect(await run('whatap_transaction_summary', args)).toMatch(WINDOW);
    expect(await run('whatap_error_summary', { ...args, stackLines: 0 })).toMatch(WINDOW);
  });

  it('one agent line with its OID', async () => {
    // Server projects take the OID from v2/sys/server_base rows (_name_, _id_)
    const run = server([{ time: T0, _name_: 'srv-a', _id_: 42, cpu: 1 }]);
    const out = await run('whatap_list_agents', { projectCode: 1 });
    expect(out.match(AGENT_OID)?.slice(1, 3)).toEqual(['srv-a', '42']);
  });
});

describe('rollup note', () => {
  it('is not given for results that are not time series', async () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({ time: T0 + i * 15_000, oid: 1, oname: 'a', act: 1 }));
    const out = await server(rows)('whatap_query_data', { projectCode: 1, path: 'mxql/v2/app/act_tx/act_tx_oid', timeRange: '5m', limit: 100 });
    expect(out).not.toContain('server rollup');
    expect(out).not.toContain('The server returned');
  });
});

describe('Filtered on the server', () => {
  it('names $oid only when the query uses it, and flags params it ignores', async () => {
    const run = server(disk(3, 5_000));
    const used = await run('whatap_query_data', { projectCode: 1, path: DISK, timeRange: '1m', limit: 100, params: { $oid: '42' } });
    expect(used).toContain('**Filtered on the server**: `oid` = "42"');
    const pairs = [...(used.match(FILTERED)?.[1] ?? '').matchAll(FILTER_PAIR)].map((m) => [m[1], m[2]]);
    expect(pairs).toEqual([['oid', '42']]);
    // The project's core total has neither a $oid variable nor an oid column: the server ignores both params
    const ignored = await run('whatap_query_data', {
      projectCode: 1, path: 'mxql/v2/sys/server_total_core_count', timeRange: '1m', limit: 100, params: { $oid: '42', $oname: 'srv-a' },
    });
    expect(ignored).not.toContain('Filtered on the server');
    expect(ignored).toContain('**Not applied**: `$oid`, `$oname`');
  });
});

describe('truncation advice', () => {
  it('suggests a downsample bucket larger than the records', async () => {
    const hourly = Array.from({ length: 10 }, (_, i) => ({ time: T0 + i * 3_600_000, _name_: 'srv-a - /', _id_: '/123', usedPercent: 50 }));
    const out = await server(hourly)('whatap_query_data', { projectCode: 1, path: DISK, stime: String(T0), etime: String(T0 + 5 * 86_400_000), limit: 3 });
    expect(out).toContain('use downsample (e.g. "6h")');
    const raw = await server(disk(10, 5_000))('whatap_query_data', { projectCode: 1, path: DISK, timeRange: '5m', limit: 3 });
    expect(raw).toContain('use downsample (e.g. "1m")');
  });
});
