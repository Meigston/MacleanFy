/**
 * Saídas fictícias, escritas à mão, dos comandos da leitura de memória (top, ps, lsappinfo,
 * lsof, vm_stat). Nenhum dado real: só apps conhecidos, nomes de executável e pids inventados.
 * Servem ao processes.test.ts e ao memory.test.ts.
 */

export interface FixtureProc {
  pid: number;
  ppid: number;
  uid: number;
  /** Como o ps escreve: com ponto ou com vírgula. */
  cpu: string;
  /** KB, como o ps escreve. */
  rss: number;
  /** Como o ps escreve, com o espaço duplo do dia de um dígito. */
  start: string;
  comm: string;
  /** Cortado em 16 bytes, como o kernel guarda. */
  ucomm: string;
}

const BOOT = 'Wed Nov 18 11:34:21 2026';
const TODAY = 'Thu Nov 19 09:00:00 2026';
const CHROME = '/Applications/Google Chrome.app';
const CHROME_HELPERS = `${CHROME}/Contents/Frameworks/Google Chrome Framework.framework/Versions/142.0/Helpers`;

export const PROCS: FixtureProc[] = [
  { pid: 1, ppid: 0, uid: 0, cpu: '0.0', rss: 29632, start: BOOT, comm: '/sbin/launchd', ucomm: 'launchd' },
  {
    pid: 399,
    ppid: 1,
    uid: 88,
    cpu: '12.5',
    rss: 293008,
    start: BOOT,
    comm: '/System/Library/PrivateFrameworks/SkyLight.framework/Resources/WindowServer',
    ucomm: 'WindowServer',
  },
  {
    pid: 405,
    ppid: 1,
    uid: 501,
    cpu: '0.1',
    rss: 41000,
    start: BOOT,
    comm: '/System/Library/CoreServices/loginwindow.app/Contents/MacOS/loginwindow',
    ucomm: 'loginwindow',
  },
  { pid: 643, ppid: 1, uid: 501, cpu: '6,2', rss: 410000, start: TODAY, comm: `${CHROME}/Contents/MacOS/Google Chrome`, ucomm: 'Google Chrome' },
  {
    pid: 732,
    ppid: 643,
    uid: 501,
    cpu: '4.1',
    rss: 520000,
    start: TODAY,
    comm: `${CHROME_HELPERS}/Google Chrome Helper (GPU).app/Contents/MacOS/Google Chrome Helper (GPU)`,
    ucomm: 'Google Chrome He',
  },
  { pid: 820, ppid: 1, uid: 501, cpu: '0.5', rss: 170000, start: TODAY, comm: '/System/Applications/Mail.app/Contents/MacOS/Mail', ucomm: 'Mail' },
  {
    pid: 9991,
    ppid: 1,
    uid: 501,
    cpu: '2.0',
    rss: 200000,
    start: TODAY,
    comm: '/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent',
    ucomm: 'com.apple.WebKit',
  },
  { pid: 658, ppid: 1, uid: 501, cpu: '1.0', rss: 290000, start: TODAY, comm: '/Applications/Warp.app/Contents/MacOS/stable', ucomm: 'stable' },
  { pid: 7300, ppid: 658, uid: 501, cpu: '0.0', rss: 3000, start: 'Thu Nov  5 08:00:00 2026', comm: '-zsh', ucomm: 'zsh' },
  // O argv[0] real do Claude Code; o executável tem nome de versão.
  { pid: 7332, ppid: 7300, uid: 501, cpu: '23.7', rss: 1100000, start: TODAY, comm: 'claude', ucomm: '2.1.327' },
  { pid: 7400, ppid: 7300, uid: 501, cpu: '14.0', rss: 2000000, start: TODAY, comm: 'node', ucomm: 'node' },
  // Solto do terminal (ppid 1), mas ainda na coalizão do Warp.
  { pid: 11557, ppid: 1, uid: 501, cpu: '0.3', rss: 12, start: TODAY, comm: 'node', ucomm: 'node' },
  { pid: 900, ppid: 1, uid: 501, cpu: '1.5', rss: 140000, start: TODAY, comm: '/Applications/MacleanFy.app/Contents/MacOS/MacleanFy', ucomm: 'MacleanFy' },
  {
    pid: 901,
    ppid: 900,
    uid: 501,
    cpu: '0.8',
    rss: 120000,
    start: TODAY,
    comm: '/Applications/MacleanFy.app/Contents/Frameworks/MacleanFy Helper.app/Contents/MacOS/MacleanFy Helper',
    ucomm: 'MacleanFy Helper',
  },
  // Abriu depois do top.
  { pid: 11600, ppid: 1, uid: 501, cpu: '0.0', rss: 5000, start: TODAY, comm: 'node', ucomm: 'node' },
  // O ps que o próprio app acabou de abrir.
  { pid: 12000, ppid: 900, uid: 501, cpu: '0.0', rss: 1000, start: TODAY, comm: '/bin/ps', ucomm: 'ps' },
  // Título reescrito: o comm nunca pode aparecer.
  { pid: 7500, ppid: 7300, uid: 501, cpu: '0.2', rss: 30000, start: TODAY, comm: 'postgres: ana banco 127.0.0.1(5432) idle', ucomm: 'postgres' },
  // Agente fictício aberto só pelo nome; o lsof acha o caminho do macOS.
  { pid: 7600, ppid: 1, uid: 501, cpu: '0.0', rss: 20000, start: BOOT, comm: 'fotosd', ucomm: 'fotosd' },
  // Só pelo nome, e o lsof não tem a entrada: sem caminho.
  { pid: 7601, ppid: 1, uid: 501, cpu: '0.0', rss: 10000, start: BOOT, comm: 'agented', ucomm: 'agented' },
  {
    pid: 7700,
    ppid: 1,
    uid: 501,
    cpu: '3.3',
    rss: 240000,
    start: TODAY,
    comm: '/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari',
    ucomm: 'Safari',
  },
  {
    pid: 7701,
    ppid: 1,
    uid: 501,
    cpu: '0.0',
    rss: 15000,
    start: TODAY,
    comm: `${CHROME_HELPERS}/Google Chrome Helper (Aperitif).app/Contents/MacOS/Google Chrome Helper (Aperitif)`,
    ucomm: 'Google Chrome He',
  },
  // uid negativo (nobody), fora de caminho do macOS.
  { pid: 7800, ppid: 1, uid: -2, cpu: '0.0', rss: 5000, start: BOOT, comm: '/opt/ferramenta/bin/vigia', ucomm: 'vigia' },
];

