import { describe, it, expect } from 'vitest';
import { registerProjectTools } from '../src/tools/project.ts';
import { McpServer } from '../src/mcp/server.ts';
import type { WhatapApiClient } from '../src/api/client.ts';

// The agents API returns only oname, active and host_ip (2026-12-11)
const AGENTS = [{ oname: 'web-01', active: true, host_ip: '10.0.0.1' }, { oname: 'idle', active: false }];

function call(productType: string, rows: unknown[] | Error) {
  const server = new McpServer({ name: 't', version: '0' });
  const sent: string[] = [];
  const client = {
    getAgents: async () => AGENTS,
    getProjectInfo: async () => ({ productType }),
    executeMxqlPath: async (_p: number, q: { mql: string }) => {
      sent.push(q.mql);
      if (rows instanceof Error) throw rows;
      return rows;
    },
  } as unknown as WhatapApiClient;
  registerProjectTools(server, client);
  return { sent, run: () => (server as any)._tools.get('whatap_list_agents').callback({ projectCode: 1 }) };
}

describe('whatap_list_agents OIDs', () => {
  it('server projects read server_base _id_', async () => {
    const t = call('SMS', [{ _name_: 'web-01', _id_: 12345678, cpu: 1 }]);
    const text = (await t.run()).content[0].text;
    expect(t.sent).toEqual(['/v2/sys/server_base']);
    expect(text).toContain('**web-01** - active / IP: 10.0.0.1 (oid: 12345678)');
    expect(text).toContain('**idle** - inactive');
  });

  it('APM projects read act_tx_oid oid', async () => {
    const t = call('APM', [{ oname: 'web-01', oid: -42 }]);
    expect((await t.run()).content[0].text).toContain('(oid: -42)');
    expect(t.sent).toEqual(['/v2/app/act_tx/act_tx_oid']);
  });

  it('other products and failures still list names', async () => {
    const db = call('DB', []);
    expect((await db.run()).content[0].text).toContain('**web-01**');
    expect(db.sent).toEqual([]);
    const boom = call('SMS', new Error('down'));
    expect((await boom.run()).content[0].text).toContain('**web-01** - active');
  });
});
