import { describe, it, expect } from 'vitest';
import { downsampleRows, recordSpacing } from '../src/utils/downsample.ts';
import { formatMxqlResponse, MAX_CELL_CHARS, MAX_TABLE_CHARS } from '../src/utils/format.ts';

const T = 1796878800000; // a whole minute

describe('downsampleRows', () => {
  // Two mounts of one server, 5s rows over two minutes
  const rows = [
    { _head_: { usedPercent: 'P' } },
    ...[0, 1].flatMap((m) =>
      Array.from({ length: 12 }, (_, i) => [
        { time: T + m * 60_000 + i * 5000, _name_: 'gw - /', _id_: '/1', usedPercent: 80 + m + i / 100 },
        { time: T + m * 60_000 + i * 5000, _name_: 'gw - /boot', _id_: '/boot1', usedPercent: 14 },
      ]).flat()
    ),
  ];

  it('buckets per entity with avg / min / max and samples, keeping units', () => {
    const ds = downsampleRows(rows, 60_000)!;
    expect(ds.inputRows).toBe(48);
    expect(ds.metrics).toEqual(['usedPercent']);
    const [head, ...out] = ds.rows;
    expect(head).toEqual({ _head_: { usedPercent: 'P', usedPercent_min: 'P', usedPercent_max: 'P' } });
    expect(out).toHaveLength(4);
    const root0 = out.find((r) => r._id_ === '/1' && r.time === T)!;
    expect(root0.usedPercent_min).toBe(80);
    expect(root0.usedPercent_max).toBeCloseTo(80.11);
    expect(root0.usedPercent).toBeCloseTo(80.055);
    expect(root0.samples).toBe(12);
  });

  it('does not average identity numbers like oid or hashes', () => {
    // _rows_ differs per row: it must neither become a metric nor split the series
    const ds = downsampleRows([{ time: T, oid: 7, tx_hash: 9, _rows_: 2, tps: 1 }, { time: T + 5000, oid: 7, tx_hash: 9, _rows_: 3, tps: 3 }], 60_000)!;
    expect(ds.metrics).toEqual(['tps']);
    expect(ds.rows).toHaveLength(2);
    expect(ds.rows[1]).toMatchObject({ oid: 7, tx_hash: 9, tps: 2, samples: 2 });
    expect(ds.rows[1]).not.toHaveProperty('_rows_');
  });

  it('returns null for rows without time', () => {
    expect(downsampleRows([{ oname: 'a', cpu: 1 }], 60_000)).toBeNull();
  });
});

describe('output size caps', () => {
  it('long text cells become one escaped line, cut at the cell cap', () => {
    const out = formatMxqlResponse([{ sql: 'SELECT a |\n b ' + 'x'.repeat(1000) }]);
    const line = out.split('\n').find((l) => l.includes('SELECT'))!;
    expect(line).toContain('SELECT a \\| b x');
    expect(line.length).toBeLessThan(MAX_CELL_CHARS + 10);
  });

  it('a table past the size cap is cut at a row boundary and says so', () => {
    const rows = Array.from({ length: 400 }, (_, i) => ({ id: i, text: 'y'.repeat(250) }));
    const out = formatMxqlResponse(rows, { maxRows: 400 });
    expect(out.length).toBeLessThan(MAX_TABLE_CHARS + 2000);
    expect(out).toMatch(/Display cut at \d+ of 400 rows/);
  });
});

describe('fullTable', () => {
  it('maxTableChars: Infinity renders every row', () => {
    const rows = Array.from({ length: 400 }, (_, i) => ({ id: i, text: 'y'.repeat(250) }));
    const out = formatMxqlResponse(rows, { maxRows: 400, maxTableChars: Infinity });
    expect(out).not.toContain('Display cut');
    expect(out).toContain('| 399 |');
  });
});

describe('cut input', () => {
  it('drops the partial last bucket and reports where to continue', () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ time: T + i * 5000, _id_: 'a', tps: 1 }));
    const ds = downsampleRows(rows, 60_000, true)!;
    // 20 rows = 1 whole minute + 8 rows of the next; the second bucket is partial
    expect(ds.rows.slice(1).map((r) => r.time)).toEqual([T]);
    expect(ds.cutAt).toBe(T + 60_000);
  });
});

describe('record spacing', () => {
  it('reports 5s for raw rows and an hour for hourly rollups', () => {
    const raw = Array.from({ length: 24 }, (_, i) => ({ time: T + i * 5000, _id_: 'a', tps: 1 }));
    expect(recordSpacing(raw)).toBe(5000);
    const hourly = Array.from({ length: 24 }, (_, i) => ({ time: T + i * 3_600_000, _id_: 'a', tps: 1 }));
    expect(recordSpacing(hourly)).toBe(3_600_000);
  });
});

