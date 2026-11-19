import { basename } from 'node:path';
import type { EndRequestDTO, MemoryBlock, MemoryGroupDTO, MemoryProcessDTO, MemoryReportDTO } from '../../shared/api';

/**
 * A memória de cada processo, agrupada por app, como o Monitor de Atividade mostra.
 *
 * Tudo aqui é puro: recebe o texto dos comandos do macOS (top, ps, lsappinfo,
 * lsof) e devolve dados. Nada importa o electron nem roda comando; quem roda é o
 * `memory.ts`, e o modo de demonstração também importa daqui.
 *
 * Uma regra atravessa o arquivo: o `comm` do ps é o argv[0], que o processo pode
 * reescrever (o postgres põe ali o banco e o usuário). Ele só serve para ser
 * comparado com o `ucomm`, o nome que o kernel guarda; nunca vira nome na tela,
 * nunca entra no `known` e nunca decide sozinho o caminho do executável.
 */

/** Uma linha do ps da leitura de memória. */
export interface ProcRow {
  pid: number;
  ppid: number;
  uid: number;
  /** % de um núcleo, média que o próprio ps mantém. */
  cpu: number;
  /** Memória residente, em bytes: só serve quando o top falha. */
  rss: number;
  /** `lstart` com os espaços normalizados ("Thu Nov 5 08:00:00 2026"): identifica o processo junto com o pid. */
  start: string;
  /** argv[0], que o processo pode reescrever. Só para comparar com o `ucomm`: nunca vai para a tela nem para o `known`. */
  comm: string;
}

/** Um app que o LaunchServices conhece. */
export interface LsApp {
  name: string;
  pid: number;
  bundlePath: string;
  executablePath: string;
  type: 'Foreground' | 'UIElement' | 'BackgroundOnly' | 'other';
  /** Pids da coalizão do app; só o próprio quando o lsappinfo não lista outros. */
  coalition: number[];
}

/** O que o processo principal guarda de cada processo mostrado, para conferir antes de encerrar. */
export interface KnownProcess {
  pid: number;
  key: string;
  uid: number;
  start: string;
  /** Só muda num exec: é ele, e não o `comm`, que a conferência compara. */
  ucomm: string;
  /** Caminho do executável (o do `lsappinfo` no principal), para o JXA conferir; nulo quando não se sabe. */
  exe: string | null;
  /** O bundle do grupo, para o JXA conferir o app; nulo fora de app. */
  bundle: string | null;
  memory: number;
  main: boolean;
  blocked?: MemoryBlock;
}

/** Uma linha do `ps -o pid=,uid=,stat=,lstart=,ucomm= -p …`. */
export interface Identity {
  uid: number;
  /** Começa com `Z` no zumbi: conta como saído. */
  stat: string;
  start: string;
  ucomm: string;
}

export interface ReportInput {
  /** pid → footprint, do top. Vazio quando o top falhou. */
  top: Map<number, number>;
  rows: ProcRow[];
  /** pid → ucomm (parseUcomm). */
  ucomm: Map<number, string>;
  /** Caminho resolvido pelo `lsof` (com o cache), já normalizado; `null` quando o `lsof` não achou. */
  resolved: Map<number, string | null>;
  apps: LsApp[];
  /** process.getuid(); -1 se não houver. */
  uid: number;
  /** process.pid e os pids que app.getAppMetrics() der. */
  self: Set<number>;
  /** process.pid */
  selfPid: number;
  /** "Memória em uso" do vm_stat, como o cartão Memória conta. */
  used: number;
  /** os.totalmem() */
  physical: number;
  at: number;
}

/** Shells: fecha-se a aba ou a janela, nunca pelo MacleanFy. */
export const SHELLS: ReadonlySet<string> = new Set(['zsh', 'bash', 'sh', 'fish', 'dash', 'tcsh', 'csh', 'ksh', 'nu', 'login']);

