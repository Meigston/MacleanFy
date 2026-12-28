import { CATEGORIES, type CategoryId, type Unmeasured } from '../../core/types';
import type {
  AiItemDTO,
  AiRemoveResultDTO,
  AiScanDTO,
  CleanOptions,
  CleanSelection,
  CleanSummaryDTO,
  DiskFolderDTO,
  History,
  HistoryEntry,
  ItemDTO,
  ScanResultDTO,
  SystemInfo,
  WholeDiskDTO,
} from '../../shared/api';
import { AI_TOOLS } from '../../shared/api';
import {
  AGENT_PROTOCOL,
  AGENT_WAIT_MAX_MS,
  AGENT_WAIT_MS,
  clientLabel,
  type AgentErrorCode,
  type AgentMethod,
  type AgentPending,
  type AgentRequest,
} from '../../shared/agents';

/**
 * O que os agentes de IA podem pedir ao MacleanFy, sobre as mesmas peças da interface: o motor
 * de análise e limpeza, a tela de IA, o mapa do disco e o histórico.
 *
 * Valem as regras da interface. Só sai o que a última análise do agente listou, item marcado como
 * aberto agora nunca entra, e nada é apagado sem a pessoa aprovar na janela do app. Não depende do
 * Electron: tudo chega por `AgentDeps`, para os testes trocarem por peças de mentira.
 */

/** O que a janela de aprovação mostra. */
export interface Approval {
  /** Quem pede ("Claude Code"); nulo quando o cliente não se apresentou. */
  client: string | null;
  /** `delete` apaga de vez; `trash` manda para a Lixeira. */
  action: 'delete' | 'trash';
  count: number;
  bytes: number;
  /** Uma linha por grupo ou item, do maior para o menor. */
  lines: Array<{ label: string; bytes: number; count?: number }>;
}

export interface AgentDeps {
  engine: {
    scan(ids: CategoryId[] | undefined): Promise<ScanResultDTO[]>;
    clean(selection: CleanSelection[], options: CleanOptions): Promise<CleanSummaryDTO>;
  };
  ai: {
    scan(): Promise<AiScanDTO>;
    remove(ids: readonly string[]): Promise<AiRemoveResultDTO>;
  };
  disk: { list(path: string | undefined): Promise<DiskFolderDTO | null> };
  whole: {
    read(options: { measure: boolean; refresh: boolean }): Promise<WholeDiskDTO>;
    markChanged(): void;
  };
  history: { read(): Promise<History>; add(entry: Omit<HistoryEntry, 'at'>): Promise<History> };
  systemInfo(): Promise<SystemInfo>;
  /** Mostra o pedido na janela do app; resolve verdadeiro só com o clique em apagar. */
  approve(request: Approval): Promise<boolean>;
  version: string;
  dev: boolean;
  now?: () => number;
}

export class AgentFailure extends Error {
  constructor(
    readonly code: AgentErrorCode,
    message: string
  ) {
    super(message);
  }
}

interface Job {
  id: string;
  method: AgentMethod;
  startedAt: number;
  stage: string;
  promise: Promise<unknown>;
  settled: boolean;
  result?: unknown;
  error?: unknown;
  /** Quando a tarefa terminou; a resposta fica guardada um tempo para o agente buscar. */
  settledAt?: number;
}

/** Resultado de tarefa terminada que ninguém buscou é esquecido depois disto. */
const JOB_KEEP_MS = 15 * 60 * 1000;
/** Itens por categoria na resposta da análise; o resto sai pelo `items`. */
const SCAN_TOP = 8;
const PAGE_DEFAULT = 50;
const PAGE_MAX = 200;
const AI_TOP = 40;
const DISK_TOP = 25;
const APPROVAL_LINES = 12;

const isCategoryId = (value: unknown): value is CategoryId => typeof value === 'string' && value in CATEGORIES;
const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === 'string');

function int(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : fallback;
  return Math.min(max, Math.max(min, n));
}

function categoryInfo(id: CategoryId) {
  const c = CATEGORIES[id];
  return {
    id,
    name: c.name,
    group: c.group,
    safety: c.safetyLevel,
    description: c.description,
    ...(c.safetyNote ? { note: c.safetyNote } : {}),
  };
}

const UNMEASURED_MESSAGE: Record<Unmeasured['reason'], string> = {
  'docker-off': 'O Docker está desligado ou não respondeu. Com ele aberto, chame scan de novo para saber o que dá para limpar.',
};