describe('summary of downsampled rows', () => {
  it('folds <m>_min/_max into the range of <m> instead of listing them', () => {
    const rows = [0, 1, 2].map((i) => ({
      time: 1_700_000_000_000 + i * 900_000, cpu: 2 + i, cpu_min: 1 + i, cpu_max: 9 - i,
      mem: 50 + i, mem_min: 49, mem_max: 60 + i, samples: 3,
    }));
    const out = formatMxqlResponse(rows);
    const line = out.split('\n').find((l) => l.startsWith('**Summary**'))!;
    expect(line).toContain('**cpu** (1–9');
    expect(line).toContain('**mem** (49–62');
    expect(line).not.toContain('cpu_min');
  });
});

import { formatPromqlResponse } from '../src/utils/format-promql.ts';
describe('promql subquery span', () => {
  it('reports the span of points that start before the window', () => {
    const e = 1_700_003_600_000, s = e - 300_000;
    const rows = [0, 1, 2].map((i) => ({ time: e - 3_600_000 + i * 1_800_000, value: i }));
    const out = formatPromqlResponse(rows, { queryMeta: { stime: s, etime: e } as any });
    expect(out).toContain('**Points span**');
    expect(formatPromqlResponse([{ time: e, value: 1 }], { queryMeta: { stime: s, etime: e } as any })).not.toContain('Points span');
  });
});

import { categoryWindows } from '../src/utils/downsample.ts';
describe('categoryWindows', () => {
  it('reads each query\'s own rollup windows', () => {
    expect(categoryWindows('CATEGORY {"app_counter":6h, "app_counter{m5}":3d, "app_counter{h1}":unlimit }'))
      .toBe('raw data for windows up to 6h, `{m5}` (5-minute rollup) up to 3d, `{h1}` (1-hour rollup) beyond');
    expect(categoryWindows('CATEGORY {"server_disk":1h, "server_disk{m5}":3d, "server_disk{h1}":unlimit } ')).toContain('up to 1h');
    expect(categoryWindows('CATEGORY kube_pod_stat')).toBeUndefined();
  });
});

import { onlyRollup } from '../src/utils/downsample.ts';
describe('onlyRollup', () => {
  it('names the single rollup a query always reads', () => {
    expect(onlyRollup('CATEGORY app_counter{m5}\nTAGLOAD')).toBe('m5');
    expect(onlyRollup('CATEGORY { "app_counter{h1}":unlimit }')).toBe('h1');
    expect(onlyRollup('CATEGORY {"app_counter":6h, "app_counter{m5}":3d }')).toBeUndefined();
    expect(onlyRollup('CATEGORY kube_pod_stat')).toBeUndefined();
    expect(categoryWindows('CATEGORY app_user{m5}')).toBe('only `{m5}` (5-minute rollup) records, at any window');
  });
});

describe('quoted category durations', () => {
  it('reads "2h" like 2h', () => {
    const raw = 'CATEGORY {"llm_perf_stat":"2h", "llm_perf_stat{m5}":"1d", "llm_perf_stat{h1}":"unlimit"}';
    expect(categoryWindows(raw)).toContain('for windows up to 2h');
    expect(onlyRollup(raw)).toBeUndefined();
  });
});

import { expectedSpacing } from '../src/utils/downsample.ts';
describe('expectedSpacing', () => {
  const disk = 'CATEGORY {"server_disk":1h, "server_disk{m5}":3d, "server_disk{h1}":unlimit }';
  it('picks the tier the window falls in', () => {
    expect(expectedSpacing(disk, 30 * 60_000)).toBeUndefined();
    expect(expectedSpacing(disk, 6 * 3_600_000)).toBe(300_000);
    expect(expectedSpacing(disk, 4 * 86_400_000)).toBe(3_600_000);
    expect(expectedSpacing('CATEGORY app_counter{m5}', 60_000)).toBe(300_000);
    expect(expectedSpacing('CATEGORY kube_pod_stat', 4 * 86_400_000)).toBeUndefined();
  });
});

import { rawWindowOf } from '../src/utils/downsample.ts';
import { classifyResultType } from '../src/utils/semantic.ts';
describe('category map edge cases', () => {
  it('keeps the last tier past a map without unlimit', () => {
    expect(expectedSpacing('CATEGORY {"x":1h, "x{m5}":3d }', 5 * 86_400_000)).toBe(300_000);
  });
  it('has no raw window when the map starts with a rollup', () => {
    expect(rawWindowOf('CATEGORY {"x{m5}":3d, "x{h1}":unlimit }')).toBeUndefined();
    expect(rawWindowOf('CATEGORY {"x":1h, "x{m5}":3d }')).toBe('1h');
  });
  it('reads single-quoted keys', () => {
    expect(onlyRollup("CATEGORY {'server_process{m5}': unlimit}")).toBe('m5');
  });
  it('labels a query by the rollup it reads, not by its name', () => {
    const month = 'CATEGORY app_counter{h1}\nSELECT [time, pcode, tps]';
    expect(classifyResultType('mxql/app/tps_pcode_month', { selectFields: ['time', 'pcode', 'tps'], rawMxql: month }).grain)
      .toContain('1h bucket');
  });
});
