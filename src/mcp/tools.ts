import { CATEGORIES } from '../core/types';
import { formatSize, isAgentPending, type AgentMethod } from '../shared/agents';

/**
 * As ferramentas que o MacleanFy oferece aos agentes. Cada uma vira um pedido ao app aberto; os
 * nomes seguem a convenção do MCP (inglês), e as descrições, que o modelo lê, ficam em português.
 */

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: ToolAnnotations;
  /** O pedido ao app. */
  request(args: Record<string, unknown>): { method: AgentMethod; params: Record<string, unknown> };
}

const CATEGORY_IDS = Object.keys(CATEGORIES);
const categoryList = CATEGORY_IDS.map((id) => `${id} (${CATEGORIES[id as keyof typeof CATEGORIES].name})`).join(', ');

const readOnly: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: false,
});
const wait = {
  wait_seconds: {
    type: 'number',
    minimum: 0,
    maximum: 55,
    description: 'Quanto esperar antes de devolver a tarefa como pendente (padrão 40).',
  },
};
const waitMs = (args: Record<string, unknown>) =>
  typeof args.wait_seconds === 'number' ? { waitMs: Math.round(args.wait_seconds * 1000) } : {};

export const TOOLS: ToolDef[] = [
  {
    name: 'get_status',
    title: 'Estado do MacleanFy',
    description:
      'Versão do MacleanFy, espaço total e livre do disco, se o app tem Acesso Total ao Disco (sem ele a Lixeira, o Mail e afins aparecem vazios) e as categorias de limpeza que o app conhece, com o nível de segurança de cada uma. Comece por aqui.',
    inputSchema: object({}),
    annotations: readOnly,
    request: () => ({ method: 'status', params: {} }),
  },
  {
    name: 'whole_disk',
    title: 'Disco inteiro',
    description:
      'Onde está o espaço do disco inteiro, em partes que fecham a conta com o APFS: macOS, memória virtual, dados do sistema, caches, desenvolvimento, apps, pasta pessoal (por fatias: dev, IA, caches, iCloud, Fotos, Mail, Lixeira…). A primeira medida da pasta pessoal pode levar minutos: a ferramenta devolve uma tarefa pendente, e wait_job a acompanha. Os números já descontam as montagens de aparelhos e as cópias que o Chrome deixa de si mesmo. Se vier overcount, as pastas somam esse tanto a mais do que o disco usa, por causa de outros clones do APFS: não some os segmentos como se fossem espaço a liberar.',
    inputSchema: object({
      refresh: { type: 'boolean', description: 'Mede tudo de novo em vez de reaproveitar a medida recente.' },
      ...wait,
    }),
    annotations: readOnly,
    request: (args) => ({ method: 'disk.whole', params: { measure: true, refresh: args.refresh === true, ...waitMs(args) } }),
  },
  {
    name: 'disk_usage',
    title: 'Pastas que mais ocupam',
    description:
      'As maiores subpastas e arquivos de uma pasta dentro da pasta pessoal, do maior para o menor. Sem path, a própria pasta pessoal. A primeira chamada mede a pasta pessoal inteira (minutos); depois a navegação é instantânea.',
    inputSchema: object({
      path: { type: 'string', description: 'Caminho absoluto dentro da pasta pessoal. Padrão: a pasta pessoal.' },
      top: { type: 'integer', minimum: 1, maximum: 200, description: 'Quantas entradas devolver (padrão 25).' },
      ...wait,
    }),
    annotations: readOnly,
    request: (args) => ({
      method: 'disk.list',
      params: { ...(typeof args.path === 'string' ? { path: args.path } : {}), ...(typeof args.top === 'number' ? { top: args.top } : {}), ...waitMs(args) },
    }),
  },
  {
    name: 'scan',
    title: 'Analisar o Mac',
    description: `Analisa o Mac nas categorias pedidas, ou em todas, e devolve o total de cada uma com os maiores itens. Nada é apagado. Item marcado "running" está aberto agora e não pode ser limpo. Categoria com "unmeasured" não foi medida, e o total zero dela não quer dizer que não há o que limpar: diga isso à pessoa. Categorias: ${categoryList}. Para limpeza inteligente comece por project-caches, ide-versions, installers, dev-cache, docker, simulators e trash; duplicates e large-files varrem a pasta pessoal inteira e demoram.`,
    inputSchema: object({
      categories: { type: 'array', items: { type: 'string', enum: CATEGORY_IDS }, description: 'Ids das categorias. Padrão: todas.' },
      top: { type: 'integer', minimum: 0, maximum: 50, description: 'Maiores itens por categoria na resposta (padrão 8).' },
      ...wait,
    }),
    annotations: readOnly,
    request: (args) => ({
      method: 'scan',
      params: {
        ...(Array.isArray(args.categories) ? { categories: args.categories } : {}),
        ...(typeof args.top === 'number' ? { top: args.top } : {}),
        ...waitMs(args),
      },
    }),
  },
  {
    name: 'list_items',
    title: 'Itens de uma categoria',
    description: 'Todos os itens que a última análise achou numa categoria, do maior para o menor, em páginas. Use os caminhos daqui no clean.',
    inputSchema: object(
      {
        category: { type: 'string', enum: CATEGORY_IDS },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Padrão 50.' },
      },
      ['category']
    ),
    annotations: readOnly,
    request: (args) => ({ method: 'items', params: { category: args.category, offset: args.offset, limit: args.limit } }),
  },
  {
    name: 'clean',
    title: 'Limpar',
    description:
      'Apaga de vez (sem passar pela Lixeira) itens que a última análise listou. Cada entrada é uma categoria e, opcionalmente, os caminhos dela; sem paths entram todos os itens da categoria que não estão abertos agora. Antes de apagar, o MacleanFy mostra na tela um pedido de aprovação com a lista e o total: nada sai sem a pessoa clicar em Apagar. Avise a pessoa que o pedido apareceu na janela do MacleanFy. Com dry_run só calcula o que sairia, sem pedir nada. Caminho que não veio da análise é ignorado. Confirme com a pessoa no chat antes de chamar.',
    inputSchema: object(
      {
        items: {
          type: 'array',
          minItems: 1,
          items: object(
            {
              category: { type: 'string', enum: CATEGORY_IDS },
              paths: { type: 'array', items: { type: 'string' }, description: 'Caminhos da última análise. Sem paths: a categoria inteira.' },
            },
            ['category']
          ),
        },
        dry_run: { type: 'boolean', description: 'Só calcula, sem apagar nem pedir aprovação.' },
        ...wait,
      },
      ['items']
    ),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    request: (args) => ({ method: 'clean', params: { items: args.items, dryRun: args.dry_run === true, ...waitMs(args) } }),
  },
  {
    name: 'scan_ai_leftovers',
    title: 'Sobras das ferramentas de IA',
    description:
      'O que as ferramentas de IA deixaram no disco: sessões e transcrições antigas do Claude Code, worktrees de agentes, versões velhas do Claude Code e do app Claude, caches, logs, scratchpads em /tmp, modelos locais (LM Studio, Ollama, Hugging Face), Codex, Cursor, Gemini e outros. Cada item diz se é frio (parado há 7+ dias) ou quente, se está em uso e se dá para remover por aqui (removable).',
    inputSchema: object({ limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Itens na resposta, dos maiores (padrão 40).' }, ...wait }),
    annotations: readOnly,
    request: (args) => ({ method: 'ai.scan', params: { ...(typeof args.limit === 'number' ? { limit: args.limit } : {}), ...waitMs(args) } }),
  },
  {
    name: 'list_ai_leftovers',
    title: 'Mais sobras de IA',
    description: 'Pagina os itens da última scan_ai_leftovers.',
    inputSchema: object({ offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 200 } }),
    annotations: readOnly,
    request: (args) => ({ method: 'ai.items', params: { offset: args.offset, limit: args.limit } }),
  },
  {
    name: 'remove_ai_leftovers',
    title: 'Remover sobras de IA',
    description:
      'Manda para a Lixeira (worktrees saem pelo git) itens da última scan_ai_leftovers, pelos ids. Só entram os removable. O MacleanFy pede aprovação na janela antes. O espaço só volta ao esvaziar a Lixeira (clean com a categoria trash). Confirme com a pessoa no chat antes de chamar.',
    inputSchema: object({ ids: { type: 'array', minItems: 1, items: { type: 'string' } }, ...wait }, ['ids']),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    request: (args) => ({ method: 'ai.remove', params: { ids: args.ids, ...waitMs(args) } }),
  },
  {
    name: 'get_history',
    title: 'Histórico de limpezas',
    description: 'Quanto o MacleanFy já liberou e as limpezas recentes (do app e dos agentes).',
    inputSchema: object({}),
    annotations: readOnly,
    request: () => ({ method: 'history', params: {} }),
  },
  {
    name: 'wait_job',
    title: 'Acompanhar tarefa',
    description: 'Espera uma tarefa que outra ferramenta devolveu como pendente (medida do disco, análise longa, limpeza aguardando aprovação) e devolve o resultado quando ela terminar.',
    inputSchema: object({ job: { type: 'string', description: 'O id da tarefa (job-N).' }, ...wait }, ['job']),
    annotations: readOnly,
    request: (args) => ({ method: 'job', params: { job: args.job, ...waitMs(args) } }),
  },
];

export const TOOL_BY_NAME = new Map(TOOLS.map((tool) => [tool.name, tool]));

const SIZE_KEYS = new Set([
  'size',
  'total',
  'totalSize',
  'bytes',
  'free',
  'freed',
  'freedSpace',
  'purgeable',
  'data',
  'home',
  'systemVolumes',
  'overcount',
  'occupied',
  'removableTotal',
  'totalFreedSpace',
  'wouldFree',
]);
const TIME_KEYS = new Set(['scannedAt', 'modifiedAt', 'usedAt', 'lastUsed', 'measuredAt', 'since', 'at', 'startedAt']);

function localTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Tamanhos e datas legíveis: o modelo lê "12.3 GB" e "2026-12-26 14:05" melhor do que números crus. */
export function present(value: unknown, key?: string): unknown {
  if (typeof value === 'number' && key) {
    if (SIZE_KEYS.has(key)) return formatSize(value, 'en');
    if (TIME_KEYS.has(key)) return value > 0 ? localTime(value) : null;
    return value;
  }
  if (Array.isArray(value)) return value.map((entry) => present(entry));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, present(v, k)]));
  }
  return value;
}

/** O texto que volta ao modelo. */
export function render(result: unknown): string {
  if (isAgentPending(result)) {
    return `Ainda em andamento: ${result.stage} (tarefa ${result.job}). Chame wait_job com {"job": "${result.job}"} para acompanhar.`;
  }
  return JSON.stringify(present(result), null, 1);
}
