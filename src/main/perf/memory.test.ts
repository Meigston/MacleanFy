import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EndRequestDTO } from '../../shared/api';
import { assertSignalable, commandEnv, defaultMemoryDeps, MemoryWatch, QUIT_SCRIPT, type MemoryDeps } from './memory';
import {
  appBlock,
  APPS,
  GIB,
  identityLine,
  LSAPPINFO,
  LSOF,
  MIB,
  PROCS,
  PS,
  psLine,
  TOP,
  UCOMM,
  ucommLine,
  VM_STAT,
  type FixtureProc,
} from './processes.fixtures';

// Nada aqui toca em processo de verdade: o run e o kill são falsos, e o relógio anda sozinho.

const CHROME = '/Applications/Google Chrome.app';
const CHROME_KEY = `app:${CHROME}`;
const SAFARI_KEY = 'app:/System/Applications/Safari.app';
const SELF = 900;

interface Alive {
  uid: number;
  stat: string;
  start: string;
  ucomm: string;
}

type OnSignal = 'exit' | 'stay' | 'zombie' | 'ESRCH' | 'EPERM';

function setup() {
  const state = {
    outputs: { top: TOP, ps: PS, ucomm: UCOMM, lsappinfo: LSAPPINFO, vmStat: VM_STAT, lsof: LSOF },
    alive: new Map<number, Alive>(PROCS.map((proc) => [proc.pid, { uid: proc.uid, stat: 'S', start: proc.start, ucomm: proc.ucomm }])),
    /** Sem ela, a conferência não tem a linha do próprio app. */
    sentinel: true,
    /** O próximo `ps -p` lança. */
    identityThrows: false,
    /** Resposta do JXA por pid (padrão `sent`). */
    jxa: new Map<number, string>(),
    /** Quem sai quando o pid recebe o pedido para sair. */
    quits: new Map<number, number[]>(),
    onSignal: new Map<number, OnSignal>(),
    self: [SELF, 901],
    clock: 0,
    commands: [] as string[],
    lsof: [] as number[][],
    identity: [] as number[][],
    osascript: [] as string[][],
    kills: [] as Array<{ pid: number; signal: string }>,
    log: [] as string[],
  };

  const deps: MemoryDeps = {
    run: async (command, args) => {
      state.commands.push(`${command} ${args[0] ?? ''}`);
      switch (command) {
        case '/usr/bin/top':
          return state.outputs.top;
        case '/usr/bin/lsappinfo':
          return state.outputs.lsappinfo;
        case '/usr/bin/vm_stat':
          return state.outputs.vmStat;
        case '/usr/sbin/lsof': {
          state.lsof.push(args[args.indexOf('-p') + 1].split(',').map(Number));
          return state.outputs.lsof;
        }
        case '/usr/bin/osascript': {
          state.osascript.push(args);
          const pid = Number(args[4]);
          state.log.push(`ask ${pid}`);
          const answer = state.jxa.get(pid) ?? 'sent';
          if (answer === 'sent') for (const gone of state.quits.get(pid) ?? []) state.alive.delete(gone);
          // A saída do osascript termina em quebra de linha; a falha não tem saída.
          return answer === '' ? '' : `${answer}\n`;
        }
        case '/bin/ps': {
          if (args[0] === '-Aww') return state.outputs.ps;
          if (args[0] === '-A') return state.outputs.ucomm;
          if (state.identityThrows) {
            state.identityThrows = false;
            throw new Error('ps');
          }
          const pids = args[args.indexOf('-p') + 1].split(',').map(Number);
          state.identity.push(pids.slice(1));
          state.log.push(`identity ${pids.slice(1).join(',')}`);
          return pids
            .filter((pid) => (pid !== SELF || state.sentinel) && state.alive.has(pid))
            .map((pid) => {
              const proc = state.alive.get(pid) as Alive;
              return identityLine(pid, proc.uid, proc.stat, proc.start, proc.ucomm);
            })
            .join('\n');
        }
        default:
          throw new Error(`unexpected command ${command}`);
      }
    },
    uid: 501,
    selfPid: SELF,
    self: () => state.self,
    kill: (pid, signal) => {
      state.kills.push({ pid, signal });
      state.log.push(`kill ${pid} ${signal}`);
      const behavior = state.onSignal.get(pid) ?? 'exit';
      if (behavior === 'ESRCH' || behavior === 'EPERM') throw Object.assign(new Error(behavior), { code: behavior });
      const proc = state.alive.get(pid);
      if (behavior === 'exit') state.alive.delete(pid);
      else if (behavior === 'zombie' && proc) state.alive.set(pid, { ...proc, stat: 'Z', ucomm: '' });
    },
    physical: () => 48 * GIB,
    now: () => state.clock,
    sleep: async (ms) => {
      state.clock += ms;
    },
  };

  const watch = new MemoryWatch(deps);
  return { state, deps, watch };
}

