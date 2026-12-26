/**
 * Contrato entre o MacleanFy aberto e o `macleanfy-mcp`, o servidor MCP que os agentes de IA
 * (Claude Code, Claude Desktop e outros) usam para analisar e limpar o Mac.
 *
 * Quem manda é o app: o MCP só traduz chamada de ferramenta em pedido. O app escuta num socket
 * Unix dentro da pasta de dados dele, numa subpasta 0700 da conta; nenhum outro usuário do Mac
 * alcança o socket. Cada linha é um JSON: o pedido `{ id, method, params, client }` e a resposta
 * `{ id, result }` ou `{ id, error }`.
 *
 * As regras da interface valem aqui também: só se apaga o que a última análise listou, e nada
 * sai sem a pessoa aprovar na janela do MacleanFy.
 */

export const AGENT_PROTOCOL = 1;

/** O app instalado e o app rodando do código-fonte escutam em sockets diferentes. */
export const AGENT_SOCKET = 'mcp.sock';
export const AGENT_SOCKET_DEV = 'mcp-dev.sock';
/** Subpasta da pasta de dados do app, 0700. */
export const AGENT_DIR = 'agentes';
/** A pasta de dados do app instalado, relativa à pasta pessoal. */
export const APP_DATA = 'Library/Application Support/MacleanFy';
export const APP_BUNDLE_ID = 'dev.macleanfy.app';

/** O macOS corta o caminho de um socket Unix em 104 bytes, contando o zero do fim. */
const SOCKET_PATH_MAX = 103;

/**
 * Onde o socket fica. Quando o caminho na pasta de dados passaria do limite do macOS (conta com
 * nome muito longo), os dois lados caem no mesmo lugar em /tmp, numa pasta da conta.
 */
export function agentSocketPath(userData: string, dev: boolean, uid: number): string {
  const name = dev ? AGENT_SOCKET_DEV : AGENT_SOCKET;
  // Sem node:path: este arquivo também é lido pela interface, que roda sem Node.
  const path = `${userData.replace(/\/+$/, '')}/${AGENT_DIR}/${name}`;
  if (new TextEncoder().encode(path).length <= SOCKET_PATH_MAX) return path;
  return `/tmp/macleanfy-${uid}/${name}`;
}

export const AGENT_METHODS = [
  'status',
  'scan',
  'items',
  'clean',
  'job',
  'ai.scan',
  'ai.items',
  'ai.remove',
  'disk.list',
  'disk.whole',
  'history',
] as const;
export type AgentMethod = (typeof AGENT_METHODS)[number];

export function isAgentMethod(value: unknown): value is AgentMethod {
  return typeof value === 'string' && (AGENT_METHODS as readonly string[]).includes(value);
}

export interface AgentRequest {
  id: number;
  method: AgentMethod;
  params?: Record<string, unknown>;
  /** Quem pede, como o cliente MCP se apresentou ("claude-code"). Aparece no pedido de aprovação. */
  client?: string;
  protocol?: number;
}

export type AgentErrorCode = 'bad-request' | 'unknown-method' | 'unknown-job' | 'failed' | 'too-large';

export interface AgentError {
  code: AgentErrorCode;
  message: string;
}

export interface AgentResponse {
  id: number;
  result?: unknown;
  error?: AgentError;
}

/**
 * Uma chamada demorada (a primeira medida do disco, uma análise inteira, uma limpeza esperando
 * aprovação) não segura a conexão: depois de `waitMs` ela volta assim, e o agente acompanha pelo
 * método `job`.
 */
export interface AgentPending {
  pending: true;
  job: string;
  method: AgentMethod;
  startedAt: number;
  /** O que a tarefa está fazendo, em texto curto ("aguardando aprovação na janela do MacleanFy"). */
  stage: string;
}

export function isAgentPending(value: unknown): value is AgentPending {
  return typeof value === 'object' && value !== null && (value as { pending?: unknown }).pending === true;
}

/** Uma linha de pedido nunca passa disto. */
export const AGENT_LINE_MAX = 1024 * 1024;
/** Espera padrão de uma chamada antes de virar tarefa. */
export const AGENT_WAIT_MS = 40_000;
/** O teto que o agente pode pedir: o cliente MCP desiste antes disso. */
export const AGENT_WAIT_MAX_MS = 55_000;

/** O nome que aparece na janela de aprovação, a partir do que o cliente MCP disse; nulo se ele não disse. */
export function clientLabel(client: unknown): string | null {
  if (typeof client !== 'string' || !client.trim()) return null;
  const known: Record<string, string> = {
    'claude-code': 'Claude Code',
    'claude-ai': 'Claude',
    claude: 'Claude',
    'claude-desktop': 'Claude',
    codex: 'Codex',
    'codex-mcp-client': 'Codex',
    cursor: 'Cursor',
    'cursor-vscode': 'Cursor',
    'gemini-cli': 'Gemini CLI',
  };
  const clean = client.replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 40);
  return known[clean.toLowerCase()] ?? (clean || null);
}

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

/** Unidades decimais, como o Finder e a interface do app mostram. */
export function formatSize(bytes: number, locale = 'pt-BR'): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1000)), UNITS.length - 1);
  const value = bytes / 1000 ** unit;
  const digits = unit < 2 ? 0 : value < 10 ? 2 : value < 100 ? 1 : 0;
  const formatted = new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  return `${formatted} ${UNITS[unit]}`;
}
