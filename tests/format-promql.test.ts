import { describe, it, expect } from 'vitest';
import { formatPromqlResponse } from '../src/utils/format-promql.ts';

const HOUR = { stime: 1796878800000, etime: 1796882400000 };

describe('formatPromqlResponse window notes', () => {
  it('one point per series over a long window → says it is the end value and how to get a series', () => {
    const rows = [
      { time: HOUR.etime, value: 1, topic: 'a' },
      { time: HOUR.etime, value: 2, topic: 'b' },
    ];
    const out = formatPromqlResponse(rows, { queryMeta: HOUR });
    expect(out).toContain('One point per series');
    expect(out).toContain('[1h:5m]');
  });

  it('a real series (subquery) → no end-value note', () => {
    const rows = [0, 1, 2].map((i) => ({ time: HOUR.stime + i * 300_000, value: i }));
    expect(formatPromqlResponse(rows, { queryMeta: HOUR })).not.toContain('One point per series');
  });

  it('rows at the limit → truncation note', () => {
    const rows = [0, 1, 2].map((i) => ({ time: HOUR.etime, value: i, topic: `t${i}` }));
    expect(formatPromqlResponse(rows, { queryMeta: HOUR, maxRows: 3 })).toContain('Truncated at limit 3 rows');
  });
});

describe('formatPromqlResponse series rendering', () => {
  const series = Array.from({ length: 61 }, (_, i) => ({ time: HOUR.stime + i * 60_000, value: i }));

  it('shows a one-minute hour within the row limit, not the first 20 points', () => {
    const out = formatPromqlResponse(series, { queryMeta: HOUR, maxRows: 100 });
    expect(out).not.toContain('more rows');
    expect(out).toContain('| 60 |');
  });

  it('summary covers every point even when some are not shown', () => {
    // Uneven series: a has 61 points, b one; 62 rows share 31 per series, so 30 of a are hidden
    const rows = [...series.map((r) => ({ ...r, topic: 'a' })), { time: HOUR.etime, value: 61, topic: 'b' }];
    const out = formatPromqlResponse(rows, { queryMeta: HOUR, maxRows: 62 });
    expect(out).toContain('30 more rows');
    expect(out).toMatch(/value 0–61, avg 30\.5/);
  });
});

import { formatPromqlResponse as fmtP } from '../src/utils/format-promql.ts';
describe('result type label', () => {
  it('calls one point per series a vector and several a matrix', () => {
    const e = 1_700_003_600_000;
    expect(fmtP([{ time: e, value: 1, a: 'x' }, { time: e, value: 2, a: 'y' }], { queryMeta: { stime: e - 300_000, etime: e } as any })).toContain('**Result**: vector');
    expect(fmtP([{ time: e - 60_000, value: 1 }, { time: e, value: 2 }], { queryMeta: { stime: e - 300_000, etime: e } as any })).toContain('**Result**: matrix');
  });
});
