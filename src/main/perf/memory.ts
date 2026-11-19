import { execFile } from 'node:child_process';
import { totalmem } from 'node:os';
import type { EndResultDTO, MemoryReportDTO } from '../../shared/api';
import { parseVmStat } from './parse';
import {
  buildMemoryReport,
  isEndRequest,
  needsExecutable,
  normalizePath,
  parseIdentity,
  parseLsappinfo,
  parseLsofTxt,
  parseProcessList,
  parseTopMemory,
  parseUcomm,
  type Identity,
  type KnownProcess,
  type LsApp,
  type ProcRow,
} from './processes';

/**
 * A memória de cada app e o encerrar, no processo principal.
 *
 * Só se encerra o que a última leitura mostrou: pid, uid, hora de início e `ucomm` são
 * conferidos de novo logo antes de qualquer pedido. O app recebe o pedido para sair (o
 * mesmo do menu Encerrar, que pergunta se quer salvar); processo sem app recebe SIGTERM;
 * SIGKILL só para quem ficou aberto depois de um pedido normal. O app nunca escala sozinho.
 *
 * Este arquivo não importa o electron: o `self` chega pronto do `ipc.ts`, e os testes
 * rodam com dependências falsas, sem tocar em processo nenhum.
 */

export interface MemoryDeps {
  /** Comando por caminho absoluto, no ambiente de `commandEnv`; falha vira ''. */
  run(command: string, args: string[], timeout?: number): Promise<string>;
  uid: number;
  selfPid: number;
  /** process.pid e os pids que app.getAppMetrics() der agora. */
  self(): number[];
  /** Sinal num pid já conferido. Lança como process.kill (err.code ESRCH, EPERM). */
  kill(pid: number, signal: 'SIGTERM' | 'SIGKILL'): void;
  physical(): number;
  now(): number;
  sleep(ms: number): Promise<void>;
}

const COMMAND_TIMEOUT_MS = 8000;
const MAX_BUFFER = 16 * 1024 * 1024;
/** Pids por chamada do lsof. */
const LSOF_CHUNK = 512;

const POLL_MS = 400;
const WAIT_QUIT_MS = 10_000;
const WAIT_TERM_MS = 5_000;
const WAIT_KILL_MS = 2_000;

const MAX_PID = 99999;

const IDENTITY_FORMAT = 'pid=,uid=,stat=,lstart=,ucomm=';

/**
 * Pede a um app que saia, pelo pid, como o menu Encerrar: só o evento `quit`, e o app
 * pergunta se quer salvar. Antes confere que o pid é mesmo daquele app (executável ou
 * bundle); os valores chegam por `argv`, nunca colados no script.
 */
export const QUIT_SCRIPT = String.raw`ObjC.import('AppKit');
function run(argv) {
  // Links resolvidos; /private/var e /var são o mesmo lugar; o Safari mora num cryptex.
  const plain = (path) =>
    path
      ? $(path).stringByResolvingSymlinksInPath.js
          .replace(/^\/private(?=\/(?:var|tmp|etc)\/)/, '')
          .replace(/^\/System\/Volumes\/Preboot\/Cryptexes\/(?:App|OS)(?=\/)/, '')
          .replace(/^\/System\/Cryptexes\/(?:App|OS)(?=\/)/, '')
      : '';
  const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(argv[0]));
  if (!app || app.isNil()) return 'not-app';
  const exe = app.executableURL.isNil() ? '' : plain(app.executableURL.path.js);
  const bundle = app.bundleURL.isNil() ? '' : plain(app.bundleURL.path.js);
  // Lado vazio nunca confirma: dois vazios iguais não dizem que é o mesmo app.
  const sameExe = exe !== '' && exe === plain(argv[1]);
  const sameBundle = bundle !== '' && bundle === plain(argv[2]);
  if (!sameExe && !sameBundle) return 'mismatch';
  // Sem argumento, o método do ObjC é lido como propriedade no JXA.
  return app.terminate ? 'sent' : 'refused';
}`;

