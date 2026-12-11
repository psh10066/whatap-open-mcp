import { describe, it, expect } from 'vitest';
import { formatSemanticHeader } from '../src/utils/semantic.ts';
import { recordSpacing, rawWindowOf, spacingLabel } from '../src/utils/downsample.ts';
import { CATALOG_RAW } from '../src/data/mxql-catalog.ts';

const SEM = { resultType: 'timeseries', grain: 'agent x 5s bucket', sort: 'time asc', rankingSafe: false } as any;

describe('Rows header', () => {
  it('has + only when the limit may have cut rows', () => {
    expect(formatSemanticHeader(SEM, { displayed: 72, total: 72, truncated: false })).toContain('**Rows**: 72 |');
    expect(formatSemanticHeader(SEM, { displayed: 100, total: 100, truncated: true })).toContain('**Rows**: 100+ (limit reached');
  });
});

describe('rollup detection', () => {
  const T = 1796878800000;
  it('measures 5s raw rows and 5-minute rollups per series', () => {
    const raw = [0, 1, 2].flatMap((i) => [
      { time: T + i * 5000, _id_: '/1', v: 1 },
      { time: T + i * 5000, _id_: '/boot1', v: 1 },
    ]);
    expect(recordSpacing(raw)).toBe(5000);
    expect(recordSpacing([0, 1, 2].map((i) => ({ time: T + i * 300_000, _id_: '/1', v: 1 })))).toBe(300_000);
    expect(spacingLabel(300_000)).toBe('5-minute');
    expect(spacingLabel(3_600_000)).toBe('1-hour');
  });

  it('reads the raw window from the catalog category map', () => {
    expect(rawWindowOf((CATALOG_RAW as Record<string, string>)['mxql/v2/sys/server_disk_usedPercent'])).toBe('1h');
    expect(rawWindowOf((CATALOG_RAW as Record<string, string>)['mxql/v2/app/tps_oid'])).toBe('6h');
    expect(rawWindowOf('CATEGORY server_disk')).toBeUndefined();
  });
});