/** Só se diz quanto ocupa, nunca quanto sairia: isso só o próprio Docker sabe. */
const unmeasuredOut = (unmeasured: Unmeasured) => ({ ...unmeasured, message: UNMEASURED_MESSAGE[unmeasured.reason] });

const isRunning = (item: ItemDTO) => !!item.flags?.includes('running');

function itemOut(item: ItemDTO) {
  return {
    path: item.path,
    name: item.name,
    size: item.size,
    ...(item.detail ? { detail: item.detail } : {}),
    ...(item.modifiedAt ? { modifiedAt: item.modifiedAt } : {}),
    ...(item.usedAt ? { usedAt: item.usedAt } : {}),
    ...(item.flags?.length ? { flags: item.flags } : {}),
  };
}

function aiOut(item: AiItemDTO) {
  return {
    id: item.id,
    tool: AI_TOOLS[item.tool]?.name ?? item.tool,
    kind: item.kind,
    label: item.label,
    ...(item.project ? { project: item.project } : {}),
    path: item.path,
    size: item.size,
    count: item.count,
    lastUsed: item.lastUsed,
    heat: item.heat,
    safety: item.safety,
    removal: item.removal,
    removable: item.removal !== 'none' && !item.blocked,
    ...(item.junk ? { junk: item.junk } : {}),
    ...(item.blocked ? { blocked: item.blocked } : {}),
    ...(item.hint ? { hint: item.hint } : {}),
  };
}

export class AgentService {
  private readonly jobs = new Map<string, Job>();
  private nextJob = 1;
  private lastScan = new Map<CategoryId, ScanResultDTO>();
  private lastAi: AiScanDTO | null = null;
  /** Uma remoção por vez: duas janelas de aprovação seguidas confundem mais do que ajudam. */
  private destructive: Promise<unknown> = Promise.resolve();
  private readonly now: () => number;

  constructor(private readonly deps: AgentDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** Atende um pedido do socket. Rejeita com AgentFailure quando o pedido não vale. */
  async handle(request: AgentRequest): Promise<unknown> {
    const params = request.params ?? {};
    this.forgetOld();
    if (request.method === 'job') return this.waitJob(params);

    const wait = int(params.waitMs, AGENT_WAIT_MS, 0, AGENT_WAIT_MAX_MS);
    const job: Job = {
      id: `job-${this.nextJob++}`,
      method: request.method,
      startedAt: this.now(),
      stage: 'running',
      promise: Promise.resolve(),
      settled: false,
    };
    job.promise = this.run(request.method, params, clientLabel(request.client), job).then(
      (result) => {
        job.settled = true;
        job.settledAt = this.now();
        job.result = result;
      },
      (error: unknown) => {
        job.settled = true;
        job.settledAt = this.now();
        job.error = error;
      }
    );
    this.jobs.set(job.id, job);
    return this.settleOrPend(job, wait);
  }

  private async settleOrPend(job: Job, wait: number): Promise<unknown> {
    if (!job.settled) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([job.promise, new Promise((resolve) => (timer = setTimeout(resolve, wait)))]);
      clearTimeout(timer);
    }
    if (!job.settled) {
      const pending: AgentPending = { pending: true, job: job.id, method: job.method, startedAt: job.startedAt, stage: job.stage };
      return pending;
    }
    this.jobs.delete(job.id);
    if (job.error !== undefined) throw job.error;
    return job.result;
  }

  private waitJob(params: Record<string, unknown>): Promise<unknown> {
    const job = typeof params.job === 'string' ? this.jobs.get(params.job) : undefined;
    if (!job) throw new AgentFailure('unknown-job', 'Tarefa desconhecida, ou o resultado já foi entregue.');
    return this.settleOrPend(job, int(params.waitMs, AGENT_WAIT_MS, 0, AGENT_WAIT_MAX_MS));
  }

  private forgetOld(): void {
    const now = this.now();
    for (const [id, job] of this.jobs) {
      if (job.settled && job.settledAt !== undefined && now - job.settledAt > JOB_KEEP_MS) this.jobs.delete(id);
    }
  }