/** Processos do macOS que às vezes vêm sem caminho; encerrar alguns derruba a sessão. */
export const SYSTEM_NAMES: ReadonlySet<string> = new Set([
  'loginwindow',
  'WindowServer',
  'Dock',
  'Finder',
  'SystemUIServer',
  'ControlCenter',
  'NotificationCenter',
  'WindowManager',
  'Spotlight',
  'cfprefsd',
  'pboard',
  'tccd',
  'lsd',
  'trustd',
  'distnoted',
  'sharingd',
  'coreaudiod',
  'mds',
  'mds_stores',
  'mdworker',
  'mdworker_shared',
  'securityd',
  'opendirectoryd',
  'UserEventAgent',
  'secd',
  'usernoted',
  'nsurlsessiond',
  'backupd',
]);

/** Quando nenhum processo do grupo pode sair, o motivo que o grupo mostra. */
const GROUP_BLOCK_ORDER: readonly MemoryBlock[] = ['self', 'system', 'service', 'other-user', 'shell'];

/** Limites da cadeia de pais: o launchd está a poucos passos de qualquer processo. */
const MAX_DEPTH = 64;

const number = (text: string): number => Number(text.replace(',', '.'));
const normalizeSpaces = (text: string): string => text.replace(/\s+/g, ' ').trim();
const withoutDash = (name: string): string => name.replace(/^-/, '');
const lastSegment = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

const LSTART = String.raw`\w{3}\s+\w{3}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4}`;
const PROCESS_LINE = new RegExp(String.raw`^\s*(\d+)\s+(\d+)\s+(-?\d+)\s+([\d.,]+)\s+(\d+)\s+(${LSTART})\s+(.+?)\s*$`);
const IDENTITY_LINE = new RegExp(String.raw`^\s*(\d+)\s+(-?\d+)\s+(\S+)\s+(${LSTART})\s*(.*?)\s*$`);

const UNITS = 'BKMGTPE';

/**
 * `top -l 1 -stats pid,mem`: a pegada de cada processo, inclusive de outros usuários e do
 * `kernel_task` (pid 0). O cabeçalho do top vem antes da linha `PID MEM` e é ignorado.
 */
export function parseTopMemory(output: string): Map<number, number> {
  const memory = new Map<number, number>();
  let table = false;
  for (const line of output.split('\n')) {
    if (!table) {
      table = /^\s*PID\s+MEM\b/.test(line);
      continue;
    }
    // Os sufixos +/- só aparecem a partir da segunda amostra; a vírgula, em outro idioma.
    const match = line.match(/^\s*(\d+)\s+(\d+(?:[.,]\d+)?)([BKMGTPE])[+-]?\s*$/);
    if (!match) continue;
    memory.set(Number(match[1]), Math.round(number(match[2]) * 1024 ** UNITS.indexOf(match[3])));
  }
  return memory;
}

/** `ps -Aww -o pid=,ppid=,uid=,pcpu=,rss=,lstart=,comm=` */
export function parseProcessList(output: string): ProcRow[] {
  const rows: ProcRow[] = [];
  for (const line of output.split('\n')) {
    const match = line.match(PROCESS_LINE);
    if (!match) continue;
    rows.push({
      pid: Number(match[1]),
      ppid: Number(match[2]),
      uid: Number(match[3]),
      cpu: number(match[4]),
      rss: Number(match[5]) * 1024,
      start: normalizeSpaces(match[6]),
      comm: match[7],
    });
  }
  return rows;
}

/** `ps -A -o pid=,ucomm=`: o nome do executável que o kernel guarda, cortado em 16 bytes. */
export function parseUcomm(output: string): Map<number, string> {
  const names = new Map<number, string>();
  for (const line of output.split('\n')) {
    const match = line.match(/^\s*(\d+)\s+(.*?)\s*$/);
    if (match && match[2]) names.set(Number(match[1]), match[2]);
  }
  return names;
}

/**
 * `lsof -a -d txt -Fpn -p …`: `p<pid>` abre um processo, e a primeira `n` depois dele é o
 * executável (as outras são bibliotecas). Linhas `f` e o resto são ignorados.
 */
export function parseLsofTxt(output: string): Map<number, string> {
  const paths = new Map<number, string>();
  let pid: number | null = null;
  for (const line of output.split('\n')) {
    if (line.startsWith('p')) {
      const value = Number(line.slice(1));
      pid = Number.isInteger(value) && value > 0 ? value : null;
    } else if (line.startsWith('n') && pid !== null && !paths.has(pid) && line.length > 1) {
      paths.set(pid, line.slice(1));
    }
  }
  return paths;
}

