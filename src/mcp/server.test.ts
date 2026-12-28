import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { AgentMethod } from '../shared/agents';
import { serveMcp } from './server';
import { present, render, TOOLS } from './tools';

function start(call: (method: AgentMethod, params: Record<string, unknown>, client?: string) => Promise<unknown>) {
  const input = new PassThrough();
  const output = new PassThrough();
  const lines: Array<Record<string, unknown>> = [];
  let buffer = '';
  const waiting: Array<() => void> = [];
  output.on('data', (chunk) => {
    buffer += chunk;
    let newline: number;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      lines.push(JSON.parse(buffer.slice(0, newline)));
      buffer = buffer.slice(newline + 1);
      waiting.splice(0).forEach((wake) => wake());
    }
  });
  const done = serveMcp(input, output, {
    version: '1.2.3',
    instructions: 'instruções',
    tools: TOOLS,
    prompts: [{ name: 'limpeza-inteligente', title: 'Limpeza', description: 'roteiro', text: '# Roteiro' }],
    call,
  });
  const request = async (id: number, method: string, params?: Record<string, unknown>) => {
    input.write(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }) + '\n');
    for (;;) {
      const found = lines.find((line) => line.id === id);
      if (found) return found;
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
  };
  return { input, request, lines, done };
}

describe('MCP server', () => {
  it('introduces itself with the protocol version the client asked for', async () => {
    const { request } = start(async () => null);
    const reply = await request(1, 'initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code' }, capabilities: {} });
    expect(reply.result).toMatchObject({
      protocolVersion: '2025-06-18',
      serverInfo: { name: 'macleanfy', version: '1.2.3' },
      capabilities: { tools: {}, prompts: {} },
    });
  });

  it('lists the tools, marking the ones that delete', async () => {
    const { request } = start(async () => null);
    const reply = (await request(2, 'tools/list')) as { result: { tools: Array<{ name: string; annotations: { destructiveHint?: boolean } }> } };
    const destructive = reply.result.tools.filter((tool) => tool.annotations.destructiveHint).map((tool) => tool.name);
    expect(destructive.sort()).toEqual(['clean', 'remove_ai_leftovers']);
    expect(reply.result.tools.map((tool) => tool.name)).toContain('get_status');
  });

  it('carries a tool call to the app with the client name, and sizes come back readable', async () => {
    const calls: unknown[] = [];
    const { request } = start(async (method, params, client) => {
      calls.push({ method, params, client });
      return { total: 45_700_000_000, categories: [] };
    });
    await request(1, 'initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code' } });
    const reply = (await request(3, 'tools/call', { name: 'scan', arguments: { categories: ['project-caches'] } })) as {
      result: { content: Array<{ text: string }>; isError?: boolean };
    };
    expect(calls).toEqual([{ method: 'scan', params: { categories: ['project-caches'] }, client: 'claude-code' }]);
    expect(reply.result.isError).toBeUndefined();
    expect(JSON.parse(reply.result.content[0].text)).toEqual({ total: '45.7 GB', categories: [] });
  });

  it('maps clean arguments to the app request, dry run included', () => {
    const clean = TOOLS.find((tool) => tool.name === 'clean')!;
    expect(clean.request({ items: [{ category: 'trash' }], dry_run: true, wait_seconds: 5 })).toEqual({
      method: 'clean',
      params: { items: [{ category: 'trash' }], dryRun: true, waitMs: 5000 },
    });
  });

  it('turns an app failure into a tool error the model reads', async () => {
    const { request } = start(async () => {
      throw new Error('O MacleanFy não está aberto.');
    });
    const reply = (await request(4, 'tools/call', { name: 'get_status', arguments: {} })) as { result: { content: Array<{ text: string }>; isError: boolean } };
    expect(reply.result).toEqual({ content: [{ type: 'text', text: 'O MacleanFy não está aberto.' }], isError: true });
  });

  it('serves the smart cleanup prompt', async () => {
    const { request } = start(async () => null);
    const list = (await request(5, 'prompts/list')) as { result: { prompts: Array<{ name: string }> } };
    expect(list.result.prompts.map((p) => p.name)).toEqual(['limpeza-inteligente']);
    const prompt = (await request(6, 'prompts/get', { name: 'limpeza-inteligente' })) as { result: { messages: Array<{ content: { text: string } }> } };
    expect(prompt.result.messages[0].content.text).toBe('# Roteiro');
  });

  it('answers unknown methods with an error and ignores notifications', async () => {
    const { input, request, lines } = start(async () => null);
    input.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const reply = (await request(7, 'resources/list')) as { error: { code: number } };
    expect(reply.error.code).toBe(-32601);
    expect(lines).toHaveLength(1);
  });

  it('ends when the client closes stdin', async () => {
    const { input, done } = start(async () => null);
    input.end();
    await expect(done).resolves.toBeUndefined();
  });
});

describe('presenting results', () => {
  it('writes sizes and dates for people, leaving counts alone', () => {
    const out = present({ size: 1_500_000, count: 3, lastUsed: 0, items: [{ size: 2_000_000_000 }] }) as Record<string, unknown>;
    expect(out).toEqual({ size: '1.50 MB', count: 3, lastUsed: null, items: [{ size: '2.00 GB' }] });
  });

  it('writes what an unmeasured category takes and the overcount as sizes too', () => {
    expect(present({ overcount: 9_000_000_000, unmeasured: { reason: 'docker-off', occupied: 62_700_000_000 } })).toEqual({
      overcount: '9.00 GB',
      unmeasured: { reason: 'docker-off', occupied: '62.7 GB' },
    });
  });

  it('tells the model how to follow a pending job', () => {
    const text = render({ pending: true, job: 'job-3', method: 'clean', startedAt: 1, stage: 'aguardando aprovação' });
    expect(text).toContain('wait_job');
    expect(text).toContain('job-3');
  });
});