/** Um app a mais nas saídas: o processo no top, nos dois ps e no lsappinfo. */
function addProcess(state: ReturnType<typeof setup>['state'], proc: FixtureProc, mem: string) {
  state.outputs.ps += `${psLine(proc)}\n`;
  state.outputs.ucomm += `${ucommLine(proc)}\n`;
  state.outputs.top += `${String(proc.pid).padEnd(7)}${mem}\n`;
  state.alive.set(proc.pid, { uid: proc.uid, stat: 'S', start: proc.start, ucomm: proc.ucomm });
}

const end = (watch: MemoryWatch, request: EndRequestDTO) => watch.end(request);
const sorted = (pids: number[]) => [...pids].sort((a, b) => a - b);

describe('MemoryWatch.read', () => {
  it('runs each command once for two reads at the same time', async () => {
    const { state, watch } = setup();
    const [a, b] = await Promise.all([watch.read(), watch.read()]);
    expect(a).toBe(b);
    for (const command of ['/usr/bin/top -l', '/bin/ps -Aww', '/bin/ps -A', '/usr/bin/lsappinfo list', '/usr/bin/vm_stat ', '/usr/sbin/lsof -a']) {
      expect(state.commands.filter((entry) => entry === command), command).toHaveLength(1);
    }
    expect(a.groups.length).toBeGreaterThan(10);
    expect(a.physical).toBe(48 * GIB);
  });

  it('rejects without a process list and keeps what the last read showed', async () => {
    const { state, watch } = setup();
    await watch.read();
    state.outputs.ps = '';
    await expect(watch.read()).rejects.toThrow('ps');
    state.outputs.ps = PS;
    state.outputs.ucomm = '';
    await expect(watch.read()).rejects.toThrow('ps');
    // O node da primeira leitura ainda pode ser encerrado.
    const result = await end(watch, { key: 'exe:node', pids: [7400], force: false });
    expect(result.ended).toEqual([7400]);
  });

  it('asks lsof only for what the cache does not have, and again for a reused pid', async () => {
    const { state, watch } = setup();
    await watch.read();
    expect(state.lsof).toHaveLength(1);
    expect(sorted(state.lsof[0])).toEqual([7300, 7332, 7400, 7500, 7600, 7601, 11557, 11600]);

    await watch.read();
    expect(state.lsof).toHaveLength(1);

    // O 7400 fechou e o pid voltou com outro processo: outra hora de início.
    state.outputs.ps = state.outputs.ps.replace(/^( 7400 .*?)Thu Nov 19 09:00:00 2026/m, '$1Thu Nov 19 10:15:00 2026');
    await watch.read();
    expect(state.lsof).toHaveLength(2);
    expect(state.lsof[1]).toEqual([7400]);
  });

  it('caches nothing when lsof fails as a whole, and asks again on the next read', async () => {
    const { state, watch } = setup();
    state.outputs.lsof = '';
    const report = await watch.read();
    // Sem o lsof, o claude fica com o nome do ucomm e o agente do macOS sem caminho fica sem botão.
    expect(report.groups.some((group) => group.key === 'exe:2.1.327')).toBe(true);
    expect(report.groups.find((group) => group.key === 'exe:fotosd')?.blocked).toBe('system');

    state.outputs.lsof = LSOF;
    const again = await watch.read();
    expect(state.lsof).toHaveLength(2);
    expect(sorted(state.lsof[1])).toEqual(sorted(state.lsof[0]));
    expect(again.groups.some((group) => group.key === 'exe:claude')).toBe(true);
  });
});

