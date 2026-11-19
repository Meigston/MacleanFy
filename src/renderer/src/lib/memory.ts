import {
  MEMORY_BLOCK_ORDER,
  type EndResultDTO,
  type MemoryBlock,
  type MemoryGroupDTO,
  type MemoryProcessDTO,
  type MemoryReportDTO,
} from '../../../shared/api';
import type { StringKey } from '../i18n/strings';

/** Uma linha que a lista ordena: um grupo, ou um processo de um grupo aberto. */
export interface Ranked {
  key: string;
  name: string;
  value: number;
}

/** Quanto um item precisa passar o de cima para trocar de lugar com ele. */
export const PASS_RATIO = 1.1;

/** Valor estranho (NaN, negativo, infinito) conta como 0: a ordem nunca quebra por causa dele. */
const rankValue = (value: number): number => (Number.isFinite(value) && value > 0 ? value : 0);

const textOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Maior valor primeiro, depois o nome, depois a chave. Só comparações: nenhuma conta subtrai valores. */
function byValue(a: Ranked, b: Ranked): number {
  const va = rankValue(a.value);
  const vb = rankValue(b.value);
  if (va !== vb) return va > vb ? -1 : 1;
  return a.name.localeCompare(b.name) || textOrder(a.key, b.key);
}

/**
 * A ordem das linhas na próxima tela. `frozen` (mouse ou foco de teclado na lista, diálogo aberto): quem
 * já estava fica onde estava, quem sumiu sai, quem chegou entra no fim. Senão, parte da ordem anterior e
 * um item só sobe acima do vizinho de cima quando vale mais que ele × PASS_RATIO.
 *
 * Com faixas fixas, dois valores dos dois lados de um corte trocariam de lugar a cada leitura; com a
 * histerese, a troca só acontece com uma diferença de 10% de verdade.
 */
export function orderKeys(previous: readonly string[], items: readonly Ranked[], frozen: boolean): string[] {
  const byKey = new Map<string, Ranked>();
  for (const item of items) if (!byKey.has(item.key)) byKey.set(item.key, item);

  const order: Ranked[] = [];
  const placed = new Set<string>();
  for (const key of previous) {
    const item = byKey.get(key);
    if (item && !placed.has(key)) {
      order.push(item);
      placed.add(key);
    }
  }
  const fresh = [...byKey.values()].filter((item) => !placed.has(item.key)).sort(byValue);
  order.push(...fresh);

  if (!frozen) {
    // Uma passada de inserção: no fim, nenhum item vale mais que o de cima × PASS_RATIO.
    for (let index = 1; index < order.length; index++) {
      for (let j = index; j > 0 && rankValue(order[j].value) > rankValue(order[j - 1].value) * PASS_RATIO; j--) {
        [order[j - 1], order[j]] = [order[j], order[j - 1]];
      }
    }
  }
  return order.map((item) => item.key);
}

export interface ShownOptions {
  /** "Mostrar todos" ligado. */
  all: boolean;
  /** Quantos aparecem antes do "Mostrar todos". */
  limit: number;
  open: ReadonlySet<string>;
  /** A lista parada (mouse ou foco de teclado nela, diálogo aberto), como no `orderKeys`. */
  frozen: boolean;
  /** As chaves à mostra na tela anterior. */
  shown: ReadonlySet<string>;
}

/**
 * Os grupos à mostra: os primeiros, mais os abertos que caíram abaixo deles (um grupo aberto nunca some
 * da tela). Com a lista parada, quem já estava à mostra continua, mesmo recolhido: a linha clicada não
 * some debaixo do cursor nem puxa as de baixo para o lugar dela. O corte volta a valer quando a lista anda.
 */
export function shownGroups<T extends { key: string }>(ordered: readonly T[], options: ShownOptions): T[] {
  if (options.all) return [...ordered];
  return ordered.filter(
    (group, index) => index < options.limit || options.open.has(group.key) || (options.frozen && options.shown.has(group.key))
  );
}