/** Tira os caracteres invisíveis de direção e de largura zero (um nome veio com U+200E no WhatsApp). */
export function cleanName(text: string): string {
  return text.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '').trim();
}

/**
 * O Safari e o que vem nos cryptexes moram em `/System/Volumes/Preboot/Cryptexes/App`, e
 * `/Applications/Safari.app` é um link para lá. Sem o prefixo, o caminho fica o de sempre
 * (`/System/Applications/Safari.app`), como o de Notas e Mail.
 */
export function normalizePath(path: string): string {
  return path
    .replace(/^\/System\/Volumes\/Preboot\/Cryptexes\/(?:App|OS)(?=\/)/, '')
    .replace(/^\/System\/Cryptexes\/(?:App|OS)(?=\/)/, '');
}

const VERSIONISH = /^v?\d+(\.\d+)+([-+][\w.]+)?$/;
const VERSION_DIRS = new Set(['versions', 'version', 'bin', 'current', 'latest']);

/**
 * O nome que a pessoa reconhece para um executável: o último segmento, sem o `-` do shell
 * de login. Quando o arquivo tem nome de versão (`~/.local/share/claude/versions/2.1.327`),
 * vale a primeira pasta acima que não seja versão nem `bin`/`versions`/`current`/`latest`.
 */
export function executableName(path: string): string {
  const parts = path.split('/').filter(Boolean);
  const name = withoutDash(parts.pop() ?? '');
  if (!VERSIONISH.test(name)) return name;
  for (let index = parts.length - 1; index >= 0; index--) {
    const dir = parts[index];
    if (!VERSIONISH.test(dir) && !VERSION_DIRS.has(dir.toLowerCase())) return dir;
  }
  return name;
}

/**
 * Executável do macOS, que nunca recebe o botão. Recebe o caminho já normalizado.
 * `/System/Applications` (Notas, Mail, Safari), `/usr/local`, `/opt/homebrew` e
 * `/Library/Developer` ficam de fora de propósito: são apps e ferramentas da pessoa.
 */
export function isProtectedPath(path: string): boolean {
  return /^\/(?:System\/Library|System\/Cryptexes|System\/iOSSupport|System\/Volumes\/Preboot\/Cryptexes|usr(?!\/local\/)|sbin|bin|Library\/Apple|private\/var\/db)\//.test(
    path
  );
}

/**
 * Só caminho absoluto vale. O WebContent que um app abre vem registrado com
 * `executable path="com.apple.WebKit.WebContent"`: aceito, esse nome passaria por cima do
 * `comm` e do `lsof`, e o processo do macOS ficaria solto, com o botão.
 */
const absolutePath = (path: string | undefined): string => (path?.startsWith('/') ? normalizePath(path) : '');

/**
 * `lsappinfo list`: um bloco por app que o LaunchServices conhece. O formato não é
 * documentado; o que não se entende fica de fora, e texto estranho dá lista vazia.
 */
export function parseLsappinfo(output: string): LsApp[] {
  const apps: LsApp[] = [];
  const blocks: Array<{ name: string; lines: string[] }> = [];
  for (const line of output.split('\n')) {
    // Gulosa: o nome pode ter aspas.
    const header = line.match(/^\s*\d+\)\s+"(.*)"\s+ASN:/);
    if (header) blocks.push({ name: header[1], lines: [] });
    else blocks.at(-1)?.lines.push(line);
  }

  for (const block of blocks) {
    const text = block.lines.join('\n');
    const pid = text.match(/\bpid = (\d+)/);
    if (!pid) continue;
    const own = Number(pid[1]);
    const type = text.match(/\btype="(\w+)"/)?.[1];
    const coalition = text.match(/\bcoalition:\s*(\d+)(?:\s*\{([\d\s]+)\})?/);
    const members = coalition?.[2]
      ?.trim()
      .split(/\s+/)
      .map(Number)
      .filter((value) => Number.isInteger(value) && value > 0);
    apps.push({
      name: cleanName(block.name),
      pid: own,
      bundlePath: absolutePath(text.match(/\bbundle path="([^"]*)"/)?.[1]),
      executablePath: absolutePath(text.match(/\bexecutable path="([^"]*)"/)?.[1]),
      type: type === 'Foreground' || type === 'UIElement' || type === 'BackgroundOnly' ? type : 'other',
      coalition: members?.length ? members : [own],
    });
  }
  return apps;
}

