import { chmod, mkdir, unlink } from 'node:fs/promises';
import { createConnection, createServer, type Server, type Socket } from 'node:net';
import { dirname } from 'node:path';
import { AGENT_LINE_MAX, isAgentMethod, type AgentRequest, type AgentResponse } from '../../shared/agents';

/**
 * O socket por onde o `macleanfy-mcp` fala com o app aberto. Uma linha de JSON por pedido e por
 * resposta; vários pedidos podem correr na mesma conexão, e a resposta leva o `id` do pedido.
 *
 * O socket fica numa pasta 0700 da conta e é ele mesmo 0600: só processos da própria pessoa o
 * alcançam, os mesmos que já poderiam apagar os arquivos dela. O que protege a limpeza de verdade
 * é a aprovação na janela, que o serviço pede antes de apagar.
 */

export type AgentHandler = (request: AgentRequest) => Promise<unknown>;

interface Failure {
  code?: unknown;
  message?: unknown;
}

function toError(error: unknown): AgentResponse['error'] {
  const failure = (error ?? {}) as Failure;
  const code = typeof failure.code === 'string' ? failure.code : 'failed';
  const known = ['bad-request', 'unknown-method', 'unknown-job', 'failed', 'too-large'];
  return {
    code: (known.includes(code) ? code : 'failed') as NonNullable<AgentResponse['error']>['code'],
    message: typeof failure.message === 'string' ? failure.message : String(error),
  };
}

/** Outro processo atende neste socket? Um socket largado por um app que caiu recusa a conexão. */
function answers(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createConnection(path);
    probe.once('connect', () => {
      probe.destroy();
      resolve(true);
    });
    probe.once('error', () => resolve(false));
  });
}

export class AgentBridge {
  private server: Server | null = null;
  private readonly sockets = new Set<Socket>();

  constructor(
    readonly path: string,
    private readonly handler: AgentHandler
  ) {}

  /**
   * Começa a escutar. Devolve falso quando outra cópia do app já atende no mesmo socket (o app
   * instalado aberto enquanto se roda um segundo): ela fica com os agentes.
   */
  async start(): Promise<boolean> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    await chmod(dirname(this.path), 0o700);

    const server = createServer((socket) => this.serve(socket));
    const listen = () =>
      new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(this.path, () => {
          server.off('error', reject);
          resolve();
        });
      });

    try {
      await listen();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
      if (await answers(this.path)) return false;
      await unlink(this.path).catch(() => undefined);
      await listen();
    }
    await chmod(this.path, 0o600);
    this.server = server;
    return true;
  }

  async close(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) return;
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await unlink(this.path).catch(() => undefined);
  }

  private serve(socket: Socket): void {
    this.sockets.add(socket);
    socket.setEncoding('utf8');
    let buffer = '';

    const reply = (response: AgentResponse) => {
      if (!socket.destroyed && socket.writable) socket.write(JSON.stringify(response) + '\n');
    };

    socket.on('data', (chunk: string) => {
      buffer += chunk;
      if (buffer.length > AGENT_LINE_MAX && !buffer.includes('\n')) {
        reply({ id: 0, error: { code: 'too-large', message: 'Pedido grande demais.' } });
        socket.destroy();
        return;
      }
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) void this.answer(line, reply);
      }
    });
    socket.on('error', () => socket.destroy());
    socket.on('close', () => this.sockets.delete(socket));
  }

  private async answer(line: string, reply: (response: AgentResponse) => void): Promise<void> {
    let request: AgentRequest;
    try {
      const parsed = JSON.parse(line) as Partial<AgentRequest>;
      if (typeof parsed?.id !== 'number') throw new Error('sem id');
      if (!isAgentMethod(parsed.method)) {
        reply({ id: parsed.id, error: { code: 'unknown-method', message: `Método desconhecido: ${String(parsed.method)}` } });
        return;
      }
      const params = parsed.params;
      if (params !== undefined && (typeof params !== 'object' || params === null || Array.isArray(params))) throw new Error('params inválido');
      request = { id: parsed.id, method: parsed.method, params, client: typeof parsed.client === 'string' ? parsed.client : undefined };
    } catch {
      reply({ id: 0, error: { code: 'bad-request', message: 'Linha que não é um pedido válido.' } });
      return;
    }

    try {
      reply({ id: request.id, result: await this.handler(request) });
    } catch (error) {
      reply({ id: request.id, error: toError(error) });
    }
  }
}
