import { execFile } from 'node:child_process';
import { createConnection, type Socket } from 'node:net';
import { AGENT_PROTOCOL, AGENT_WAIT_MAX_MS, type AgentMethod, type AgentResponse } from '../shared/agents';

/**
 * O lado do `macleanfy-mcp` no socket do app: um pedido por conexão, para o MCP sobreviver ao app
 * fechar e abrir de novo no meio da conversa.
 */

export class AppError extends Error {}

/** Folga além da espera que o próprio app usa antes de devolver a tarefa como pendente. */
const CALL_MARGIN_MS = 20_000;
const LAUNCH_WAIT_MS = 30_000;
const RETRY_MS = 400;

const absent = (error: unknown) => {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOENT' || code === 'ECONNREFUSED';
};

function connect(path: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(path);
    socket.once('connect', () => {
      socket.off('error', reject);
      resolve(socket);
    });
    socket.once('error', reject);
  });
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Abre o MacleanFy sem roubar a frente da tela. O ambiente vai limpo: sem ELECTRON_RUN_AS_NODE. */
export function launchApp(appPath: string | undefined, bundleId: string): Promise<void> {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const args = appPath ? ['-g', '-a', appPath] : ['-g', '-b', bundleId];
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/open', args, { env, timeout: 15_000 }, (error) => (error ? reject(error) : resolve()));
  });
}

export class AppClient {
  private nextId = 1;
  private launching: Promise<void> | null = null;

  constructor(
    private readonly socketPath: string,
    /** Abre o app quando ninguém atende; nulo para nunca abrir (desenvolvimento, testes). */
    private readonly launch: (() => Promise<void>) | null,
    private readonly launchWaitMs = LAUNCH_WAIT_MS
  ) {}

  async call(method: AgentMethod, params: Record<string, unknown>, client?: string): Promise<unknown> {
    const socket = await this.open();
    const id = this.nextId++;
    const timeoutMs = AGENT_WAIT_MAX_MS + CALL_MARGIN_MS;

    return new Promise((resolve, reject) => {
      let buffer = '';
      let settled = false;
      const finish = (error: Error | null, value?: unknown) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (error) reject(error);
        else resolve(value);
      };
      socket.setEncoding('utf8');
      socket.setTimeout(timeoutMs, () => finish(new AppError('O MacleanFy não respondeu a tempo.')));
      socket.on('data', (chunk: string) => {
        buffer += chunk;
        const newline = buffer.indexOf('\n');
        if (newline < 0) return;
        let response: AgentResponse;
        try {
          response = JSON.parse(buffer.slice(0, newline)) as AgentResponse;
        } catch {
          finish(new AppError('Resposta inválida do MacleanFy.'));
          return;
        }
        if (response.error) finish(new AppError(response.error.message));
        else finish(null, response.result);
      });
      socket.on('error', (error) => finish(new AppError(`A conexão com o MacleanFy caiu: ${error.message}`)));
      socket.on('close', () => finish(new AppError('O MacleanFy fechou a conexão antes de responder.')));
      socket.write(JSON.stringify({ id, method, params, client, protocol: AGENT_PROTOCOL }) + '\n');
    });
  }

  private async open(): Promise<Socket> {
    try {
      return await connect(this.socketPath);
    } catch (error) {
      if (!absent(error)) throw new AppError(`Não deu para falar com o MacleanFy: ${(error as Error).message}`);
      if (!this.launch) throw new AppError('O MacleanFy não está aberto. Abra o app e tente de novo.');
    }

    this.launching ??= this.launch().finally(() => (this.launching = null));
    try {
      await this.launching;
    } catch {
      throw new AppError('O MacleanFy não está aberto, e não consegui abri-lo. Ele está instalado em /Applications?');
    }
    const deadline = Date.now() + this.launchWaitMs;
    while (Date.now() < deadline) {
      try {
        return await connect(this.socketPath);
      } catch (error) {
        if (!absent(error)) throw new AppError(`Não deu para falar com o MacleanFy: ${(error as Error).message}`);
        await delay(RETRY_MS);
      }
    }
    throw new AppError('Abri o MacleanFy, mas ele não respondeu. Ele está atualizado (versão com suporte a agentes)?');
  }
}
