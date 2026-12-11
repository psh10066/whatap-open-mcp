import { describe, it, expect } from 'vitest';
import { groupSqlstat } from '../src/yard/sqlstat-group.ts';
import { CATALOG_RAW } from '../src/data/mxql-catalog.ts';

describe('groupSqlstat', () => {
  it('adds a per-statement sum to every MySQL Top SQL query, after UNFOLD', () => {
    for (const p of ['elapse', 'cpu', 'exec']) {
      const path = `mxql/v2/db/db_mysql_sqlstat_top_${p}`;
      const out = groupSqlstat(path, (CATALOG_RAW as Record<string, string>)[path])!;
      expect(out).toContain('GROUP {pk:[oname, query_hash], merge:[elapsed_time, execute_count, elapsed_max]');
      expect(out).toContain('UPDATE {key:[elapsed_time, execute_count], value:sum}');
      expect(out).toContain('UPDATE {key:elapsed_max, value:max}');
      expect(out.indexOf('GROUP')).toBeGreaterThan(out.indexOf('UNFOLD'));
      expect(out.indexOf('GROUP')).toBeLessThan(out.indexOf('ORDER'));
    }
  });

  it('leaves other engines and unknown columns alone', () => {
    const pg = 'mxql/v2/db/db_postgresql_sqlstat_top_elapse';
    expect(groupSqlstat(pg, (CATALOG_RAW as Record<string, string>)[pg])).toBeNull();
    expect(groupSqlstat('mxql/v2/db/db_mysql_sqlstat_top_x', 'SELECT [oname, query_hash, rows_sent]\nUNFOLD [oname]')).toBeNull();
  });
});