const pad = (value: number | string, width: number) => String(value).padStart(width);

export const psLine = (proc: FixtureProc): string =>
  `${pad(proc.pid, 5)} ${pad(proc.ppid, 5)} ${pad(proc.uid, 5)} ${pad(proc.cpu, 5)} ${pad(proc.rss, 6)} ${proc.start}    ${proc.comm}`;

export const ucommLine = (proc: Pick<FixtureProc, 'pid' | 'ucomm'>): string => `${pad(proc.pid, 5)} ${proc.ucomm.padEnd(16)}`;

/** Uma linha do `ps -ww -o pid=,uid=,stat=,lstart=,ucomm= -p …`. */
export const identityLine = (pid: number, uid: number, stat: string, start: string, ucomm: string): string =>
  `${pad(pid, 5)} ${pad(uid, 5)} ${stat.padEnd(4)} ${start}     ${ucomm.padEnd(16)}`;

/** `ps -Aww -o pid=,ppid=,uid=,pcpu=,rss=,lstart=,comm=`, com uma linha quebrada no fim. */
export const PS = `${PROCS.map(psLine).join('\n')}\n   42     1   501\n`;

/** `ps -A -o pid=,ucomm=`, com os espaços à direita. */
export const UCOMM = `${PROCS.map(ucommLine).join('\n')}\n`;

const TOP_ROWS: Array<[number, string]> = [
  [0, '23M'],
  [1, '28M'],
  [399, '822M'],
  [405, '40M'],
  [643, '434M'],
  [732, '535M+'],
  [820, '180M'],
  [9991, '210M'],
  [658, '300M'],
  [7300, '3M'],
  [7332, '1180M'],
  [7400, '2G'],
  [11557, '12K'],
  [900, '140M'],
  [901, '120M'],
  [12000, '1M'],
  [88888, '40M'],
  [7500, '30M'],
  [7600, '20M'],
  [7601, '10M'],
  [7700, '250M'],
  [7701, '15M'],
  [7800, '5M'],
];

export const MIB = 1024 ** 2;
export const GIB = 1024 ** 3;

/** `top -l 1 -stats pid,mem`: dez linhas de cabeçalho, a tabela e uma linha lixo. */
export const TOP = `Processes: 23 total, 2 running, 21 sleeping, 900 threads
2026/11/19 10:30:00
Load Avg: 2.48, 1.93, 1.94
CPU usage: 1.82% user, 7.10% sys, 91.7% idle
SharedLibs: 1068M resident, 202M data, 226M linkedit.
MemRegions: 675841 total, 12G resident, 1013M private, 5226M shared.
PhysMem: 44G used (2315M wired, 477M compressor), 3400M unused.
VM: 399T vsize, 17G framework vsize, 0(0) swapins, 0(0) swapouts.
Networks: packets: 6307879/4564M in, 3992173/1638M out.
Disks: 3882954/71G read, 3533743/114G written.

PID    MEM
${TOP_ROWS.map(([pid, mem]) => `${String(pid).padEnd(7)}${mem.padEnd(5)}`).join('\n')}
abc
`;

