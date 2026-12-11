import { describe, it, expect } from 'vitest';
import { transactionStatQuery, sqlStatQuery } from '../src/yard/stat-adaptors.ts';
import { scanMarkers } from '../src/yard/markers.ts';
import { transactionTable, sqlTable } from '../src/tools/transactions.ts';

const T = 1796878800000;
const H = 3_600_000;

describe('transaction / sql stat queries', () => {
  it('fill every marker, order before and after RENAME, and cap the rows', () => {
    const q = transactionStatQuery(T, T + H, 7, 'count');
    expect(q.path).toBe('mxql/apm/stat/transaction_stat');
    expect(scanMarkers(q.mql).hasMarkers).toBe(false);
    expect(q.mql).toContain('ORDER {key:tx_count, sort:desc}');
    expect(q.mql).toContain('ORDER {key:count, sort:desc}');
    expect(q.mql).toContain('LIMIT 7');
  });

  it('switch to the hourly templates from a day on', () => {
    expect(transactionStatQuery(T, T + 24 * H, 5).path).toBe('mxql/apm/stat/transaction_stat_1h');
    const sql = sqlStatQuery(T, T + 24 * H, 5);
    expect(sql.path).toBe('mxql/apm/stat/sql_stat_1h');
    expect(scanMarkers(sql.mql).hasMarkers).toBe(false);
    expect(sql.mql).toContain('ORDER {key:timeSum, sort:desc}');
  });
});

describe('summary tables', () => {
  it('show names, per-call times and escape pipes', () => {
    const tx = transactionTable([{ service: '/v1/a|b+GET', count: 8074, error: 0, timeAvg: 159.785, timeMax: 785, timeSum: 1290103, txSqlTimeAvg: 96.8, txHttpcTimeAvg: 5.5 }]);
    expect(tx[2]).toBe('| 1 | /v1/a\\|b+GET | 8,074 | 0 | 159ms | 785ms | 1,290,103ms | 96ms | 5ms |');
    const sql = sqlTable([{ sql: 'SELECT a\n  FROM t\n WHERE id = ?', db: 'jdbc:mysql://x:3306', countTotal: 3, countError: 0, timeAvg: 8.4, timeMax: 684, timeSum: 25, crudMetrics: 'S:[t]', service: '/v1/a' }]);
    expect(sql[2]).toContain('| SELECT a FROM t WHERE id = ? | jdbc:mysql://x:3306 | 3 |');
  });
});

describe('group-cap note with an exact total', () => {
  it('gives the missing share and, when small, says the ranking holds', async () => {
    const { coverageNote } = await import('../src/tools/errors.ts');
    const small = coverageNote({ groups: 10_000, covered: 261_919 }, 262_014)!;
    expect(small).toContain('0.04% missing');
    expect(small).toContain('no need to split');
    const large = coverageNote({ groups: 10_000, covered: 66_494 }, 85_093)!;
    expect(large).toContain('21.9% missing');
    expect(large).toContain('Narrow the time range');
  });

  it('total query is one group over the right category', async () => {
    const { statTotalMql } = await import('../src/yard/stat-adaptors.ts');
    expect(statTotalMql(T, T + H, 'tx')).toContain('CATEGORY db3_stat_tx\n');
    expect(statTotalMql(T, T + 24 * H, 'sql')).toContain('CATEGORY db3_stat_sql{h1}');
  });
});
