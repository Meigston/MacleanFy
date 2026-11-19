import { describe, expect, it } from 'vitest';
import type { MemoryGroupDTO } from '../../shared/api';
import { parseVmStat } from './parse';
import {
  buildMemoryReport,
  cleanName,
  executableName,
  isEndRequest,
  isProtectedPath,
  needsExecutable,
  normalizePath,
  parseIdentity,
  parseLsappinfo,
  parseLsofTxt,
  parseProcessList,
  parseTopMemory,
  parseUcomm,
  type LsApp,
  type ReportInput,
} from './processes';
import {
  appBlock,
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

const CHROME = '/Applications/Google Chrome.app';
const TODAY = 'Thu Nov 19 09:00:00 2026';

/** O que o MemoryWatch passa: o caminho do lsof para quem precisa, nulo para quem o lsof não achou. */
function fixtureInput(overrides: Partial<ReportInput> = {}): ReportInput {
  const rows = parseProcessList(PS);
  const ucomm = parseUcomm(UCOMM);
  const apps = parseLsappinfo(LSAPPINFO);
  const uid = overrides.uid ?? 501;
  const paths = parseLsofTxt(LSOF);
  const resolved = new Map(needsExecutable(rows, ucomm, uid, apps).map((pid) => [pid, paths.get(pid) ?? null] as const));
  return {
    top: parseTopMemory(TOP),
    rows,
    ucomm,
    resolved,
    apps,
    uid,
    self: new Set([900, 901]),
    selfPid: 900,
    used: parseVmStat(VM_STAT).used,
    physical: 48 * GIB,
    at: 1000,
    ...overrides,
  };
}

function groupOf(groups: MemoryGroupDTO[], key: string): MemoryGroupDTO {
  const group = groups.find((entry) => entry.key === key);
  if (!group) throw new Error(`no group ${key}`);
  return group;
}

const pidsOf = (group: MemoryGroupDTO) => group.processes.map((proc) => proc.pid);
const allPids = (groups: MemoryGroupDTO[]) => groups.flatMap(pidsOf);

const WEB_CONTENT =
  '/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent';

/** Como o macOS registra o WebContent que um app abre: sem bundle, e o executável só pelo nome. */
const webContentBlock = (index: number, app: string, pid: number): string =>
  [
    `${String(index).padStart(2)}) "Conteúdo da Internet de ${app}" ASN:0x0-0x${index.toString(16)}00${index.toString(16)}: `,
    '    bundleID=[ NULL ]',
    '    bundle path=[ NULL ]',
    '    executable path="com.apple.WebKit.WebContent"',
    `    pid = ${pid} type="UIElement" flavor=3 Version="1.0" fileType="????" creator="????" Arch=ARM64 `,
    '    checkin time = 2026/11/19 09:00:00 ( 1 hours, 30 minutes ago )',
  ].join('\n');

describe('parseTopMemory', () => {
  it('reads every unit, from bytes to terabytes', () => {
    const memory = parseTopMemory('PID    MEM\n1 10B\n2 3K\n3 2M\n4 1G\n5 1T\n');
    expect([...memory]).toEqual([
      [1, 10],
      [2, 3 * 1024],
      [3, 2 * MIB],
      [4, GIB],
      [5, 1024 ** 4],
    ]);
  });

  it('accepts the +/- of later samples and skips the header and the garbage', () => {
    const memory = parseTopMemory(TOP);
    expect(memory.size).toBe(23);
    expect(memory.get(732)).toBe(535 * MIB);
    expect(memory.get(7400)).toBe(2 * GIB);
    expect(memory.get(11557)).toBe(12 * 1024);
    expect([...memory.values()].every(Number.isFinite)).toBe(true);
    expect(parseTopMemory('PID MEM\n6 4M-\n').get(6)).toBe(4 * MIB);
  });

  it('includes the kernel as pid 0', () => {
    expect(parseTopMemory(TOP).get(0)).toBe(23 * MIB);
  });

  it('gives an empty map for empty text or text without the table', () => {
    expect(parseTopMemory('').size).toBe(0);
    expect(parseTopMemory('1 2M\n3 4M\n').size).toBe(0);
  });
});

describe('parseProcessList', () => {
  const rows = parseProcessList(PS);
  const row = (pid: number) => rows.find((entry) => entry.pid === pid);

  it('reads every line and skips the broken one', () => {
    expect(rows).toHaveLength(PROCS.length);
  });

  it('accepts a decimal comma and gives rss in bytes', () => {
    expect(row(643)).toMatchObject({ ppid: 1, uid: 501, cpu: 6.2, rss: 410000 * 1024 });
  });

  it('normalizes the start of a one-digit day', () => {
    expect(row(7300)?.start).toBe('Thu Nov 5 08:00:00 2026');
  });

  it('keeps a comm with spaces and parentheses, and one without a path', () => {
    expect(row(732)?.comm.endsWith('/Google Chrome Helper (GPU).app/Contents/MacOS/Google Chrome Helper (GPU)')).toBe(true);
    expect(row(7500)?.comm).toBe('postgres: ana banco 127.0.0.1(5432) idle');
    expect(row(7332)?.comm).toBe('claude');
  });

  it('reads a negative uid', () => {
    expect(row(7800)?.uid).toBe(-2);
  });
});

describe('parseLsappinfo', () => {
  const apps = parseLsappinfo(LSAPPINFO);
  const app = (pid: number) => apps.find((entry) => entry.pid === pid);

  it('drops the block without a pid', () => {
    expect(apps.map((entry) => entry.pid)).toEqual([405, 537, 643, 7701, 820, 658, 7700, 900]);
  });

  it('cleans the name', () => {
    expect(app(820)?.name).toBe('Mail');
  });

  it('reads the coalition with and without braces, and without the line', () => {
    expect(app(643)?.coalition).toEqual([643, 732, 7701]);
    expect(app(405)?.coalition).toEqual([405]);
    expect(app(7701)?.coalition).toEqual([7701]);
  });

  it('reads the type', () => {
    expect(app(643)?.type).toBe('Foreground');
    expect(app(405)?.type).toBe('UIElement');
    expect(app(537)?.type).toBe('BackgroundOnly');
    expect(parseLsappinfo(' 1) "x" ASN:0x0-0x1:\n    pid = 5 type="Weird"\n')[0].type).toBe('other');
  });

  it('normalizes the Safari cryptex', () => {
    expect(app(7700)).toMatchObject({
      bundlePath: '/System/Applications/Safari.app',
      executablePath: '/System/Applications/Safari.app/Contents/MacOS/Safari',
    });
  });

  it('keeps only absolute paths: the WebContent comes with its bare name and no bundle', () => {
    expect(parseLsappinfo(webContentBlock(15, 'Mail', 9991))).toEqual([
      { name: 'Conteúdo da Internet de Mail', pid: 9991, bundlePath: '', executablePath: '', type: 'UIElement', coalition: [9991] },
    ]);
  });

  it('keeps quotes inside the name', () => {
    expect(parseLsappinfo(' 3) "Diz "oi"" ASN:0x0-0x3:\n    pid = 7 type="Foreground"\n')[0].name).toBe('Diz "oi"');
  });

  it('gives an empty list for strange text and never throws', () => {
    expect(parseLsappinfo('')).toEqual([]);
    expect(parseLsappinfo('{"apps": []}')).toEqual([]);
    expect(parseLsappinfo('nada aqui\n 1) "sem pid" ASN:0x0-0x1:\n    bundle path="/x.app"\n')).toEqual([]);
  });
});

describe('parseIdentity, parseUcomm and parseLsofTxt', () => {
  it('reads a zombie with an empty ucomm, and a negative uid', () => {
    const ids = parseIdentity(
      [identityLine(7400, 501, 'Z', TODAY, ''), identityLine(7800, -2, 'Ss', 'Thu Nov  5 08:00:00 2026', 'vigia'), 'lixo'].join('\n')
    );
    expect(ids.get(7400)).toEqual({ uid: 501, stat: 'Z', start: TODAY, ucomm: '' });
    expect(ids.get(7800)).toEqual({ uid: -2, stat: 'Ss', start: 'Thu Nov 5 08:00:00 2026', ucomm: 'vigia' });
    expect(ids.size).toBe(2);
  });

  it('trims the ucomm and skips an empty one', () => {
    const names = parseUcomm(`${UCOMM}   77                 \n`);
    expect(names.get(732)).toBe('Google Chrome He');
    expect(names.get(7332)).toBe('2.1.327');
    expect(names.has(77)).toBe(false);
  });

  it('keeps the first n of each p, ignores the f lines, and leaves out a pid without n', () => {
    const paths = parseLsofTxt(LSOF);
    expect(paths.get(7300)).toBe('/bin/zsh');
    expect(paths.get(7332)).toBe('/Users/ana/.local/share/claude/versions/2.1.327');
    expect(paths.has(7601)).toBe(false);
    expect(paths.size).toBe(7);
    expect(parseLsofTxt('').size).toBe(0);
  });
});

describe('names and paths', () => {
  it('removes invisible characters from a name', () => {
    expect(cleanName('\u200BA\u200Eb\uFEFF ')).toBe('Ab');
    expect(cleanName('  WhatsApp\u2069 ')).toBe('WhatsApp');
  });

  it('removes both cryptex prefixes and nothing else', () => {
    expect(normalizePath('/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari')).toBe(
      '/System/Applications/Safari.app/Contents/MacOS/Safari'
    );
    expect(normalizePath('/System/Cryptexes/OS/System/Library/Frameworks/WebKit.framework')).toBe(
      '/System/Library/Frameworks/WebKit.framework'
    );
    expect(normalizePath('/System/Library/CoreServices/Finder.app')).toBe('/System/Library/CoreServices/Finder.app');
    expect(normalizePath('/System/Cryptexes/Apps/x')).toBe('/System/Cryptexes/Apps/x');
  });

  it('names an executable the way a person knows it', () => {
    expect(executableName('-zsh')).toBe('zsh');
    expect(executableName('/Users/ana/.local/share/claude/versions/2.1.327')).toBe('claude');
    expect(executableName('node')).toBe('node');
    expect(executableName('/opt/x/bin/1.2.3')).toBe('x');
    expect(executableName('/opt/tool/current/v1.2.3-beta.1')).toBe('tool');
    expect(executableName('/usr/local/bin/node')).toBe('node');
    expect(executableName('2.1.327')).toBe('2.1.327');
  });

  it('protects what is from macOS, but not apps in /System/Applications nor Homebrew', () => {
    for (const path of [
      '/System/Library/PrivateFrameworks/SkyLight.framework/Resources/WindowServer',
      '/usr/libexec/trustd',
      '/usr/sbin/cfprefsd',
      '/usr/bin/top',
      '/sbin/launchd',
      '/bin/zsh',
      '/Library/Apple/System/Library/x',
      '/private/var/db/x',
    ]) {
      expect(isProtectedPath(path), path).toBe(true);
    }
    for (const path of [
      '/usr/local/bin/node',
      '/opt/homebrew/bin/node',
      '/System/Applications/Mail.app/Contents/MacOS/Mail',
      '/System/Applications/Safari.app/Contents/MacOS/Safari',
      '/Library/Developer/CommandLineTools/usr/bin/git',
      '/Applications/Xcode.app/Contents/Developer/usr/bin/git',
    ]) {
      expect(isProtectedPath(path), path).toBe(false);
    }
  });
});

describe('buildMemoryReport with the fixtures', () => {
  const { report, known } = buildMemoryReport(fixtureInput());
  const group = (key: string) => groupOf(report.groups, key);

  it('joins the Chrome helpers, the registered Aperitif included, under one app', () => {
    const chrome = group(`app:${CHROME}`);
    expect(pidsOf(chrome)).toEqual([732, 643, 7701]);
    expect(chrome).toMatchObject({ name: 'Google Chrome', kind: 'app', endable: 3, cpu: 10.3, memory: (535 + 434 + 15) * MIB });
    expect(chrome.processes.filter((proc) => proc.main).map((proc) => proc.pid)).toEqual([643]);
    expect(chrome.processes.map((proc) => proc.name)).toEqual([
      'Google Chrome Helper (GPU)',
      'Google Chrome',
      'Google Chrome Helper (Aperitif)',
    ]);
    expect(report.groups.some((entry) => entry.key.includes('Aperitif'))).toBe(false);
  });

  it('puts the WebContent of the coalition under Mail, as a service', () => {
    const mail = group('app:/System/Applications/Mail.app');
    expect(mail).toMatchObject({ name: 'Mail', kind: 'app', endable: 1 });
    expect(mail.processes.find((proc) => proc.pid === 9991)?.blocked).toBe('service');
    expect(mail.processes.find((proc) => proc.pid === 820)).toMatchObject({ main: true, name: 'Mail' });
  });

  it('gives Safari, out of its cryptex, the button', () => {
    const safari = group('app:/System/Applications/Safari.app');
    expect(safari).toMatchObject({ name: 'Safari', kind: 'app', endable: 1 });
    expect(safari.processes[0]).toMatchObject({ pid: 7700, main: true });
    expect(safari.processes[0].blocked).toBeUndefined();
  });

  it('keeps Warp to its own process: what runs in its terminal is not Warp', () => {
    expect(pidsOf(group('app:/Applications/Warp.app'))).toEqual([658]);
  });

  it('groups by executable what runs outside an app', () => {
    expect(pidsOf(group('exe:claude'))).toEqual([7332]);
    expect(group('exe:claude').processes[0].name).toBe('claude');
    // O node solto (ppid 1) continua na coalizão do Warp, mas não é serviço do macOS.
    expect(pidsOf(group('exe:node'))).toEqual([7400, 11557]);
    expect(group('exe:node').endable).toBe(2);
    expect(group('exe:postgres')).toMatchObject({ name: 'postgres', endable: 1 });
    expect(group('exe:postgres').processes[0].name).toBe('postgres');
  });

  it('labels the shell as a shell, not as macOS, though lsof resolves it to /bin/zsh', () => {
    expect(group('exe:zsh')).toMatchObject({ endable: 0, blocked: 'shell' });
    expect(group('exe:zsh').processes[0].blocked).toBe('shell');
  });

  it('never offers what is from macOS or from other users', () => {
    expect(group('exe:WindowServer')).toMatchObject({ endable: 0, blocked: 'system' });
    const login = group('app:/System/Library/CoreServices/loginwindow.app');
    expect(login).toMatchObject({ kind: 'process', endable: 0, blocked: 'system' });
    expect(login.processes[0]).toMatchObject({ pid: 405, main: true, blocked: 'system' });
    expect(group('exe:launchd').processes[0]).toMatchObject({ pid: 1, blocked: 'system' });
    expect(group('exe:kernel_task').processes[0]).toMatchObject({ pid: 0, blocked: 'system', memory: 23 * MIB });
    expect(group('exe:fotosd').processes[0]).toMatchObject({ pid: 7600, blocked: 'system' });
    expect(group('exe:agented').processes[0]).toMatchObject({ pid: 7601, blocked: 'system' });
    expect(group('exe:vigia').processes[0]).toMatchObject({ pid: 7800, blocked: 'other-user' });
  });

  it('never offers MacleanFy itself', () => {
    const self = group('app:/Applications/MacleanFy.app');
    expect(self).toMatchObject({ kind: 'process', endable: 0, blocked: 'self' });
    expect(self.processes.map((proc) => proc.blocked)).toEqual(['self', 'self']);
  });

  it('leaves out what opened after the top, what the top saw alone, and the ps the app opened', () => {
    const pids = allPids(report.groups);
    expect(pids).not.toContain(11600);
    expect(pids).not.toContain(88888);
    expect(pids).not.toContain(12000);
    expect(pids).toHaveLength(21);
  });

  it('adds up the totals, with macOS and other users but without the services', () => {
    expect(report.total).toBe(report.groups.reduce((sum, entry) => sum + entry.memory, 0));
    expect(report.total).toBe(6393 * MIB + 12 * 1024);
    expect(report.count).toBe(21);
    expect(report.system).toBe((822 + 40 + 28 + 23 + 20 + 10 + 5) * MIB);
    expect(report).toMatchObject({ source: 'footprint', at: 1000, physical: 48 * GIB, used: parseVmStat(VM_STAT).used });
  });

  it('orders the groups from the largest down, and each group the same way', () => {
    const sizes = report.groups.map((entry) => entry.memory);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    expect(report.groups[0].key).toBe('exe:node');
    for (const entry of report.groups) {
      const memory = entry.processes.map((proc) => proc.memory);
      expect(memory).toEqual([...memory].sort((a, b) => b - a));
    }
  });

  it('remembers each process to check it again, without the kernel and without the comm', () => {
    expect(known.has(0)).toBe(false);
    expect(known.size).toBe(20);
    expect(known.get(643)).toEqual({
      pid: 643,
      key: `app:${CHROME}`,
      uid: 501,
      start: TODAY,
      ucomm: 'Google Chrome',
      exe: `${CHROME}/Contents/MacOS/Google Chrome`,
      bundle: CHROME,
      memory: 434 * MIB,
      main: true,
    });
    expect(known.get(7300)).toMatchObject({ start: 'Thu Nov 5 08:00:00 2026', ucomm: 'zsh', exe: '/bin/zsh', bundle: null, blocked: 'shell' });
    expect(known.get(7500)).toMatchObject({ ucomm: 'postgres', exe: '/opt/homebrew/opt/postgresql@16/bin/postgres', key: 'exe:postgres' });
    expect(known.get(7700)?.exe).toBe('/System/Applications/Safari.app/Contents/MacOS/Safari');
    expect(known.get(7601)?.exe).toBeNull();
    for (const proc of known.values()) {
      expect(Object.keys(proc).sort()).toEqual(
        ['blocked', 'bundle', 'exe', 'key', 'main', 'memory', 'pid', 'start', 'ucomm', 'uid'].filter(
          (field) => field !== 'blocked' || proc.blocked
        )
      );
    }
  });

  it('never shows a rewritten comm', () => {
    const text = JSON.stringify(report) + JSON.stringify([...known.values()]);
    for (const piece of ['idle', 'banco', '127.0.0.1']) expect(text).not.toContain(piece);
    // A tela não recebe caminho de fora de um .app: o do claude fica só no `known`.
    expect(JSON.stringify(report)).not.toContain('/Users/');
    const names = report.groups.flatMap((group) => [group.name, ...group.processes.map((proc) => proc.name)]);
    expect(names.some((name) => name.includes('/'))).toBe(false);
  });
});

/** Um processo dos casos pequenos: o comm é o caminho, salvo quando dito. */
interface Spec {
  pid: number;
  ppid: number;
  exe: string;
  uid?: number;
  /** argv[0] diferente do caminho: o caminho vem do lsof. */
  comm?: string;
  ucomm?: string;
  /** O lsof não achou o executável. */
  unresolved?: boolean;
}

interface AppSpec {
  pid: number;
  bundle: string;
  type: LsApp['type'];
  name?: string;
  coalition?: number[];
}

const TERMINAL = '/System/Applications/Utilities/Terminal.app';
const XCODE = '/Applications/Xcode.app';
const terminal: Spec[] = [
  { pid: 100, ppid: 1, exe: `${TERMINAL}/Contents/MacOS/Terminal` },
  { pid: 101, ppid: 100, exe: '/bin/zsh', comm: '-zsh' },
];
const terminalApp: AppSpec = { pid: 100, bundle: TERMINAL, type: 'Foreground', coalition: [100, 101, 102] };
const xcode: Spec = { pid: 200, ppid: 1, exe: `${XCODE}/Contents/MacOS/Xcode` };
const xcodeApp: AppSpec = { pid: 200, bundle: XCODE, type: 'Foreground', coalition: [200, 201, 202, 203] };

function small(procs: Spec[], apps: AppSpec[], overrides: Partial<ReportInput> = {}) {
  const exeOf = new Map(procs.map((proc) => [proc.pid, proc.exe]));
  const resolved = new Map<number, string | null>();
  for (const proc of procs) {
    if (proc.comm !== undefined && !proc.comm.startsWith('/')) resolved.set(proc.pid, proc.unresolved ? null : proc.exe);
  }
  return buildMemoryReport({
    top: new Map(procs.map((proc) => [proc.pid, 10 * MIB])),
    rows: procs.map((proc) => ({
      pid: proc.pid,
      ppid: proc.ppid,
      uid: proc.uid ?? 501,
      cpu: 0,
      rss: 1024,
      start: TODAY,
      comm: proc.comm ?? proc.exe,
    })),
    ucomm: new Map(procs.map((proc) => [proc.pid, proc.ucomm ?? executableName(proc.exe).slice(0, 16)])),
    resolved,
    apps: apps.map((app) => ({
      name: app.name ?? app.bundle.split('/').pop()?.replace(/\.app$/, '') ?? '',
      pid: app.pid,
      bundlePath: app.bundle,
      executablePath: exeOf.get(app.pid) ?? '',
      type: app.type,
      coalition: app.coalition ?? [app.pid],
    })),
    uid: 501,
    self: new Set([9000]),
    selfPid: 9000,
    used: 0,
    physical: 0,
    at: 0,
    ...overrides,
  });
}

const keyOf = (groups: MemoryGroupDTO[], pid: number) => groups.find((group) => pidsOf(group).includes(pid))?.key;

describe('buildMemoryReport grouping', () => {
  const git: Spec = { pid: 102, ppid: 101, exe: `${XCODE}/Contents/Developer/usr/bin/git` };

  it('keeps a git from inside Xcode run in the terminal out of Xcode, with Xcode closed', () => {
    const { report } = small([...terminal, git], [terminalApp]);
    expect(keyOf(report.groups, 102)).toBe('exe:git');
    expect(groupOf(report.groups, 'exe:git').endable).toBe(1);
  });

  it('keeps it out of Xcode with Xcode open too: it is under a shell and out of the Xcode tree', () => {
    const { report } = small([...terminal, git, xcode], [terminalApp, xcodeApp]);
    expect(keyOf(report.groups, 102)).toBe('exe:git');
    expect(pidsOf(groupOf(report.groups, `app:${XCODE}`))).toEqual([200]);
    // Encerrar o Xcode não pede nada a ele.
    expect(keyOf(report.groups, 101)).toBe('exe:zsh');
  });

  it('puts in Xcode what Xcode itself opened, even through its own shell', () => {
    const { report } = small(
      [
        xcode,
        { pid: 201, ppid: 200, exe: `${XCODE}/Contents/Developer/usr/bin/xcodebuild` },
        { pid: 202, ppid: 200, exe: '/bin/sh' },
        { pid: 203, ppid: 202, exe: `${XCODE}/Contents/Developer/usr/bin/git` },
      ],
      [xcodeApp]
    );
    expect(pidsOf(groupOf(report.groups, `app:${XCODE}`)).sort()).toEqual([200, 201, 203]);
    expect(groupOf(report.groups, 'exe:sh').blocked).toBe('shell');
  });

  it('makes an open Simulator inside Xcode its own group', () => {
    const simulator = `${XCODE}/Contents/Developer/Applications/Simulator.app`;
    const { report } = small(
      [xcode, { pid: 300, ppid: 1, exe: `${simulator}/Contents/MacOS/Simulator` }],
      [xcodeApp, { pid: 300, bundle: simulator, type: 'Foreground' }]
    );
    expect(groupOf(report.groups, `app:${simulator}`)).toMatchObject({ name: 'Simulator', kind: 'app' });
    expect(pidsOf(groupOf(report.groups, `app:${XCODE}`))).toEqual([200]);
  });

  it('keeps a menu bar app and its registered helper in one group, at the outer bundle', () => {
    const bar = '/Applications/Barra.app';
    const helper = `${bar}/Contents/Library/LoginItems/Barra Helper.app`;
    const { report } = small(
      [
        { pid: 400, ppid: 1, exe: `${bar}/Contents/MacOS/Barra` },
        { pid: 401, ppid: 1, exe: `${helper}/Contents/MacOS/Barra Helper` },
      ],
      [
        { pid: 400, bundle: bar, type: 'UIElement' },
        { pid: 401, bundle: helper, type: 'UIElement' },
      ]
    );
    expect(report.groups).toHaveLength(1);
    expect(report.groups[0]).toMatchObject({ key: `app:${bar}`, name: 'Barra', kind: 'app', endable: 2 });
    expect(report.groups[0].processes.filter((proc) => proc.main).map((proc) => proc.pid)).toEqual([400]);
  });

  it('gives two mains to two instances of the same bundle (open -n)', () => {
    const editor = '/Applications/Editor.app';
    const { report, known } = small(
      [
        { pid: 500, ppid: 1, exe: `${editor}/Contents/MacOS/Editor` },
        { pid: 501, ppid: 1, exe: `${editor}/Contents/MacOS/Editor` },
      ],
      [
        { pid: 500, bundle: editor, type: 'Foreground' },
        { pid: 501, bundle: editor, type: 'Foreground' },
      ]
    );
    expect(report.groups).toHaveLength(1);
    expect(report.groups[0].processes.every((proc) => proc.main)).toBe(true);
    expect(known.get(501)?.main).toBe(true);
  });

  it('keeps two copies of an app in different folders apart', () => {
    const { report } = small(
      [
        { pid: 500, ppid: 1, exe: '/Applications/Editor.app/Contents/MacOS/Editor' },
        { pid: 600, ppid: 1, exe: '/Users/ana/Downloads/Editor.app/Contents/MacOS/Editor' },
      ],
      [
        { pid: 500, bundle: '/Applications/Editor.app', type: 'Foreground' },
        { pid: 600, bundle: '/Users/ana/Downloads/Editor.app', type: 'Foreground' },
      ]
    );
    expect(report.groups.map((group) => group.key).sort()).toEqual([
      'app:/Applications/Editor.app',
      'app:/Users/ana/Downloads/Editor.app',
    ]);
    expect(report.groups.map((group) => group.name)).toEqual(['Editor', 'Editor']);
  });

  it('finds the main by its path when lsappinfo gives nothing, and names the app after its folder', () => {
    const { report, known } = small(
      [
        { pid: 643, ppid: 1, exe: `${CHROME}/Contents/MacOS/Google Chrome` },
        { pid: 732, ppid: 643, exe: `${CHROME}/Contents/Frameworks/X.framework/Helpers/Google Chrome Helper (GPU).app/Contents/MacOS/Google Chrome Helper (GPU)` },
      ],
      []
    );
    const chrome = groupOf(report.groups, `app:${CHROME}`);
    expect(chrome).toMatchObject({ name: 'Google Chrome', kind: 'app', endable: 2 });
    expect(chrome.processes.filter((proc) => proc.main).map((proc) => proc.pid)).toEqual([643]);
    expect(known.get(643)).toMatchObject({ main: true, bundle: CHROME, exe: `${CHROME}/Contents/MacOS/Google Chrome` });
  });

  it('groups the helpers of an app that is not open under its outer bundle, with no main', () => {
    const { report } = small(
      [{ pid: 700, ppid: 1, exe: '/Applications/Docker.app/Contents/MacOS/com.docker.backend' }],
      [{ pid: 999, bundle: '/Applications/Outro.app', type: 'Foreground' }]
    );
    expect(report.groups[0]).toMatchObject({ key: 'app:/Applications/Docker.app', name: 'Docker', kind: 'process', endable: 1 });
  });

  it('keeps a command that left the terminal (ppid 1) out of it, though it is still in its coalition', () => {
    // `ssh -f` ou `caffeinate &`: o executável é do macOS, mas não é serviço do Terminal nem sai com ele.
    const { report } = small([...terminal, { pid: 102, ppid: 1, exe: '/usr/bin/ssh' }], [terminalApp]);
    expect(keyOf(report.groups, 102)).toBe('exe:ssh');
    expect(groupOf(report.groups, 'exe:ssh').processes[0].blocked).toBe('system');
    expect(pidsOf(groupOf(report.groups, `app:${TERMINAL}`))).toEqual([100]);
  });

  it('keeps the widget of a closed macOS app out of an app group, without the button', () => {
    const calendar = '/System/Applications/Calendar.app';
    const widget: Spec = {
      pid: 900,
      ppid: 1,
      exe: `${calendar}/Contents/PlugIns/CalendarWidgetExtension.appex/Contents/MacOS/CalendarWidgetExtension`,
    };
    const closed = small([widget], [{ pid: 999, bundle: '/Applications/Outro.app', type: 'Foreground' }]).report;
    expect(closed.groups.map((group) => group.key)).toEqual(['exe:CalendarWidgetExtension']);
    expect(closed.groups[0]).toMatchObject({ name: 'CalendarWidgetExtension', kind: 'process', endable: 0, blocked: 'system' });

    // Com o Calendário aberto, o widget é dele; sem o lsappinfo, a pasta continua dando o grupo.
    const open = small(
      [{ pid: 910, ppid: 1, exe: `${calendar}/Contents/MacOS/Calendar` }, widget],
      [{ pid: 910, bundle: calendar, type: 'Foreground', name: 'Calendário' }]
    ).report;
    expect(open.groups).toHaveLength(1);
    expect(open.groups[0]).toMatchObject({ key: `app:${calendar}`, name: 'Calendário', endable: 2 });
    expect(keyOf(small([widget], []).report.groups, 900)).toBe(`app:${calendar}`);
  });

  it('keeps a process with a rewritten title and no path endable when it came from a terminal', () => {
    const { report } = small(
      [...terminal, { pid: 800, ppid: 101, exe: '/usr/bin/perl', comm: 'titulo de teste --x=1', ucomm: 'perl', unresolved: true }],
      [terminalApp]
    );
    const perl = groupOf(report.groups, 'exe:perl');
    expect(perl.processes[0]).toMatchObject({ pid: 800, name: 'perl' });
    expect(perl.processes[0].blocked).toBeUndefined();
    expect(JSON.stringify(report)).not.toContain('titulo');
  });

  it('never takes a path from a comm that does not match the ucomm', () => {
    // O argv[0] diz Chrome, o kernel diz perl, e o lsof não respondeu: nada de Chrome.
    const { report } = small(
      [...terminal, { pid: 801, ppid: 101, exe: `${CHROME}/Contents/MacOS/Google Chrome`, ucomm: 'perl' }],
      [terminalApp]
    );
    expect(keyOf(report.groups, 801)).toBe('exe:perl');
  });

  it('leaves out a process the ucomm ps did not see', () => {
    const { report } = small([...terminal, { pid: 802, ppid: 101, exe: '/opt/homebrew/bin/node' }], [terminalApp], {
      ucomm: new Map([
        [100, 'Terminal'],
        [101, 'zsh'],
      ]),
    });
    expect(allPids(report.groups)).not.toContain(802);
  });

  it('blocks the terminal and the tools that opened MacleanFy, in development', () => {
    const { report } = small(
      [
        ...terminal,
        { pid: 110, ppid: 101, exe: '/opt/homebrew/bin/node' },
        { pid: 9000, ppid: 110, exe: '/Users/ana/dev/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron' },
      ],
      [terminalApp, { pid: 9000, bundle: '/Users/ana/dev/node_modules/electron/dist/Electron.app', type: 'Foreground' }]
    );
    for (const pid of [100, 101, 110, 9000]) {
      const proc = report.groups.flatMap((group) => group.processes).find((entry) => entry.pid === pid);
      expect(proc?.blocked, String(pid)).toBe('self');
    }
  });
});

describe('buildMemoryReport with a relative path from lsappinfo', () => {
  it('takes the WebContent path from the comm and keeps it under Mail as a service', () => {
    const apps = parseLsappinfo(`${LSAPPINFO}${webContentBlock(15, 'Mail', 9991)}\n`);
    const { report, known } = buildMemoryReport(fixtureInput({ apps }));
    const mail = groupOf(report.groups, 'app:/System/Applications/Mail.app');
    expect(mail.processes.find((proc) => proc.pid === 9991)?.blocked).toBe('service');
    expect(report.groups.some((group) => group.key.startsWith('exe:com.apple.WebKit'))).toBe(false);
    expect(known.get(9991)).toMatchObject({ exe: WEB_CONTENT, key: 'app:/System/Applications/Mail.app', blocked: 'service', main: false });
  });

  it('keeps the WebContent of a menu bar app in its group, without the button', () => {
    const bar = '/Applications/Avisos.app';
    const apps = parseLsappinfo(
      [
        appBlock({ index: 1, name: 'Avisos', bundle: bar, executable: `${bar}/Contents/MacOS/Avisos`, pid: 1100, type: 'UIElement', coalition: [70, 1100, 1101] }),
        webContentBlock(2, 'Avisos', 1101),
      ].join('\n')
    );
    const { report } = small(
      [
        { pid: 1100, ppid: 1, exe: `${bar}/Contents/MacOS/Avisos` },
        { pid: 1101, ppid: 1, exe: WEB_CONTENT, ucomm: 'com.apple.WebKit' },
      ],
      [],
      { apps }
    );
    expect(report.groups).toHaveLength(1);
    expect(report.groups[0]).toMatchObject({ key: `app:${bar}`, name: 'Avisos', kind: 'app', endable: 1 });
    expect(report.groups[0].processes.find((proc) => proc.pid === 1101)?.blocked).toBe('service');
  });

  it('asks lsof for the path when the comm does not give it either', () => {
    const rows = parseProcessList(
      psLine({ pid: 1101, ppid: 1, uid: 501, cpu: '0.0', rss: 100, start: TODAY, comm: 'com.apple.WebKit.WebContent', ucomm: 'com.apple.WebKit' })
    );
    const apps = parseLsappinfo(webContentBlock(2, 'Avisos', 1101));
    expect(needsExecutable(rows, new Map([[1101, 'com.apple.WebKit']]), 501, apps)).toEqual([1101]);
  });
});

describe('buildMemoryReport with accents in the path', () => {
  it('gives one group to an app with accents in its path, the main from lsappinfo, a helper from the comm, another from lsof', () => {
    // O texto dos comandos em UTF-8, como o MemoryWatch pede: com LC_ALL=C, o ps e o lsof escapam
    // o acento cada um do seu jeito, e o mesmo app se partiria em três grupos.
    const bundle = '/Applications/Pasta é/Teste Ç.app';
    const procs: FixtureProc[] = [
      { pid: 1200, ppid: 1, uid: 501, cpu: '1.0', rss: 1000, start: TODAY, comm: `${bundle}/Contents/MacOS/Teste Ç`, ucomm: 'Teste Ç' },
      {
        pid: 1201,
        ppid: 1200,
        uid: 501,
        cpu: '0.5',
        rss: 1000,
        start: TODAY,
        comm: `${bundle}/Contents/Frameworks/Ajuda.app/Contents/MacOS/Ajuda`,
        ucomm: 'Ajuda',
      },
      { pid: 1202, ppid: 1200, uid: 501, cpu: '0.5', rss: 1000, start: TODAY, comm: 'nódé --tipo=x', ucomm: 'nódé' },
    ];
    const rows = parseProcessList(procs.map(psLine).join('\n'));
    const ucomm = parseUcomm(procs.map(ucommLine).join('\n'));
    const apps = parseLsappinfo(
      appBlock({ index: 1, name: 'Teste Ç', bundle, executable: `${bundle}/Contents/MacOS/Teste Ç`, pid: 1200, type: 'Foreground', coalition: [80, 1200, 1201, 1202] })
    );
    const need = needsExecutable(rows, ucomm, 501, apps);
    expect(need).toEqual([1202]);
    const paths = parseLsofTxt(`p1202\nftxt\nn${bundle}/Contents/MacOS/nódé\n`);
    const { report } = buildMemoryReport({
      top: new Map(procs.map((proc) => [proc.pid, 10 * MIB])),
      rows,
      ucomm,
      resolved: new Map(need.map((pid) => [pid, paths.get(pid) ?? null])),
      apps,
      uid: 501,
      self: new Set([9000]),
      selfPid: 9000,
      used: 0,
      physical: 0,
      at: 0,
    });
    expect(report.groups).toHaveLength(1);
    expect(report.groups[0]).toMatchObject({ key: `app:${bundle}`, name: 'Teste Ç', kind: 'app', endable: 3 });
    expect(report.groups[0].processes.map((proc) => proc.name).sort()).toEqual(['Ajuda', 'Teste Ç', 'nódé']);
  });
});

describe('buildMemoryReport fallbacks', () => {
  it('gives nothing an end button without a uid', () => {
    // Sem uid, o MemoryWatch não pede nada ao lsof.
    const { report } = buildMemoryReport(fixtureInput({ uid: -1, resolved: new Map() }));
    for (const group of report.groups) {
      expect(group.endable, group.key).toBe(0);
      for (const proc of group.processes) expect(['self', 'system', 'other-user']).toContain(proc.blocked);
    }
    expect(groupOf(report.groups, `app:${CHROME}`).blocked).toBe('other-user');
    expect(groupOf(report.groups, 'app:/Applications/MacleanFy.app').blocked).toBe('self');
  });

  it('falls back to the ps rss when the top gives nothing', () => {
    const { report, known } = buildMemoryReport(fixtureInput({ top: new Map() }));
    expect(report.source).toBe('rss');
    const chrome = groupOf(report.groups, `app:${CHROME}`);
    expect(chrome.processes.find((proc) => proc.pid === 643)?.memory).toBe(410000 * 1024);
    expect(known.get(643)?.memory).toBe(410000 * 1024);
    // Sem o top não há o kernel, e quem abriu depois dele entra; o ps do próprio app continua de fora.
    expect(report.groups.some((group) => group.key === 'exe:kernel_task')).toBe(false);
    expect(allPids(report.groups)).toContain(11600);
    expect(allPids(report.groups)).not.toContain(12000);
  });
});

describe('needsExecutable', () => {
  it('asks lsof only for own processes whose comm does not give the path', () => {
    const need = needsExecutable(parseProcessList(PS), parseUcomm(UCOMM), 501, parseLsappinfo(LSAPPINFO));
    expect([...need].sort((a, b) => a - b)).toEqual([7300, 7332, 7400, 7500, 7600, 7601, 11557, 11600]);
  });

  it('asks nothing without a uid', () => {
    expect(needsExecutable(parseProcessList(PS), parseUcomm(UCOMM), -1, parseLsappinfo(LSAPPINFO))).toEqual([]);
  });
});

describe('isEndRequest', () => {
  it('accepts a valid request, repeated pids included', () => {
    expect(isEndRequest({ key: 'exe:node', pids: [7400, 7400], force: false })).toBe(true);
    expect(isEndRequest({ key: `app:${CHROME}`, pids: [643], force: true })).toBe(true);
  });

  it('refuses anything else', () => {
    expect(isEndRequest(null)).toBe(false);
    expect(isEndRequest([])).toBe(false);
    expect(isEndRequest({ key: '', pids: [1], force: false })).toBe(false);
    expect(isEndRequest({ key: 'x'.repeat(1025), pids: [1], force: false })).toBe(false);
    expect(isEndRequest({ key: 'exe:node', pids: [], force: false })).toBe(false);
    expect(isEndRequest({ key: 'exe:node', pids: [1.5], force: false })).toBe(false);
    expect(isEndRequest({ key: 'exe:node', pids: ['7400'], force: false })).toBe(false);
    expect(isEndRequest({ key: 'exe:node', pids: Array.from({ length: 4097 }, (_, i) => i + 2), force: false })).toBe(false);
    expect(isEndRequest({ key: 'exe:node', pids: [7400], force: 'yes' })).toBe(false);
    expect(isEndRequest({ key: 'exe:node', pids: [7400] })).toBe(false);
  });
});