/** `lsof -a -d txt -Fpn -p …`: o executável e uma biblioteca de cada um; o 7601 sem `n`. */
export const LSOF = [
  [7300, '/bin/zsh'],
  [7332, '/Users/ana/.local/share/claude/versions/2.1.327'],
  [7400, '/opt/homebrew/bin/node'],
  [11557, '/opt/homebrew/bin/node'],
  [11600, '/opt/homebrew/bin/node'],
  [7500, '/opt/homebrew/opt/postgresql@16/bin/postgres'],
  [7600, '/System/Library/PrivateFrameworks/Fotos.framework/fotosd'],
]
  .map(([pid, path]) => `p${pid}\nftxt\nn${path}\nftxt\nn/usr/lib/dyld\n`)
  .join('')
  .concat('p7601\nftxt\n');

export interface FixtureApp {
  index: number;
  name: string;
  bundle: string;
  executable: string;
  pid?: number;
  type: string;
  /** Sem a linha `coalition` quando ausente; `[id]` sem chaves; `[id, ...pids]` com. */
  coalition?: number[];
}

export const appBlock = (app: FixtureApp): string => {
  const lines = [
    `${pad(app.index, 2)}) "${app.name}" ASN:0x0-0x${app.index.toString(16)}00${app.index.toString(16)}: `,
    `    bundleID="com.exemplo.${app.index}"`,
    `    bundle path="${app.bundle}"`,
    `    executable path="${app.executable}"`,
  ];
  if (app.pid !== undefined) {
    lines.push(`    pid = ${app.pid} type="${app.type}" flavor=3 Version="1.0" fileType="APPL" creator="????" Arch=ARM64 `);
  }
  if (app.coalition) {
    const [id, ...pids] = app.coalition;
    lines.push(pids.length > 0 ? `    coalition: ${id}  { ${pids.join(' ')} }` : `    coalition: ${id}`);
  }
  lines.push('    checkin time = 2026/11/19 09:00:00 ( 1 hours, 30 minutes ago )');
  return lines.join('\n');
};

export const APPS: FixtureApp[] = [
  {
    index: 1,
    name: 'loginwindow',
    bundle: '/System/Library/CoreServices/loginwindow.app',
    executable: '/System/Library/CoreServices/loginwindow.app/Contents/MacOS/loginwindow',
    pid: 405,
    type: 'UIElement',
    coalition: [372],
  },
  {
    index: 2,
    name: 'ViewBridgeAuxiliary',
    bundle: '/System/Library/PrivateFrameworks/ViewBridge.framework/Versions/A/XPCServices/ViewBridgeAuxiliary.xpc',
    executable:
      '/System/Library/PrivateFrameworks/ViewBridge.framework/Versions/A/XPCServices/ViewBridgeAuxiliary.xpc/Contents/MacOS/ViewBridgeAuxiliary',
    pid: 537,
    type: 'BackgroundOnly',
    coalition: [510],
  },
  {
    index: 8,
    name: 'Google Chrome',
    bundle: CHROME,
    executable: `${CHROME}/Contents/MacOS/Google Chrome`,
    pid: 643,
    type: 'Foreground',
    coalition: [717, 643, 732, 7701],
  },
  {
    index: 9,
    name: 'Google Chrome Helper (Aperitif)',
    bundle: `${CHROME_HELPERS}/Google Chrome Helper (Aperitif).app`,
    executable: `${CHROME_HELPERS}/Google Chrome Helper (Aperitif).app/Contents/MacOS/Google Chrome Helper (Aperitif)`,
    pid: 7701,
    type: 'UIElement',
  },
  {
    index: 10,
    name: '\u200EMail',
    bundle: '/System/Applications/Mail.app',
    executable: '/System/Applications/Mail.app/Contents/MacOS/Mail',
    pid: 820,
    type: 'Foreground',
    coalition: [800, 820, 9991],
  },
  {
    index: 11,
    name: 'Warp',
    bundle: '/Applications/Warp.app',
    executable: '/Applications/Warp.app/Contents/MacOS/stable',
    pid: 658,
    type: 'Foreground',
    coalition: [650, 658, 7300, 7332, 7400, 7500, 11557],
  },
  {
    index: 12,
    name: 'Safari',
    bundle: '/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app',
    executable: '/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari',
    pid: 7700,
    type: 'Foreground',
    coalition: [7700],
  },
  {
    index: 13,
    name: 'MacleanFy',
    bundle: '/Applications/MacleanFy.app',
    executable: '/Applications/MacleanFy.app/Contents/MacOS/MacleanFy',
    pid: 900,
    type: 'Foreground',
    coalition: [890, 900, 901],
  },
  // Sem pid: descartado.
  { index: 14, name: 'Sem pid', bundle: '/Applications/Nada.app', executable: '/Applications/Nada.app/Contents/MacOS/Nada', type: 'Foreground' },
];

export const LSAPPINFO = `${APPS.map(appBlock).join('\n')}\n`;

export const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                               84184.
Pages active:                            839722.
Pages inactive:                          830786.
Pages wired down:                        250930.
Pages purgeable:                          25249.
File-backed pages:                       482516.
Anonymous pages:                        1195413.
Pages occupied by compressor:           1077058.
`;