describe('MemoryWatch.end refuses', () => {
  async function refused(request: unknown, prepare?: (state: ReturnType<typeof setup>['state']) => void) {
    const { state, watch } = setup();
    await watch.read();
    prepare?.(state);
    const result = await watch.end(request);
    expect(state.kills).toEqual([]);
    expect(state.osascript).toEqual([]);
    return result;
  }

  it('an invalid request', async () => {
    expect(await refused({ key: 'exe:node', pids: [] })).toEqual({ ended: [], freed: 0, running: [], unasked: [], skipped: 0, failed: 0 });
    expect((await refused('exe:node')).skipped).toBe(0);
  });

  it('a pid the last read did not show, or of another group', async () => {
    expect((await refused({ key: 'exe:node', pids: [11600, 88888, 12000] })).skipped).toBe(0);
    expect((await refused({ key: 'exe:node', pids: [11600, 88888, 12000], force: false })).skipped).toBe(3);
    expect((await refused({ key: 'exe:postgres', pids: [7400], force: false })).skipped).toBe(1);
  });

  it('what is blocked: WindowServer, kernel, launchd, MacleanFy and the shell', async () => {
    expect((await refused({ key: 'exe:WindowServer', pids: [399], force: false })).skipped).toBe(1);
    expect((await refused({ key: 'exe:kernel_task', pids: [0], force: false })).skipped).toBe(1);
    expect((await refused({ key: 'exe:launchd', pids: [1], force: false })).skipped).toBe(1);
    expect((await refused({ key: 'app:/Applications/MacleanFy.app', pids: [900, 901], force: false })).skipped).toBe(2);
    expect((await refused({ key: 'exe:zsh', pids: [7300], force: false })).skipped).toBe(1);
    expect((await refused({ key: 'app:/System/Applications/Mail.app', pids: [9991], force: false })).skipped).toBe(1);
  });

  it('a pid that became part of MacleanFy after the read', async () => {
    const result = await refused({ key: 'exe:node', pids: [7400, 7400], force: false }, (state) => state.self.push(7400));
    expect(result.skipped).toBe(1);
  });
});

describe('MemoryWatch.end checks who each pid is right before', () => {
  it('skips a pid whose start or ucomm changed', async () => {
    const { state, watch } = setup();
    await watch.read();
    state.alive.set(7400, { ...(state.alive.get(7400) as Alive), start: 'Thu Nov 19 10:15:00 2026' });
    state.alive.set(11557, { ...(state.alive.get(11557) as Alive), ucomm: 'python3' });
    const result = await end(watch, { key: 'exe:node', pids: [7400, 11557], force: false });
    expect(result).toMatchObject({ skipped: 2, ended: [], running: [] });
    expect(state.kills).toEqual([]);
  });

  it('goes ahead when only the comm changed: postgres went from idle to active', async () => {
    const { state, watch } = setup();
    await watch.read();
    state.outputs.ps = state.outputs.ps.replace('idle', 'active');
    const result = await end(watch, { key: 'exe:postgres', pids: [7500], force: false });
    expect(state.kills).toEqual([{ pid: 7500, signal: 'SIGTERM' }]);
    expect(result.ended).toEqual([7500]);
  });

  it('counts a pid that already left, or is a zombie, as ended, without a signal', async () => {
    const { state, watch } = setup();
    await watch.read();
    state.alive.delete(7400);
    state.alive.set(11557, { ...(state.alive.get(11557) as Alive), stat: 'Z', ucomm: '' });
    const result = await end(watch, { key: 'exe:node', pids: [7400, 11557], force: false });
    expect(sorted(result.ended)).toEqual([7400, 11557]);
    expect(result.freed).toBe(2 * GIB + 12 * 1024);
    expect(state.kills).toEqual([]);
  });

  it('sends nothing when the check itself failed (no sentinel)', async () => {
    const { state, watch } = setup();
    await watch.read();
    state.sentinel = false;
    const result = await end(watch, { key: CHROME_KEY, pids: [643, 732, 7701], force: false });
    expect(result).toMatchObject({ failed: 3, ended: [], running: [], skipped: 0 });
    expect(state.kills).toEqual([]);
    expect(state.osascript).toEqual([]);
  });
});

