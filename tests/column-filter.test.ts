import { describe, it, expect } from 'vitest';
import { applyColumnFilters } from '../src/yard/column-filter.ts';
import { CATALOG_RAW } from '../src/data/mxql-catalog.ts';

const DISK = (CATALOG_RAW as Record<string, string>)['mxql/v2/sys/server_disk_usedPercent'];

describe('applyColumnFilters', () => {
  it('turns a param named after a SELECT column into a server FILTER right after SELECT', () => {
    const r = applyColumnFilters(DISK, { $oid: '12345678', $mountPoint: '/' });
    expect(r.applied).toEqual({ mountPoint: '/' });
    expect(r.params).toEqual({ $oid: '12345678' });
    const sel = r.mql.indexOf('SELECT [time, oid, oname, fileSystem, mountPoint, usedPercent]');
    expect(r.mql.indexOf('FILTER {key:mountPoint, value:"/"}')).toBeGreaterThan(sel);
    expect(r.mql.indexOf('FILTER')).toBeLessThan(r.mql.indexOf('DELETE'));
  });

  it("leaves the query's own $variables as params and unknown names alone", () => {
    const r = applyColumnFilters(DISK, { $oid: '1', $nope: 'x' });
    expect(r.applied).toEqual({});
    expect(r.mql).toBe(DISK);
    expect(r.params).toEqual({ $oid: '1', $nope: 'x' });
  });

  it('quotes values safely', () => {
    expect(applyColumnFilters(DISK, { mountPoint: '/data "x"' }).mql).toContain('FILTER {key:mountPoint, value:"/data \\"x\\""}');
  });
});

import { filterableColumns } from '../src/yard/column-filter.ts';

describe('filterableColumns', () => {
  it('lists identifying SELECT columns, not time, metrics or the query\'s own $variables', () => {
    expect(filterableColumns(DISK, ['usedPercent$'])).toEqual(['oname', 'fileSystem', 'mountPoint']);
    const sql = (CATALOG_RAW as Record<string, string>)['mxql/v2/db/db_mysql_sqlstat_top_elapse'];
    expect(filterableColumns(sql)).toEqual(['oname', 'query_hash', 'datname', 'usename', 'client_hostname']);
  });
});
