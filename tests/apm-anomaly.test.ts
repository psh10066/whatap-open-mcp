import { describe, it, expect } from 'vitest';
import { analyzeApmAnomalies } from '../src/tools/mesh.ts';

// Row shapes as /v2/app/* returned them on 2026-12-11: tps_oid and tx_error_oid
// carry no oid, and act_tx_oid names the >8s tier act8.
const T = 1796878800000;
const tps = [0, 1].map((i) => ({ time: T + i * 5000, pcode: 1, tps: 10 + i, _id_: '1_api-a', _name_: 'api-a' }));
const resp = [0, 1].map((i) => ({ time: T + i * 5000, pcode: 1, oid: 42, oname: 'api-a', resp_time: 100, _id_: '1_api-a', _name_: 'api-a' }));
const err = [0, 1].map((i) => ({ time: T + i * 5000, pcode: 1, tx_error: 3, _id_: '1_api-a', _name_: 'api-a' }));
const act = [{ oid: 42, oname: 'api-a', pcode: 1, tps: 0, act0: 0, act3: 0, act8: 7, act: 7 }];

describe('analyzeApmAnomalies', () => {
  it('joins the four sub-queries by agent name and reads act8', () => {
    const [a, ...rest] = analyzeApmAnomalies(tps, resp, err, act, 'medium');
    expect(rest).toHaveLength(0);
    expect(a.oname).toBe('api-a');
    expect(a.oid).toBe('42');
    expect(a.tpsAvg).toBeCloseTo(10.5);
    expect(a.totalErrors).toBe(6);
    expect(a.activeTx8).toBe(7);
  });
});

describe('latency spike and error rate on 5-second series', () => {
  const series = (vals: number[]) =>
    vals.map((v, i) => ({ time: T + i * 5000, oid: 42, oname: 'api-a', resp_time: v, _name_: 'api-a' }));
  const flat = Array.from({ length: 48 }, () => 10);

  it('one outlying sample is not a spike', () => {
    const v = [...flat];
    v[20] = 5000;
    const [a] = analyzeApmAnomalies([], series(v), [], [], 'medium');
    expect(a.anomalies.find((x) => x.type === 'Latency spike')).toBeUndefined();
  });

  it('a minute of seconds-long responses is, with its start time', () => {
    const v = [...flat];
    for (let i = 24; i < 36; i++) v[i] = 2000;
    const [a] = analyzeApmAnomalies([], series(v), [], [], 'medium');
    const spike = a.anomalies.find((x) => x.type === 'Latency spike')!;
    expect(spike.description).toContain(new Date(T + 24 * 5000).toISOString().replace('.000Z', 'Z'));
  });

  it('error rate counts transactions as tps × 5s', () => {
    // 21 tps-seconds over two 5s rows = 105 transactions; 6 errors = 5.7%
    const [a] = analyzeApmAnomalies(tps, [], err, [], 'medium');
    expect(a.anomalies.find((x) => x.type === 'Error surge')?.description).toContain('5.7%');
  });
});