  private run(method: AgentMethod, params: Record<string, unknown>, client: string | null, job: Job): Promise<unknown> {
    switch (method) {
      case 'status':
        return this.status();
      case 'scan':
        return this.scan(params, job);
      case 'items':
        return Promise.resolve(this.items(params));
      case 'clean':
        return this.exclusive(() => this.clean(params, client, job));
      case 'ai.scan':
        return this.aiScan(params, job);
      case 'ai.items':
        return Promise.resolve(this.aiItems(params));
      case 'ai.remove':
        return this.exclusive(() => this.aiRemove(params, client, job));
      case 'disk.list':
        return this.diskList(params, job);
      case 'disk.whole':
        return this.diskWhole(params, job);
      case 'history':
        return this.historyRead();
      default:
        return Promise.reject(new AgentFailure('unknown-method', `Método desconhecido: ${method}`));
    }
  }

  private exclusive<T>(task: () => Promise<T>): Promise<T> {
    const next = this.destructive.then(task, task);
    this.destructive = next.catch(() => undefined);
    return next;
  }

  // -------------------------------------------------------------------------

  private async status() {
    const info = await this.deps.systemInfo();
    return {
      app: 'MacleanFy',
      version: this.deps.version,
      protocol: AGENT_PROTOCOL,
      dev: this.deps.dev,
      macOS: info.osVersion,
      model: info.modelName,
      chip: info.chip,
      disk: info.disk,
      fullDiskAccess: info.fullDiskAccess,
      categories: (Object.keys(CATEGORIES) as CategoryId[]).map(categoryInfo),
      scanned: [...this.lastScan.keys()],
      jobs: [...this.jobs.values()].filter((job) => !job.settled).map((job) => ({ job: job.id, method: job.method, stage: job.stage })),
    };
  }

  private async scan(params: Record<string, unknown>, job: Job) {
    let ids: CategoryId[] | undefined;
    if (params.categories !== undefined) {
      if (!isStringArray(params.categories)) throw new AgentFailure('bad-request', 'categories precisa ser uma lista de ids.');
      const unknown = params.categories.filter((id) => !isCategoryId(id));
      if (unknown.length > 0) {
        throw new AgentFailure('bad-request', `Categorias desconhecidas: ${unknown.join(', ')}. Válidas: ${Object.keys(CATEGORIES).join(', ')}.`);
      }
      ids = params.categories as CategoryId[];
    }
    job.stage = 'analisando';
    const results = await this.deps.engine.scan(ids);
    for (const result of results) this.lastScan.set(result.categoryId, result);
    const top = int(params.top, SCAN_TOP, 0, 50);

    const categories = results
      .map((result) => ({
        ...categoryInfo(result.categoryId),
        total: result.totalSize,
        count: result.items.length,
        running: result.items.filter(isRunning).length,
        ...(result.error ? { error: result.error } : {}),
        ...(result.unmeasured ? { unmeasured: unmeasuredOut(result.unmeasured) } : {}),
        top: [...result.items].sort((a, b) => b.size - a.size).slice(0, top).map(itemOut),
      }))
      .sort((a, b) => b.total - a.total);
    return { scannedAt: this.now(), total: categories.reduce((sum, c) => sum + c.total, 0), categories };
  }

