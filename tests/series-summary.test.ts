import { describe, it, expect } from 'vitest';
import { formatMxqlResponse, kstRange } from '../src/utils/format.ts';

const T = 1796936400000; // 2026-12-10 21:00 UTC = 2026-12-11 06:00 KST

describe('Summary per series', () => {
  it('keeps mounts apart instead of averaging them together', () => {
    const rows = [
      { _head_: { usedPercent: 'P' } },
      ...[0, 1, 2].flatMap((i) => [
        { time: T + i * 5000, _name_: 'web-01 - /', _id_: '/1', usedPercent: 89 - i },
        { time: T + i * 5000, _name_: 'web-01 - /boot', _id_: '/boot1', usedPercent: 14.5 },
      ]),
    ];
    const out = formatMxqlResponse(rows, { queryMeta: { stime: T, etime: T + 20 * 60_000 } });
    expect(out).toContain('2 series');
    expect(out).toContain('web-01 - / 87–89 % (avg 88 %)');
    expect(out).toContain('web-01 - /boot 14.5–14.5 %');
    expect(out).not.toMatch(/avg 5[01]\./);
  });

  it('uses _min / _max for the range of downsampled rows', () => {
    const rows = [0, 1].flatMap((i) => [
      { time: T + i * 60_000, _id_: '/1', _name_: 'a', usedPercent: 83, usedPercent_min: 81.7, usedPercent_max: 89, samples: 12 },
      { time: T + i * 60_000, _id_: '/2', _name_: 'b', usedPercent: 14, usedPercent_min: 14, usedPercent_max: 14, samples: 12 },
    ]);
    const out = formatMxqlResponse(rows, {});
    expect(out).toContain('a 81.7–89 (avg 83)');
    expect(out).not.toContain('samples by series');
  });

  it('a single series or rows without time keep the combined summary', () => {
    const one = [0, 1, 2].map((i) => ({ time: T + i * 5000, _id_: '/1', v: i }));
    expect(formatMxqlResponse(one, {})).toContain('**v** (0–2');
    const snap = [1, 2, 3].map((i) => ({ oname: `s${i}`, cpu: i * 10 }));
    expect(formatMxqlResponse(snap, {})).toContain('**cpu** (10–30');
  });
});

describe('Period in KST', () => {
  it('appends the KST window after the UTC one', () => {
    expect(kstRange(T, T + 20 * 60_000)).toBe(' (KST 2026-12-11 06:00:00 → 2026-12-11 06:20:00)');
    const out = formatMxqlResponse([{ time: T, v: 1 }], { queryMeta: { stime: T, etime: T + 60_000 } });
    expect(out).toContain('**Period**: 2026-12-10 21:00:00 UTC → 2026-12-10 21:01:00 UTC (KST 2026-12-11 06:00:00 →');
  });
});

describe('Summary skips identifier columns', () => {
  it('does not average SQL / DB / user hashes', () => {
    const rows = [1, 2, 3].map((i) => ({ oname: 'db', query_hash: i * 1000003, datname: 7 * i, usename: 9 * i, client_hostname: 11 * i, elapsed_time: i * 10 }));
    const out = formatMxqlResponse(rows, {});
    expect(out).toContain('**elapsed_time** (10–30');
    expect(out).not.toMatch(/\*\*(query_hash|datname|usename|client_hostname)\*\*/);
  });
});

describe('Threshold Alerts on downsampled rows', () => {
  it('report the bucket maximum (_max), the same peak the link label names', () => {
    const rows = [
      { time: T, _id_: '/1', _name_: 'gw - /', usedPercent: 83.18, usedPercent_min: 81.73, usedPercent_max: 89.02, samples: 12 },
      { time: T + 60_000, _id_: '/1', _name_: 'gw - /', usedPercent: 81.73, usedPercent_min: 81.73, usedPercent_max: 81.74, samples: 12 },
    ];
    const out = formatMxqlResponse(rows, { fieldGuide: { category: 'server_disk' } });
    expect(out).toContain('**usedPercent**: max 89.02 exceeds');
  });
});

describe('per-series summary skips identifiers like the combined one', () => {
  it('does not summarise stime, etime, okind or hashes', () => {
    const T = 1_796_968_800_000;
    const rows = [0, 1, 2].flatMap((i) => [
      { time: T + i * 300_000, stime: T + i * 300_000, etime: T + (i + 1) * 300_000, _name_: 'a', _id_: 'a', okind: 77, tx_hash: 9, tx_count: 10 + i },
      { time: T + i * 300_000, stime: T + i * 300_000, etime: T + (i + 1) * 300_000, _name_: 'b', _id_: 'b', okind: 78, tx_hash: 8, tx_count: 20 + i },
    ]);
    const line = formatMxqlResponse(rows).split('\n').find((l) => l.startsWith('**Summary**'))!;
    expect(line).toContain('**tx_count** by series');
    for (const c of ['stime', 'etime', 'okind', 'tx_hash']) expect(line).not.toContain(`**${c}**`);
  });
});