/** `ps -ww -o pid=,uid=,stat=,lstart=,ucomm= -p …`: quem é cada pid agora. O `ucomm` vem vazio no zumbi. */
export function parseIdentity(output: string): Map<number, Identity> {
  const identities = new Map<number, Identity>();
  for (const line of output.split('\n')) {
    const match = line.match(IDENTITY_LINE);
    if (!match) continue;
    identities.set(Number(match[1]), {
      uid: Number(match[2]),
      stat: match[3],
      start: normalizeSpaces(match[4]),
      ucomm: match[5],
    });
  }
  return identities;
}

/** O `comm` serve de caminho quando começa com `/` e o último segmento começa com o `ucomm` (cortado em 16 bytes). */
function commMatches(comm: string, ucomm: string | undefined): boolean {
  return !!ucomm && comm.startsWith('/') && withoutDash(lastSegment(comm)).startsWith(ucomm);
}

/**
 * Pids da própria conta cujo caminho não vem do lsappinfo nem do `comm` (o terceiro da ordem do
 * caminho em `buildMemoryReport`): o `lsof` acha o executável.
 */
export function needsExecutable(
  rows: readonly ProcRow[],
  ucomm: ReadonlyMap<number, string>,
  uid: number,
  apps: readonly LsApp[]
): number[] {
  if (uid === -1) return [];
  // O caminho desses já vem do lsappinfo.
  const registered = new Set(apps.filter((info) => info.executablePath).map((info) => info.pid));
  return rows
    .filter((row) => row.uid === uid && !registered.has(row.pid) && !commMatches(row.comm, ucomm.get(row.pid)))
    .map((row) => row.pid);
}

/** O que a interface pode pedir: uma chave e de 1 a 4096 pids inteiros. Repetições o `end` tira. */
export function isEndRequest(value: unknown): value is EndRequestDTO {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const { key, pids, force } = value as Record<string, unknown>;
  return (
    typeof key === 'string' &&
    key.length > 0 &&
    key.length <= 1024 &&
    typeof force === 'boolean' &&
    Array.isArray(pids) &&
    pids.length >= 1 &&
    pids.length <= 4096 &&
    pids.every((pid) => Number.isInteger(pid))
  );
}

/** Os prefixos `.app` de um caminho, do mais externo ao mais interno. O próprio arquivo não conta. */
function appPrefixes(path: string): string[] {
  const parts = path.split('/');
  const prefixes: string[] = [];
  for (let index = 1; index < parts.length - 1; index++) {
    if (parts[index].endsWith('.app')) prefixes.push(parts.slice(0, index + 1).join('/'));
  }
  return prefixes;
}