  private items(params: Record<string, unknown>) {
    if (!isCategoryId(params.category)) throw new AgentFailure('bad-request', 'category precisa ser o id de uma categoria.');
    const result = this.lastScan.get(params.category);
    if (!result) throw new AgentFailure('bad-request', `A categoria ${params.category} ainda não foi analisada: chame scan antes.`);
    const offset = int(params.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const limit = int(params.limit, PAGE_DEFAULT, 1, PAGE_MAX);
    const sorted = [...result.items].sort((a, b) => b.size - a.size);
    return {
      category: categoryInfo(params.category),
      total: result.totalSize,
      ...(result.unmeasured ? { unmeasured: unmeasuredOut(result.unmeasured) } : {}),
      count: sorted.length,
      offset,
      items: sorted.slice(offset, offset + limit).map(itemOut),
    };
  }

  private async clean(params: Record<string, unknown>, client: string | null, job: Job) {
    if (!Array.isArray(params.items) || params.items.length === 0) {
      throw new AgentFailure('bad-request', 'items precisa ser uma lista de { category, paths? }.');
    }
    const dryRun = params.dryRun === true;
    const selection: CleanSelection[] = [];
    const ignored: Array<{ category: string; path?: string; reason: string }> = [];
    let count = 0;
    let bytes = 0;
    const lines: Approval['lines'] = [];

    for (const raw of params.items as unknown[]) {
      const entry = (raw ?? {}) as { category?: unknown; paths?: unknown };
      if (!isCategoryId(entry.category)) {
        ignored.push({ category: String(entry.category), reason: 'categoria desconhecida' });
        continue;
      }
      const scanned = this.lastScan.get(entry.category);
      if (!scanned) {
        ignored.push({ category: entry.category, reason: 'não analisada: chame scan antes' });
        continue;
      }
      const byPath = new Map(scanned.items.map((item) => [item.path, item]));
      const wanted = entry.paths === undefined ? scanned.items.map((item) => item.path) : isStringArray(entry.paths) ? entry.paths : [];
      const chosen: ItemDTO[] = [];
      for (const path of wanted) {
        const item = byPath.get(path);
        if (!item) ignored.push({ category: entry.category, path, reason: 'não está na última análise' });
        else if (isRunning(item)) ignored.push({ category: entry.category, path, reason: 'aberto agora' });
        else if (!chosen.includes(item)) chosen.push(item);
      }
      if (chosen.length === 0) continue;
      const size = chosen.reduce((sum, item) => sum + item.size, 0);
      selection.push({ categoryId: entry.category, paths: chosen.map((item) => item.path) });
      count += chosen.length;
      bytes += size;
      if (chosen.length === 1) lines.push({ label: `${CATEGORIES[entry.category].name}: ${chosen[0].detail ?? chosen[0].path}`, bytes: size });
      else lines.push({ label: CATEGORIES[entry.category].name, bytes: size, count: chosen.length });
    }

    if (selection.length === 0) return { approved: false, dryRun, cleaned: 0, freed: 0, ignored, message: 'Nada a limpar.' };
    if (dryRun) {
      const summary = await this.deps.engine.clean(selection, { dryRun: true });
      return { approved: false, dryRun: true, wouldClean: summary.totalCleanedItems, wouldFree: summary.totalFreedSpace, ignored };
    }

    job.stage = 'aguardando aprovação na janela do MacleanFy';
    lines.sort((a, b) => b.bytes - a.bytes);
    const approved = await this.deps.approve({ client, action: 'delete', count, bytes, lines: lines.slice(0, APPROVAL_LINES) });
    if (!approved) return { approved: false, dryRun: false, cleaned: 0, freed: 0, ignored, message: 'A pessoa recusou na janela do MacleanFy.' };

    job.stage = 'apagando';
    const summary = await this.deps.engine.clean(selection, { dryRun: false });
    // O que foi apagado não vale mais: a categoria precisa de nova análise.
    for (const step of selection) this.lastScan.delete(step.categoryId);
    if (summary.totalCleanedItems > 0) {
      this.deps.whole.markChanged();
      await this.deps.history.add({
        kind: 'clean',
        freedSpace: summary.totalFreedSpace,
        items: summary.totalCleanedItems,
        labels: summary.results.filter((r) => r.cleanedItems > 0).map((r) => r.categoryId),
      });
    }
    return {
      approved: true,
      dryRun: false,
      cleaned: summary.totalCleanedItems,
      freed: summary.totalFreedSpace,
      errors: summary.results.flatMap((r) => r.errors.map((error) => `${r.categoryId}: ${error}`)),
      results: summary.results.map((r) => ({ category: r.categoryId, cleaned: r.cleanedItems, freed: r.freedSpace })),
      ignored,
    };
  }

  private async aiScan(params: Record<string, unknown>, job: Job) {
    job.stage = 'lendo o que as ferramentas de IA deixaram';
    this.lastAi = await this.deps.ai.scan();
    return this.aiItems({ ...params, offset: 0, limit: params.limit ?? AI_TOP });
  }

  private aiItems(params: Record<string, unknown>) {
    if (!this.lastAi) throw new AgentFailure('bad-request', 'Chame ai.scan antes.');
    const offset = int(params.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const limit = int(params.limit, PAGE_DEFAULT, 1, PAGE_MAX);
    const items = this.lastAi.items;
    return {
      scannedAt: this.lastAi.scannedAt,
      total: items.reduce((sum, item) => sum + item.size, 0),
      removableTotal: items.filter((item) => item.removal !== 'none' && !item.blocked).reduce((sum, item) => sum + item.size, 0),
      count: items.length,
      offset,
      failed: this.lastAi.failed,
      items: items.slice(offset, offset + limit).map(aiOut),
    };
  }

  private async aiRemove(params: Record<string, unknown>, client: string | null, job: Job) {
    if (!this.lastAi) throw new AgentFailure('bad-request', 'Chame ai.scan antes.');
    if (!isStringArray(params.ids) || params.ids.length === 0) throw new AgentFailure('bad-request', 'ids precisa ser uma lista de ids do ai.scan.');
    const byId = new Map(this.lastAi.items.map((item) => [item.id, item]));
    const chosen: AiItemDTO[] = [];
    const ignored: Array<{ id: string; reason: string }> = [];
    for (const id of new Set(params.ids)) {
      const item = byId.get(id);
      if (!item) ignored.push({ id, reason: 'não está na última análise' });
      else if (item.removal === 'none') ignored.push({ id, reason: item.hint ? `não sai por aqui (${item.hint})` : 'não sai por aqui' });
      else if (item.blocked) ignored.push({ id, reason: item.blocked });
      else chosen.push(item);
    }
    if (chosen.length === 0) return { approved: false, removed: 0, freed: 0, ignored, message: 'Nada a remover.' };

    job.stage = 'aguardando aprovação na janela do MacleanFy';
    const bytes = chosen.reduce((sum, item) => sum + item.size, 0);
    const lines = [...chosen]
      .sort((a, b) => b.size - a.size)
      .slice(0, APPROVAL_LINES)
      .map((item) => ({ label: `${AI_TOOLS[item.tool]?.name ?? item.tool}: ${item.label}`, bytes: item.size }));
    const approved = await this.deps.approve({ client, action: 'trash', count: chosen.length, bytes, lines });
    if (!approved) return { approved: false, removed: 0, freed: 0, ignored, message: 'A pessoa recusou na janela do MacleanFy.' };

    job.stage = 'removendo';
    const result = await this.deps.ai.remove(chosen.map((item) => item.id));
    if (result.removed > 0) this.deps.whole.markChanged();
    const gone = new Set(chosen.map((item) => item.id).filter((id) => !result.failed.some((f) => f.id === id)));
    this.lastAi = { ...this.lastAi, items: this.lastAi.items.filter((item) => !gone.has(item.id)) };
    return { approved: true, removed: result.removed, freed: result.freedSpace, failed: result.failed, ignored, note: 'Foi para a Lixeira: o espaço só volta ao esvaziá-la.' };
  }

  private async diskList(params: Record<string, unknown>, job: Job) {
    if (params.path !== undefined && typeof params.path !== 'string') throw new AgentFailure('bad-request', 'path precisa ser texto.');
    job.stage = 'medindo a pasta pessoal';
    let folder: DiskFolderDTO | null;
    try {
      folder = await this.deps.disk.list(params.path as string | undefined);
    } catch (error) {
      throw new AgentFailure('bad-request', error instanceof Error ? error.message : String(error));
    }
    if (!folder) throw new AgentFailure('failed', 'Não deu para medir a pasta.');
    const top = int(params.top, DISK_TOP, 1, 200);
    return {
      path: folder.path,
      size: folder.size,
      home: folder.home,
      disk: folder.disk,
      scannedAt: folder.scannedAt,
      count: folder.entries.length,
      entries: folder.entries.slice(0, top).map((entry) => ({ name: entry.name, path: entry.path, size: entry.size, directory: entry.directory })),
    };
  }

  private async diskWhole(params: Record<string, unknown>, job: Job) {
    job.stage = 'medindo o disco inteiro';
    const whole = await this.deps.whole.read({ measure: params.measure !== false, refresh: params.refresh === true });
    return {
      volumeName: whole.volumeName,
      total: whole.total,
      free: whole.free,
      purgeable: whole.purgeable,
      data: whole.data,
      systemVolumes: whole.systemVolumes,
      ...(whole.overcount > 0 ? { overcount: whole.overcount } : {}),
      snapshots: whole.snapshots,
      measuredAt: whole.measuredAt,
      stale: whole.stale,
      fullDiskAccess: whole.fullDiskAccess,
      segments: whole.segments.map((segment) => ({
        id: segment.id,
        group: segment.group,
        bytes: segment.bytes,
        partial: segment.partial,
        top: segment.top.slice(0, 6),
      })),
      home: whole.home?.map((share) => ({ id: share.id, bytes: share.bytes, partial: share.partial, paths: share.paths.slice(0, 6) })) ?? null,
    };
  }

  private async historyRead() {
    const history = await this.deps.history.read();
    return { ...history, entries: history.entries.slice(0, 20) };
  }
}
