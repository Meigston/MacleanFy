import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import type { AgentMethod } from '../shared/agents';
import { render, type ToolDef } from './tools';

/**
 * Um servidor MCP pelo stdio, do tamanho do que o MacleanFy precisa: ferramentas e prompts.
 * Mensagens JSON-RPC 2.0, uma por linha (o transporte stdio do MCP). Nada além do protocolo vai
 * para a saída padrão; avisos vão para a de erro.
 */

export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

export interface PromptDef {
  name: string;
  title: string;
  description: string;
  text: string;
}

export interface McpOptions {
  version: string;
  instructions: string;
  tools: readonly ToolDef[];
  prompts: readonly PromptDef[];
  /** Leva o pedido ao app; rejeita com a mensagem que o modelo deve ler. */
  call(method: AgentMethod, params: Record<string, unknown>, client: string | undefined): Promise<unknown>;
}

type Id = string | number;

interface Message {
  jsonrpc?: string;
  id?: Id | null;
  method?: string;
  params?: Record<string, unknown>;
}

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string
  ) {
    super(message);
  }
}

export function serveMcp(input: Readable, output: Writable, options: McpOptions): Promise<void> {
  let client: string | undefined;
  const tools = new Map(options.tools.map((tool) => [tool.name, tool]));
  const prompts = new Map(options.prompts.map((prompt) => [prompt.name, prompt]));

  const send = (message: Record<string, unknown>) => output.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');

  async function dispatch(method: string, params: Record<string, unknown>): Promise<unknown> {
    switch (method) {
      case 'initialize': {
        const info = (params.clientInfo ?? {}) as { name?: unknown };
        if (typeof info.name === 'string') client = info.name;
        const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
        return {
          protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[1],
          capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
          serverInfo: { name: 'macleanfy', title: 'MacleanFy', version: options.version },
          instructions: options.instructions,
        };
      }
      case 'ping':
        return {};
      case 'tools/list':
        return {
          tools: options.tools.map(({ name, title, description, inputSchema, annotations }) => ({
            name,
            title,
            description,
            inputSchema,
            annotations: { title, ...annotations },
          })),
        };
      case 'tools/call': {
        const tool = typeof params.name === 'string' ? tools.get(params.name) : undefined;
        if (!tool) throw new RpcError(INVALID_PARAMS, `Ferramenta desconhecida: ${String(params.name)}`);
        const args = params.arguments && typeof params.arguments === 'object' ? (params.arguments as Record<string, unknown>) : {};
        const { method: appMethod, params: appParams } = tool.request(args);
        try {
          const result = await options.call(appMethod, appParams, client);
          return { content: [{ type: 'text', text: render(result) }] };
        } catch (error) {
          return { content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }], isError: true };
        }
      }
      case 'prompts/list':
        return { prompts: options.prompts.map(({ name, title, description }) => ({ name, title, description, arguments: [] })) };
      case 'prompts/get': {
        const prompt = typeof params.name === 'string' ? prompts.get(params.name) : undefined;
        if (!prompt) throw new RpcError(INVALID_PARAMS, `Prompt desconhecido: ${String(params.name)}`);
        return { description: prompt.description, messages: [{ role: 'user', content: { type: 'text', text: prompt.text } }] };
      }
      default:
        throw new RpcError(METHOD_NOT_FOUND, `Método não suportado: ${method}`);
    }
  }

  async function handle(message: Message): Promise<void> {
    const isRequest = message.id !== undefined && message.id !== null;
    if (typeof message.method !== 'string') {
      // Resposta a algo que o servidor nunca pede, ou lixo: só pedido com id merece erro.
      if (isRequest) send({ id: message.id, error: { code: INVALID_REQUEST, message: 'Pedido sem método.' } });
      return;
    }
    // Notificações (initialized, cancelled) não têm resposta.
    if (!isRequest) return;
    try {
      const result = await dispatch(message.method, message.params ?? {});
      send({ id: message.id, result });
    } catch (error) {
      const code = error instanceof RpcError ? error.code : -32603;
      send({ id: message.id, error: { code, message: error instanceof Error ? error.message : String(error) } });
    }
  }

  return new Promise((resolve) => {
    const lines = createInterface({ input, crlfDelay: Infinity });
    const running = new Set<Promise<void>>();
    lines.on('line', (line) => {
      if (!line.trim()) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        send({ id: null, error: { code: PARSE_ERROR, message: 'JSON inválido.' } });
        return;
      }
      for (const message of Array.isArray(parsed) ? parsed : [parsed]) {
        const task = handle((message ?? {}) as Message);
        running.add(task);
        void task.finally(() => running.delete(task));
      }
    });
    lines.on('close', () => {
      void Promise.allSettled([...running]).then(() => resolve());
    });
  });
}