/** Recusa, antes de qualquer sinal, o que nunca pode receber um: 0 é o grupo do app, -1 são todos os processos da conta. */
export function assertSignalable(pid: number, selfPid: number): void {
  if (!Number.isInteger(pid) || pid <= 1 || pid === selfPid) throw new Error(`refusing to signal pid ${pid}`);
}

/**
 * O ambiente dos comandos: datas e números em C (o `lstart` e o `pcpu` são lidos assim), e o texto
 * em UTF-8. Com LC_ALL=C, o ps escreve um caminho com acento no formato vis (`M-CM-)`) e o lsof com
 * `\xc3\xa9`, e um app com acento ou cedilha no caminho se partiria em grupos de nome ilegível.
 * Nenhum LC_* herdado passa: o LC_ALL da pessoa venceria todos, e o LC_TIME mudaria o `lstart`.
 */
export function commandEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(base)) {
    if (!name.startsWith('LC_')) env[name] = value;
  }
  return { ...env, LANG: 'C', LC_CTYPE: 'en_US.UTF-8', LC_TIME: 'C', LC_NUMERIC: 'C' };
}

/** A única parte que toca o sistema. O `self` vem de fora para o arquivo não importar o electron. */
export function defaultMemoryDeps(self: () => number[]): MemoryDeps {
  return {
    run: (command, args, timeout) =>
      new Promise((resolve) => {
        execFile(
          command,
          args,
          { timeout: timeout ?? COMMAND_TIMEOUT_MS, maxBuffer: MAX_BUFFER, env: commandEnv() },
          (error, stdout) => {
            // Código de saída diferente de zero ainda vale o que saiu: o lsof sai com 1 quando um dos
            // pids fechou no meio, e lista os outros. Tempo esgotado, sinal ou falha ao abrir viram ''.
            const exited = error && typeof error.code === 'number' && !error.killed && !error.signal;
            resolve(error && !exited ? '' : String(stdout ?? ''));
          }
        );
      }),
    uid: process.getuid?.() ?? -1,
    selfPid: process.pid,
    self,
    kill: (pid, signal) => {
      assertSignalable(pid, process.pid);
      process.kill(pid, signal);
    },
    physical: () => totalmem(),
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

const emptyResult = (): EndResultDTO => ({ ended: [], freed: 0, running: [], unasked: [], skipped: 0, failed: 0 });

const errorCode = (error: unknown): unknown => (error as { code?: unknown } | null)?.code;

export class MemoryWatch {
  /** Os processos da última leitura: só eles podem ser encerrados. */
  private known = new Map<number, KnownProcess>();
  /** Por grupo, os pids que o último `end` deixou abertos: só eles podem ser forçados. */
  private readonly forcible = new Map<string, Set<number>>();
  /** O executável que o lsof achou, por `pid:lstart`; nulo quando ele respondeu sem entrada. */
  private readonly lsofCache = new Map<string, string | null>();
  private pending: Promise<MemoryReportDTO> | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: MemoryDeps) {}

  /** Duas telas pedindo ao mesmo tempo recebem a mesma leitura. */
  read(): Promise<MemoryReportDTO> {
    this.pending ??= this.load().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  /** Um pedido de cada vez; um pedido que falha não trava os seguintes. */
  end(request: unknown): Promise<EndResultDTO> {
    const job = this.queue.then(() => this.run(request));
    this.queue = job.catch(() => undefined);
    return job;
  }

  private selfNow(): number[] {
    try {
      return this.deps.self();
    } catch {
      return [this.deps.selfPid];
    }
  }

  private async load(): Promise<MemoryReportDTO> {
    const { run } = this.deps;
    const [top, ps, ucommText, lsappinfo, vmStat] = await Promise.all([
      run('/usr/bin/top', ['-l', '1', '-stats', 'pid,mem']),
      run('/bin/ps', ['-Aww', '-o', 'pid=,ppid=,uid=,pcpu=,rss=,lstart=,comm=']),
      run('/bin/ps', ['-A', '-o', 'pid=,ucomm=']),
      run('/usr/bin/lsappinfo', ['list']),
      run('/usr/bin/vm_stat', []),
    ]);

    // Sem o ps não há o que mostrar nem o que conferir depois: a tela fica com a leitura anterior.
    const rows = parseProcessList(ps);
    const ucomm = parseUcomm(ucommText);
    if (rows.length === 0 || ucomm.size === 0) throw new Error('ps');

    const apps = parseLsappinfo(lsappinfo);
    const resolved = await this.resolve(rows, ucomm, apps);

    const { report, known } = buildMemoryReport({
      top: parseTopMemory(top),
      rows,
      ucomm,
      resolved,
      apps,
      uid: this.deps.uid,
      self: new Set(this.selfNow()),
      selfPid: this.deps.selfPid,
      used: parseVmStat(vmStat).used,
      physical: this.deps.physical(),
      at: this.deps.now(),
    });
    this.known = known;
    return report;
  }

  /** O executável real, pelo lsof, dos processos da conta cujo `comm` não serve; só os que o cache não tem. */
  private async resolve(
    rows: ProcRow[],
    ucomm: Map<number, string>,
    apps: LsApp[]
  ): Promise<Map<number, string | null>> {
    const starts = new Map(rows.map((row) => [row.pid, row.start]));
    const keyOf = (pid: number) => `${pid}:${starts.get(pid)}`;
    const need = needsExecutable(rows, ucomm, this.deps.uid, apps);

    // Só os desta leitura ficam: o pid de um processo que fechou pode voltar com outro programa.
    const current = new Set(need.map(keyOf));
    for (const key of this.lsofCache.keys()) {
      if (!current.has(key)) this.lsofCache.delete(key);
    }

    const missing = need.filter((pid) => !this.lsofCache.has(keyOf(pid)));
    for (let index = 0; index < missing.length; index += LSOF_CHUNK) {
      const chunk = missing.slice(index, index + LSOF_CHUNK);
      const output = await this.deps.run('/usr/sbin/lsof', ['-a', '-d', 'txt', '-Fpn', '-p', chunk.join(',')]);
      // O lsof inteiro falhou: nada entra, e a próxima leitura tenta de novo.
      if (!output) continue;
      const paths = parseLsofTxt(output);
      for (const pid of chunk) {
        const path = paths.get(pid);
        this.lsofCache.set(keyOf(pid), path ? normalizePath(path) : null);
      }
    }

    const resolved = new Map<number, string | null>();
    for (const pid of need) {
      const key = keyOf(pid);
      if (this.lsofCache.has(key)) resolved.set(pid, this.lsofCache.get(key) ?? null);
    }
    return resolved;
  }

  /** Quem é cada pid agora. O próprio app vai junto como sentinela: sem ele, a leitura falhou (nulo). */
  private async identify(pids: number[]): Promise<Map<number, Identity> | null> {
    const output = await this.deps.run('/bin/ps', ['-ww', '-o', IDENTITY_FORMAT, '-p', [this.deps.selfPid, ...pids].join(',')]);
    const identities = parseIdentity(output);
    return identities.has(this.deps.selfPid) ? identities : null;
  }

  private async run(request: unknown): Promise<EndResultDTO> {
    const result = emptyResult();
    if (!isEndRequest(request)) return result;
    const { key, force } = request;

    const ended = new Map<number, KnownProcess>();
    const running = new Set<number>();
    const unasked = new Set<number>();
    const finish = (): EndResultDTO => {
      result.ended = [...ended.keys()];
      result.freed = [...ended.values()].reduce((sum, proc) => sum + proc.memory, 0);
      result.running = [...running];
      result.unasked = [...unasked];
      for (const pid of ended.keys()) this.known.delete(pid);
      this.forcible.set(key, new Set(result.running));
      return result;
    };

    // Só o que a última leitura mostrou, deste grupo, que pode sair; forçar, só quem ficou aberto.
    const selfNow = new Set(this.selfNow());
    const forcible = this.forcible.get(key);
    const candidates: KnownProcess[] = [];
    for (const pid of new Set(request.pids)) {
      const known = this.known.get(pid);
      const allowed =
        Number.isInteger(pid) &&
        pid >= 2 &&
        pid <= MAX_PID &&
        known !== undefined &&
        known.key === key &&
        !known.blocked &&
        this.deps.uid !== -1 &&
        known.uid === this.deps.uid &&
        !selfNow.has(pid) &&
        pid !== this.deps.selfPid &&
        (!force || forcible?.has(pid) === true);
      if (allowed) candidates.push(known);
      else result.skipped++;
    }
    if (candidates.length === 0) return finish();

    // Conferência logo antes do pedido: pid reaproveitado ou processo trocado não recebe nada.
    const identities = await this.identify(candidates.map((proc) => proc.pid));
    if (!identities) {
      result.failed += candidates.length;
      return finish();
    }
    const targets: KnownProcess[] = [];
    for (const proc of candidates) {
      const now = identities.get(proc.pid);
      if (!now || now.stat.startsWith('Z')) ended.set(proc.pid, proc);
      else if (now.uid !== proc.uid || now.start !== proc.start || now.ucomm !== proc.ucomm) result.skipped++;
      else targets.push(proc);
    }

    const watched = new Map<number, KnownProcess>();
    const signal = (proc: KnownProcess, name: 'SIGTERM' | 'SIGKILL') => {
      try {
        this.deps.kill(proc.pid, name);
        watched.set(proc.pid, proc);
      } catch (error) {
        if (errorCode(error) === 'ESRCH') ended.set(proc.pid, proc);
        else result.failed++;
      }
    };

    let wait = 0;
    const mains = targets.filter((proc) => proc.main);
    if (force) {
      for (const proc of targets) signal(proc, 'SIGKILL');
      wait = WAIT_KILL_MS;
    } else if (mains.length === 0) {
      for (const proc of targets) signal(proc, 'SIGTERM');
      wait = WAIT_TERM_MS;
    } else {
      // Os principais recebem o pedido para sair; os ajudantes nada: saem com o app.
      const sent: KnownProcess[] = [];
      const notApp: KnownProcess[] = [];
      for (const proc of mains) {
        const answer = (await this.ask(proc)).trim();
        if (answer === 'sent') sent.push(proc);
        else if (answer === 'not-app') notApp.push(proc);
        else if (answer === 'mismatch') result.skipped++;
        else {
          // 'refused' é o macOS recusando; '' (sem resposta) não se sabe de quem foi.
          running.add(proc.pid);
          unasked.add(proc.pid);
          if (answer === 'refused') result.failed++;
        }
      }
      const helpers = targets.filter((proc) => !proc.main);
      if (sent.length > 0) {
        // Um principal que o macOS não conhece como app não leva sinal: é vigiado como um ajudante.
        for (const proc of [...sent, ...notApp, ...helpers]) watched.set(proc.pid, proc);
        wait = WAIT_QUIT_MS;
      } else {
        for (const proc of notApp) {
          running.add(proc.pid);
          unasked.add(proc.pid);
        }
        // Ninguém pediu nada aos ajudantes.
        result.skipped += helpers.length;
      }
    }

    // A espera mora aqui: a interface recebe o resultado uma vez, já pronto.
    const deadline = this.deps.now() + wait;
    while (watched.size > 0 && this.deps.now() < deadline) {
      // A última pausa acaba no prazo, sem passar dele.
      await this.deps.sleep(Math.min(POLL_MS, deadline - this.deps.now()));
      const now = await this.identify([...watched.keys()]);
      if (!now) continue;
      for (const [pid, proc] of watched) {
        const identity = now.get(pid);
        // Ausente, zumbi esperando o pai, ou outro processo no mesmo pid: saiu.
        if (!identity || identity.stat.startsWith('Z') || identity.start !== proc.start) {
          ended.set(pid, proc);
          watched.delete(pid);
        }
      }
    }
    for (const pid of watched.keys()) running.add(pid);
    return finish();
  }

  /** O pedido para sair, pelo NSRunningApplication. Responde 'sent', 'not-app', 'mismatch', 'refused' ou ''. */
  private ask(proc: KnownProcess): Promise<string> {
    return this.deps.run(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', QUIT_SCRIPT, String(proc.pid), proc.exe ?? '', proc.bundle ?? ''],
      COMMAND_TIMEOUT_MS
    );
  }
}