describe('MemoryWatch.end asks an app to quit', () => {
  it('sends the quit to the main only, with the script and its values as argv, and waits', async () => {
    const { state, watch } = setup();
    await watch.read();
    state.quits.set(643, [643, 732, 7701]);
    const result = await end(watch, { key: CHROME_KEY, pids: [643, 732, 7701], force: false });
    expect(state.osascript).toEqual([
      ['-l', 'JavaScript', '-e', QUIT_SCRIPT, '643', `${CHROME}/Contents/MacOS/Google Chrome`, CHROME],
    ]);
    expect(state.kills).toEqual([]);
    expect(sorted(result.ended)).toEqual([643, 732, 7701]);
    expect(result).toMatchObject({ running: [], unasked: [], skipped: 0, failed: 0, freed: (434 + 535 + 15) * MIB });
  });

  it('passes the Safari paths out of the cryptex', async () => {
    const { state, watch } = setup();
    await watch.read();
    await end(watch, { key: SAFARI_KEY, pids: [7700], force: false });
    expect(state.osascript[0].slice(4)).toEqual([
      '7700',
      '/System/Applications/Safari.app/Contents/MacOS/Safari',
      '/System/Applications/Safari.app',
    ]);
  });

  it('keeps every value out of the script', () => {
    expect(QUIT_SCRIPT).not.toMatch(/\$\{|Chrome|Safari\.app/);
    expect(QUIT_SCRIPT).toContain('app.terminate');
    expect(QUIT_SCRIPT).not.toContain('forceTerminate');
    // Os escapes das regex chegam inteiros ao JXA.
    expect(QUIT_SCRIPT).toContain(String.raw`.replace(/^\/private(?=\/(?:var|tmp|etc)\/)/, '')`);
  });
});

describe('MemoryWatch.end and the JXA answers, never with a signal', () => {
  /** Um segundo Safari (`open -n`): dois principais no mesmo grupo. */
  function twoSafaris() {
    const context = setup();
    const { state } = context;
    addProcess(
      state,
      {
        pid: 7702,
        ppid: 1,
        uid: 501,
        cpu: '0.0',
        rss: 100000,
        start: 'Thu Nov 19 09:30:00 2026',
        comm: '/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari',
        ucomm: 'Safari',
      },
      '100M'
    );
    const safari = APPS.find((app) => app.pid === 7700);
    state.outputs.lsappinfo += `${appBlock({ ...(safari as (typeof APPS)[number]), index: 15, pid: 7702, coalition: [7702] })}\n`;
    return context;
  }

  it('not-app with another main sent: watched like a helper', async () => {
    const { state, watch } = twoSafaris();
    const report = await watch.read();
    expect(report.groups.find((group) => group.key === SAFARI_KEY)?.processes.every((proc) => proc.main)).toBe(true);
    state.jxa.set(7702, 'not-app');
    state.quits.set(7700, [7700]);
    const result = await end(watch, { key: SAFARI_KEY, pids: [7700, 7702], force: false });
    expect(result).toMatchObject({ ended: [7700], running: [7702], unasked: [], failed: 0, skipped: 0 });
    expect(state.kills).toEqual([]);
    expect(state.clock).toBe(10_000);
  });

  it('not-app alone: running and unasked, without failed and without waiting', async () => {
    const { state, watch } = setup();
    await watch.read();
    state.jxa.set(7700, 'not-app');
    const result = await end(watch, { key: SAFARI_KEY, pids: [7700], force: false });
    expect(result).toMatchObject({ ended: [], running: [7700], unasked: [7700], failed: 0, skipped: 0 });
    expect(state.kills).toEqual([]);
    expect(state.clock).toBe(0);
  });

  it('mismatch: skipped, and the helpers too', async () => {
    const { state, watch } = setup();
    await watch.read();
    state.jxa.set(643, 'mismatch');
    const result = await end(watch, { key: CHROME_KEY, pids: [643, 732, 7701], force: false });
    expect(result).toMatchObject({ ended: [], running: [], unasked: [], skipped: 3, failed: 0 });
    expect(state.kills).toEqual([]);
  });

  it('refused: running, unasked and failed, without waiting', async () => {
    const { state, watch } = setup();
    await watch.read();
    state.jxa.set(643, 'refused');
    const result = await end(watch, { key: CHROME_KEY, pids: [643, 732, 7701], force: false });
    expect(result).toMatchObject({ ended: [], running: [643], unasked: [643], skipped: 2, failed: 1 });
    expect(state.kills).toEqual([]);
    expect(state.clock).toBe(0);
  });

  it('no answer: running and unasked, without failed', async () => {
    const { state, watch } = setup();
    await watch.read();
    state.jxa.set(643, '');
    const result = await end(watch, { key: CHROME_KEY, pids: [643, 732, 7701], force: false });
    expect(result).toMatchObject({ ended: [], running: [643], unasked: [643], skipped: 2, failed: 0 });
    expect(state.kills).toEqual([]);
  });
});

describe('MemoryWatch.end waits and forces only on request', () => {
  it('leaves an app that does not quit (the save dialog) running, and force kills it after', async () => {
    const { state, watch } = setup();
    await watch.read();
    const first = await end(watch, { key: CHROME_KEY, pids: [643, 732, 7701], force: false });
    expect(sorted(first.running)).toEqual([643, 732, 7701]);
    expect(first).toMatchObject({ ended: [], unasked: [], failed: 0 });
    expect(state.clock).toBe(10_000);
    expect(state.kills).toEqual([]);

    // Na vigia, um zumbi esperando o pai conta como saído.
    state.onSignal.set(643, 'zombie');
    const forced = await end(watch, { key: CHROME_KEY, pids: first.running, force: true });
    expect(state.osascript).toHaveLength(1);
    expect(sorted(state.kills.map((kill) => kill.pid))).toEqual([643, 732, 7701]);
    expect(state.kills.every((kill) => kill.signal === 'SIGKILL')).toBe(true);
    expect(sorted(forced.ended)).toEqual([643, 732, 7701]);
    expect(forced.running).toEqual([]);
  });

  it('sends SIGTERM to a process without an app, and leaves who stays past 5 s running', async () => {
    const { state, watch } = setup();
    await watch.read();
    state.onSignal.set(11557, 'stay');
    const result = await end(watch, { key: 'exe:node', pids: [7400, 11557], force: false });
    expect(state.kills).toEqual([
      { pid: 7400, signal: 'SIGTERM' },
      { pid: 11557, signal: 'SIGTERM' },
    ]);
    expect(result).toMatchObject({ ended: [7400], running: [11557], unasked: [], freed: 2 * GIB });
    expect(state.clock).toBe(5_000);
  });

  it('forces with SIGKILL only, never the quit, and waits 2 s', async () => {
    const { state, watch } = setup();
    await watch.read();
    state.onSignal.set(7400, 'stay');
    await end(watch, { key: 'exe:node', pids: [7400], force: false });
    const before = state.clock;
    const result = await end(watch, { key: 'exe:node', pids: [7400], force: true });
    expect(state.kills.map((kill) => kill.signal)).toEqual(['SIGTERM', 'SIGKILL']);
    expect(state.osascript).toEqual([]);
    expect(result.running).toEqual([7400]);
    expect(state.clock - before).toBe(2_000);
  });

  it('refuses to force what no normal request left running', async () => {
    const { state, watch } = setup();
    await watch.read();
    expect((await end(watch, { key: 'exe:node', pids: [7400], force: true })).skipped).toBe(1);
    expect(state.kills).toEqual([]);

    state.onSignal.set(11557, 'stay');
    await end(watch, { key: 'exe:node', pids: [11557], force: false });
    const forced = await end(watch, { key: 'exe:node', pids: [11557, 7400], force: true });
    expect(forced.skipped).toBe(1);
    expect(state.kills).toEqual([
      { pid: 11557, signal: 'SIGTERM' },
      { pid: 11557, signal: 'SIGKILL' },
    ]);
    // Outro grupo não herda o que ficou aberto neste.
    expect((await end(watch, { key: 'exe:postgres', pids: [7500], force: true })).skipped).toBe(1);
  });

  it('counts ESRCH as ended and EPERM as failed', async () => {
    const { state, watch } = setup();
    await watch.read();
    state.onSignal.set(7400, 'ESRCH');
    state.onSignal.set(11557, 'EPERM');
    const result = await end(watch, { key: 'exe:node', pids: [7400, 11557], force: false });
    expect(result).toMatchObject({ ended: [7400], running: [], failed: 1, freed: 2 * GIB });
    expect(state.clock).toBe(0);
  });
});

describe('MemoryWatch.end queue', () => {
  it('runs two requests one after the other', async () => {
    const { state, watch } = setup();
    await watch.read();
    state.onSignal.set(7400, 'stay');
    state.onSignal.set(7500, 'stay');
    const [a, b] = await Promise.all([
      end(watch, { key: 'exe:node', pids: [7400], force: false }),
      end(watch, { key: 'exe:postgres', pids: [7500], force: false }),
    ]);
    expect(a.running).toEqual([7400]);
    expect(b.running).toEqual([7500]);
    const lastOfA = state.log.lastIndexOf('identity 7400');
    const firstOfB = state.log.indexOf('identity 7500');
    expect(lastOfA).toBeGreaterThan(0);
    expect(firstOfB).toBeGreaterThan(lastOfA);
  });

  it('does not get stuck after a request that rejects', async () => {
    const { state, watch } = setup();
    await watch.read();
    state.identityThrows = true;
    const failing = end(watch, { key: 'exe:node', pids: [7400], force: false });
    const next = end(watch, { key: 'exe:node', pids: [7400], force: false });
    await expect(failing).rejects.toThrow('ps');
    expect((await next).ended).toEqual([7400]);
  });
});

describe('assertSignalable', () => {
  it('refuses the process group, every process, launchd, fractions and the app itself', () => {
    for (const pid of [0, 1, -1, 1.5, Number.NaN, 4242]) expect(() => assertSignalable(pid, 4242), String(pid)).toThrow();
  });

  it('lets an ordinary pid through', () => {
    expect(() => assertSignalable(2, 4242)).not.toThrow();
    expect(() => assertSignalable(99999, 4242)).not.toThrow();
  });
});

describe('defaultMemoryDeps', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('checks the pid before the signal', () => {
    // O sinal de verdade nunca sai: o process.kill é trocado por um falso.
    const spy = vi.spyOn(process, 'kill').mockImplementation(() => true);
    const deps = defaultMemoryDeps(() => [process.pid]);
    for (const pid of [0, 1, -1, process.pid]) expect(() => deps.kill(pid, 'SIGTERM')).toThrow();
    expect(spy).not.toHaveBeenCalled();
    deps.kill(54321, 'SIGKILL');
    expect(spy).toHaveBeenCalledWith(54321, 'SIGKILL');
    expect(deps.self()).toEqual([process.pid]);
    expect(deps.selfPid).toBe(process.pid);
  });

  it('keeps the output of a command that exits with an error code, and gives empty text when it cannot run', async () => {
    const deps = defaultMemoryDeps(() => []);
    // O lsof sai com 1 quando um dos pids fechou, e ainda lista os outros.
    expect(await deps.run('/bin/sh', ['-c', 'printf parcial; exit 1'])).toBe('parcial');
    expect(await deps.run('/bin/sh', ['-c', 'printf "%s|%s|%s|%s|%s" "$LC_ALL" "$LANG" "$LC_CTYPE" "$LC_TIME" "$LC_NUMERIC"'])).toBe(
      '|C|en_US.UTF-8|C|C'
    );
    // O locale existe: com LC_ALL=C, o charmap seria US-ASCII e o ps escaparia os acentos.
    expect((await deps.run('/usr/bin/locale', ['charmap'])).trim()).toBe('UTF-8');
    expect(await deps.run('/nao/existe', [])).toBe('');
  });
});

describe('commandEnv', () => {
  it('keeps the text in UTF-8 and dates and numbers in C, whatever locale the person has', () => {
    const env = commandEnv({ PATH: '/usr/bin', HOME: '/h', LANG: 'pt_BR.UTF-8', LC_ALL: 'pt_BR.UTF-8', LC_TIME: 'pt_BR', LC_MESSAGES: 'pt_BR' });
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/h', LANG: 'C', LC_CTYPE: 'en_US.UTF-8', LC_TIME: 'C', LC_NUMERIC: 'C' });
  });
});