/** "12,4%" em pt-BR, "12.4%" em inglês. */
export function formatPercent(value: number, locale: string, digits = 0): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(safe)}%`;
}

/** O motivo que o grupo mostra quando nenhum processo dele pode sair; nada quando algum pode. */
export function groupBlock(processes: readonly MemoryProcessDTO[]): MemoryBlock | undefined {
  if (processes.length === 0 || processes.some((entry) => !entry.blocked)) return undefined;
  return MEMORY_BLOCK_ORDER.find((reason) => processes.some((entry) => entry.blocked === reason));
}

const counted = (block: MemoryBlock | undefined) => block === 'system' || block === 'other-user';

/**
 * O relatório sem os pids que acabaram de sair, para eles sumirem da tela antes da próxima leitura.
 * Refaz as somas, o `endable`, o `blocked` e o `kind` de cada grupo; grupo vazio sai.
 */
export function withoutProcesses(report: MemoryReportDTO, pids: readonly number[]): MemoryReportDTO {
  const gone = new Set(pids);
  if (gone.size === 0) return report;

  let total = report.total;
  let count = report.count;
  let system = report.system;
  const groups: MemoryGroupDTO[] = [];
  for (const group of report.groups) {
    const kept = group.processes.filter((entry) => !gone.has(entry.pid));
    if (kept.length === group.processes.length) {
      groups.push(group);
      continue;
    }
    for (const entry of group.processes) {
      if (!gone.has(entry.pid)) continue;
      total -= entry.memory;
      count -= 1;
      if (counted(entry.blocked)) system -= entry.memory;
    }
    if (kept.length === 0) continue;

    // O `blocked` é refeito: só volta se nenhum dos que ficaram puder sair.
    const next: MemoryGroupDTO = {
      key: group.key,
      name: group.name,
      kind: kept.some((entry) => entry.main && !entry.blocked) ? 'app' : 'process',
      memory: kept.reduce((sum, entry) => sum + entry.memory, 0),
      cpu: Math.round(kept.reduce((sum, entry) => sum + entry.cpu, 0) * 10) / 10,
      processes: kept,
      endable: kept.filter((entry) => !entry.blocked).length,
    };
    const blocked = groupBlock(kept);
    if (blocked) next.blocked = blocked;
    groups.push(next);
  }
  return { ...report, groups, total: Math.max(0, total), count: Math.max(0, count), system: Math.max(0, system) };
}

/** O que o diálogo de encerrar mostra e pede. */
export interface EndTarget {
  key: string;
  /** O app, o processo sozinho ou o ajudante. */
  name: string;
  /** `app`: o app recebe o pedido para sair; `process`: sinal de término; `helper`: só um processo de um app. */
  kind: 'app' | 'process' | 'helper';
  /** No `helper`, o nome do app de que ele faz parte. */
  app?: string;
  pids: number[];
  /** Os principais entre os `pids`: os que recebem o pedido para sair. */
  mains: number[];
  memory: number;
  /** Quantos do grupo ficam de fora por não poderem ser encerrados. */
  kept: number;
  /** Só numa instância: o diálogo mostra o pid, que separa os vinte "Google Chrome Helper (Renderer)". */
  pid?: number;
}

/**
 * Sem `process`, o grupo inteiro. O botão do principal pede o mesmo quando ele é o único principal livre:
 * encerrar o principal fecha o app. Com dois principais (`open -n`, dois perfis), cada um é uma instância
 * e sai sozinho, levando os ajudantes dele. Com `process`, fora disso, só ele: ajudante de um app ou
 * processo solto.
 */
export function endTarget(group: MemoryGroupDTO, process?: MemoryProcessDTO): EndTarget {
  const freeMains = group.processes.filter((entry) => entry.main && !entry.blocked).length;
  if (!process || (process.main && freeMains <= 1)) {
    const free = group.processes.filter((entry) => !entry.blocked);
    const mains = free.filter((entry) => entry.main).map((entry) => entry.pid);
    return {
      key: group.key,
      name: group.name,
      // Com o principal bloqueado (em desenvolvimento, o terminal que abriu o app), só os ajudantes recebem o sinal.
      kind: mains.length > 0 ? 'app' : 'process',
      pids: free.map((entry) => entry.pid),
      mains,
      memory: free.reduce((sum, entry) => sum + entry.memory, 0),
      kept: group.processes.length - free.length,
    };
  }
  if (process.main) {
    const pids = process.blocked ? [] : [process.pid];
    return { key: group.key, name: group.name, kind: 'app', pids, mains: pids, memory: process.memory, kept: 0, pid: process.pid };
  }
  const helper = group.processes.some((entry) => entry.main);
  return {
    key: group.key,
    name: process.name,
    kind: helper ? 'helper' : 'process',
    ...(helper ? { app: group.name } : {}),
    pids: process.blocked ? [] : [process.pid],
    mains: [],
    memory: process.memory,
    kept: 0,
    pid: process.pid,
  };
}

/**
 * O aviso de quem fica de fora, ou nada. Só quando o app recebe o pedido para sair dá para dizer que alguns
 * fecham junto com ele; sem pedido (o principal bloqueado, um app fechado, um grupo de executável), ninguém
 * fecha por tabela, e no principal bloqueado quem fica de fora é o próprio app.
 */
export function keptText(target: EndTarget): StringKey | null {
  if (target.kept <= 0) return null;
  const one = target.kept === 1;
  if (target.kind === 'app') return one ? 'perf.mem.dialog.kept.one' : 'perf.mem.dialog.kept';
  return one ? 'perf.mem.dialog.kept.process.one' : 'perf.mem.dialog.kept.process';
}

export type EndView = 'done' | 'open' | 'unasked' | 'partial' | 'still' | 'stuck' | 'none';

/** Que tela de resultado mostrar, e se ela oferece o Forçar. */
export function endView(result: EndResultDTO, target: EndTarget, force: boolean): { view: EndView; canForce: boolean } {
  const running = new Set(result.running);
  const unasked = new Set(result.unasked);
  const ended = new Set(result.ended);
  const openMains = target.mains.filter((pid) => running.has(pid));
  let view: EndView;
  if (force && running.size > 0) view = 'stuck';
  else if (openMains.length > 0 && openMains.every((pid) => unasked.has(pid))) {
    // Com dois principais, um pode ter saído com o pedido e o outro nem recebido: aí algo fechou.
    // Um ajudante que saiu sozinho não conta: sem principal saindo, nada foi fechado.
    view = target.mains.some((pid) => ended.has(pid)) ? 'partial' : 'unasked';
  } else if (openMains.length > 0) view = 'open';
  else if (result.ended.length > 0 && running.size > 0) view = 'partial';
  else if (result.ended.length > 0) view = 'done';
  else if (running.size > 0) view = 'still';
  else view = 'none';
  return { view, canForce: view === 'unasked' || view === 'open' || view === 'partial' || view === 'still' };
}
