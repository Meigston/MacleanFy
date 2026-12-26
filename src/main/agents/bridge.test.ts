import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppClient } from '../../mcp/client';
import { AgentBridge } from './bridge';

describe('AgentBridge', () => {
  let dir: string;
  let bridge: AgentBridge | null;

  beforeEach(async () => {
    // Caminho curto: o macOS corta socket Unix em 104 bytes.
    dir = await mkdtemp('/tmp/mfy-');
    bridge = null;
  });
  afterEach(async () => {
    await bridge?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('answers the MCP client over a socket only the account can reach', async () => {
    const path = join(dir, 'agentes', 'mcp.sock');
    bridge = new AgentBridge(path, async (request) => ({ echo: request.method, params: request.params, client: request.client }));
    expect(await bridge.start()).toBe(true);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await stat(join(dir, 'agentes'))).mode & 0o777).toBe(0o700);

    const client = new AppClient(path, null);
    await expect(client.call('status', { a: 1 }, 'claude-code')).resolves.toEqual({ echo: 'status', params: { a: 1 }, client: 'claude-code' });
  });

  it('sends failures back as errors the client raises', async () => {
    const path = join(dir, 'mcp.sock');
    bridge = new AgentBridge(path, async () => {
      throw Object.assign(new Error('Chame scan antes.'), { code: 'bad-request' });
    });
    await bridge.start();
    await expect(new AppClient(path, null).call('items', {})).rejects.toThrow('Chame scan antes.');
  });

  it('takes over a socket left by an app that crashed, but not one in use', async () => {
    const path = join(dir, 'mcp.sock');
    // O que sobra de um app que caiu: o arquivo no caminho, sem ninguém aceitando conexão.
    await writeFile(path, '');

    bridge = new AgentBridge(path, async () => 'novo');
    expect(await bridge.start()).toBe(true);
    await expect(new AppClient(path, null).call('status', {})).resolves.toBe('novo');

    const second = new AgentBridge(path, async () => 'segundo');
    expect(await second.start()).toBe(false);
    await expect(new AppClient(path, null).call('status', {})).resolves.toBe('novo');
  });

  it('tells the agent the app is closed when nobody listens', async () => {
    await expect(new AppClient(join(dir, 'ninguem.sock'), null).call('status', {})).rejects.toThrow('não está aberto');
  });

  it('opens the app when it is closed and waits for it to answer', async () => {
    const path = join(dir, 'mcp.sock');
    let launched = 0;
    const client = new AppClient(
      path,
      async () => {
        launched++;
        bridge = new AgentBridge(path, async () => 'aberto');
        setTimeout(() => void bridge!.start(), 50);
      },
      5000
    );
    await expect(client.call('status', {})).resolves.toBe('aberto');
    expect(launched).toBe(1);
  });
});