/** O bundle cujo `Contents/MacOS` guarda o executável, ou nulo. */
function bundleOfExecutable(path: string): string | null {
  return path.match(/^(.+\.app)\/Contents\/MacOS\/[^/]+$/)?.[1] ?? null;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Uma linha já juntada: o ps, o caminho e a memória de um processo. */
interface Proc {
  pid: number;
  ppid: number;
  uid: number;
  cpu: number;
  start: string;
  ucomm: string;
  exe: string | null;
  memory: number;
}

const nameOf = (proc: Pick<Proc, 'exe' | 'ucomm'>): string => (proc.exe ? executableName(proc.exe) : withoutDash(proc.ucomm));

/**
 * Junta top, ps, lsappinfo e lsof num relatório de memória por app, e devolve também o
 * `known`: o que o processo principal confere antes de encerrar qualquer coisa.
 */
export function buildMemoryReport(input: ReportInput): { report: MemoryReportDTO; known: Map<number, KnownProcess> } {
  const footprint = input.top.size > 0;
  const own = (uid: number) => input.uid !== -1 && uid === input.uid;

  // ---- Passo 1: juntar ps e top, e achar o caminho de cada processo.
  const appByPid = new Map<number, LsApp>();
  for (const info of input.apps) {
    if (!appByPid.has(info.pid) || (!appByPid.get(info.pid)?.executablePath && info.executablePath)) {
      appByPid.set(info.pid, info);
    }
  }

  const all = new Map<number, Proc>();
  for (const row of input.rows) {
    if (row.pid <= 0 || all.has(row.pid)) continue;
    // Sem `ucomm` não há como dar nome nem conferir depois: abriu ou fechou entre os dois ps.
    const ucomm = input.ucomm.get(row.pid);
    if (!ucomm) continue;
    // O caminho, nesta ordem: o do lsappinfo, o `comm` quando bate com o `ucomm`, o do lsof.
    const registered = appByPid.get(row.pid)?.executablePath;
    const exe = registered || (commMatches(row.comm, ucomm) ? row.comm : (input.resolved.get(row.pid) ?? null));
    all.set(row.pid, {
      pid: row.pid,
      ppid: row.ppid,
      uid: row.uid,
      cpu: row.cpu,
      start: row.start,
      ucomm,
      exe: exe ? normalizePath(exe) : null,
      memory: footprint ? (input.top.get(row.pid) ?? 0) : row.rss,
    });
  }
  // O kernel não aparece no ps; o top o mostra como pid 0.
  const kernel = input.top.get(0);
  if (kernel !== undefined) {
    all.set(0, { pid: 0, ppid: 0, uid: 0, cpu: 0, start: '', ucomm: 'kernel_task', exe: 'kernel_task', memory: kernel });
  }

  // Com o top respondendo, só entra quem está nos dois (o resto abriu ou fechou entre as leituras).
  // Os comandos de leitura que o próprio app acabou de abrir (top, ps, lsof…) são passageiros.
  const listed = [...all.values()].filter(
    (proc) =>
      (!footprint || input.top.has(proc.pid)) &&
      !(proc.ppid === input.selfPid && proc.pid !== input.selfPid && proc.exe !== null && isProtectedPath(proc.exe))
  );

  // ---- Passo 2: índices.
  const children = new Map<number, number[]>();
  for (const proc of all.values()) {
    if (proc.pid === proc.ppid) continue;
    const list = children.get(proc.ppid) ?? [];
    list.push(proc.pid);
    children.set(proc.ppid, list);
  }

  /** A cadeia de pais a partir do próprio pid, parando no launchd, num ciclo ou em MAX_DEPTH passos. */
  const ancestry = (pid: number): number[] => {
    const chain: number[] = [];
    const seen = new Set<number>();
    let current: number | undefined = pid;
    while (current !== undefined && current > 1 && !seen.has(current) && chain.length < MAX_DEPTH) {
      seen.add(current);
      chain.push(current);
      current = all.get(current)?.ppid;
    }
    return chain;
  };

  const descendants = (roots: Iterable<number>): Set<number> => {
    const found = new Set<number>();
    const stack = [...roots];
    while (stack.length > 0) {
      const pid = stack.pop() as number;
      if (found.has(pid)) continue;
      found.add(pid);
      for (const child of children.get(pid) ?? []) stack.push(child);
    }
    return found;
  };

  const shellCache = new Map<number, boolean>();
  const underShell = (pid: number): boolean => {
    let value = shellCache.get(pid);
    if (value === undefined) {
      value = ancestry(pid).some((node) => {
        const proc = all.get(node);
        return proc !== undefined && SHELLS.has(nameOf(proc));
      });
      shellCache.set(pid, value);
    }
    return value;
  };

  // Os apps abertos, por bundle: todos os de cada bundle (`open -n` dá dois).
  const visible = input.apps.filter(
    (info) => (info.type === 'Foreground' || info.type === 'UIElement') && info.bundlePath.endsWith('.app')
  );
  const running = new Map<string, LsApp[]>();
  const addRunning = (bundle: string, info: LsApp) => {
    const list = running.get(bundle) ?? [];
    if (!list.includes(info)) list.push(info);
    running.set(bundle, list);
  };
  for (const info of visible) {
    addRunning(info.bundlePath, info);
    // O caminho por link e o resolvido caem no mesmo app.
    for (const path of [info.executablePath, all.get(info.pid)?.exe ?? '']) {
      const bundle = path ? bundleOfExecutable(path) : null;
      if (bundle && bundle !== info.bundlePath) addRunning(bundle, info);
    }
  }
  const hasForeground = (bundle: string) => (running.get(bundle) ?? []).some((info) => info.type === 'Foreground');

  /** O bundle do grupo: o mais interno com app em primeiro plano; senão, o mais externo aberto. */
  const headOf = (bundles: string[]): string | undefined => {
    for (let index = bundles.length - 1; index >= 0; index--) {
      if (hasForeground(bundles[index])) return bundles[index];
    }
    return bundles.find((bundle) => running.has(bundle));
  };

  /** Os principais de um bundle: os em primeiro plano, ou os de barra de menus se não houver nenhum. */
  const mainPids = (bundle: string): Set<number> => {
    const list = running.get(bundle) ?? [];
    const foreground = list.filter((info) => info.type === 'Foreground');
    return new Set((foreground.length > 0 ? foreground : list).map((info) => info.pid));
  };

  /** O processo é um dos apps do bundle, ou foi aberto por um deles (direto ou por um shell que eles abriram). */
  const inTreeOf = (pid: number, bundle: string): boolean => {
    const roots = new Set((running.get(bundle) ?? []).map((info) => info.pid));
    return ancestry(pid).some((node) => roots.has(node));
  };

  /** Regra 1: um app aberto, fora de terminal ou aberto pelo próprio app. */
  const openAppOf = (pid: number, exe: string | null): string | undefined => {
    if (!exe) return undefined;
    const head = headOf(appPrefixes(exe));
    if (head && (!underShell(pid) || inTreeOf(pid, head))) return head;
    return undefined;
  };

  // A coalizão de cada app aponta para o grupo do próprio app; primeiro plano antes de barra de menus.
  const coalitionOwner = new Map<number, string>();
  for (const type of ['Foreground', 'UIElement'] as const) {
    for (const info of visible) {
      if (info.type !== type) continue;
      const exe = all.get(info.pid)?.exe ?? (info.executablePath || null);
      const key = `app:${openAppOf(info.pid, exe) ?? info.bundlePath}`;
      for (const pid of info.coalition) {
        if (!coalitionOwner.has(pid)) coalitionOwner.set(pid, key);
      }
    }
  }

  // O próprio MacleanFy, de onde ele veio (em desenvolvimento, o terminal e o pnpm) e o que ele abriu.
  const selfTree = descendants(input.self);
  for (const pid of ancestry(input.selfPid)) selfTree.add(pid);

  // ---- Passos 3 a 6: grupo, nome, principal e bloqueio de cada processo.
  const groups = new Map<
    string,
    { key: string; bundle: string | null; entries: Array<{ proc: Proc; name: string; main: boolean; blocked?: MemoryBlock }> }
  >();
  const lsappinfoMissing = input.apps.length === 0;

  for (const proc of listed) {
    let key: string;
    let viaCoalition = false;
    const prefixes = proc.exe ? appPrefixes(proc.exe) : [];
    // Com um app do macOS fechado, o que roda de dentro dele são widgets e extensões que o próprio macOS
    // abre e reabre: não viram "Calendar", com o nome em inglês da pasta e o botão. Sem o lsappinfo não
    // há como saber se o app está aberto, e a regra 2 continua valendo.
    const systemApp = prefixes.length > 0 && prefixes[0].startsWith('/System/Applications/') && !lsappinfoMissing;
    const head = openAppOf(proc.pid, proc.exe);
    const owner = coalitionOwner.get(proc.pid);
    if (head) {
      key = `app:${head}`;
    } else if (prefixes.length > 0 && !underShell(proc.pid) && !systemApp) {
      // Ajudante de um app cujo principal não está aberto.
      key = `app:${prefixes[0]}`;
    } else if (owner && proc.exe && !underShell(proc.pid) && (proc.exe.includes('.xpc/') || proc.exe.includes('.appex/'))) {
      // Serviço do macOS que um app está usando (WebContent, a VM do Docker). Só `.xpc` e `.appex`:
      // um `ssh -f` ou um `caffeinate &` que se soltou do terminal continua na coalizão dele, mas
      // não é serviço do terminal nem sai com ele.
      key = owner;
      viaCoalition = true;
    } else {
      key = `exe:${nameOf(proc)}`;
    }

    const bundle = key.startsWith('app:') ? key.slice(4) : null;
    let main = false;
    if (bundle) {
      main = lsappinfoMissing
        ? proc.exe !== null &&
          new RegExp(`^${escapeRegExp(bundle)}/Contents/MacOS/[^/]+$`).test(proc.exe) &&
          !underShell(proc.pid)
        : mainPids(bundle).has(proc.pid);
    }

    const name = nameOf(proc);
    let blocked: MemoryBlock | undefined;
    if (selfTree.has(proc.pid)) blocked = 'self';
    else if (viaCoalition && own(proc.uid)) blocked = 'service';
    else if (SHELLS.has(name) && own(proc.uid)) blocked = 'shell';
    else if (
      proc.pid <= 1 ||
      name === 'kernel_task' ||
      name === 'launchd' ||
      (proc.exe !== null && isProtectedPath(proc.exe)) ||
      (systemApp && !bundle) ||
      SYSTEM_NAMES.has(name) ||
      // Reserva: agente da conta que o lsof não resolveu, aberto pelo launchd e fora de app.
      (own(proc.uid) && proc.exe === null && proc.ppid === 1 && !bundle)
    ) {
      blocked = 'system';
    } else if (!own(proc.uid)) blocked = 'other-user';

    const group = groups.get(key) ?? { key, bundle, entries: [] };
    group.entries.push({ proc, name, main, blocked });
    groups.set(key, group);
  }

  const appName = (bundle: string): string => {
    const list = running.get(bundle) ?? [];
    const info = list.find((entry) => entry.type === 'Foreground' && entry.name) ?? list.find((entry) => entry.name);
    return info?.name || basename(bundle, '.app');
  };

  const known = new Map<number, KnownProcess>();
  const report: MemoryReportDTO = {
    at: input.at,
    source: footprint ? 'footprint' : 'rss',
    groups: [],
    total: 0,
    count: 0,
    used: input.used,
    physical: input.physical,
    system: 0,
  };

  for (const group of groups.values()) {
    const name = group.bundle ? appName(group.bundle) : group.key.slice(4);
    const entries = [...group.entries].sort((a, b) => b.proc.memory - a.proc.memory || a.proc.pid - b.proc.pid);
    const processes = entries.map(
      (entry): MemoryProcessDTO => ({
        pid: entry.proc.pid,
        // O principal leva o nome do app, como no Monitor de Atividade.
        name: entry.main ? name : entry.name,
        memory: entry.proc.memory,
        cpu: entry.proc.cpu,
        main: entry.main,
        ...(entry.blocked ? { blocked: entry.blocked } : {}),
      })
    );
    const endable = processes.filter((proc) => !proc.blocked).length;
    const dto: MemoryGroupDTO = {
      key: group.key,
      name,
      kind: processes.some((proc) => proc.main && !proc.blocked) ? 'app' : 'process',
      memory: processes.reduce((sum, proc) => sum + proc.memory, 0),
      cpu: Math.round(processes.reduce((sum, proc) => sum + proc.cpu, 0) * 10) / 10,
      processes,
      endable,
    };
    if (endable === 0) {
      dto.blocked = GROUP_BLOCK_ORDER.find((reason) => processes.some((proc) => proc.blocked === reason));
    }
    report.groups.push(dto);
    report.total += dto.memory;
    report.count += processes.length;

    for (const { proc, main, blocked } of entries) {
      if (blocked === 'system' || blocked === 'other-user') report.system += proc.memory;
      if (proc.pid === 0) continue;
      known.set(proc.pid, {
        pid: proc.pid,
        key: group.key,
        uid: proc.uid,
        start: proc.start,
        ucomm: proc.ucomm,
        exe: proc.exe,
        bundle: group.bundle,
        memory: proc.memory,
        main,
        ...(blocked ? { blocked } : {}),
      });
    }
  }

  report.groups.sort((a, b) => b.memory - a.memory || a.key.localeCompare(b.key));
  return { report, known };
}
