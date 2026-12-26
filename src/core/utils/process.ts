import { spawn } from 'child_process';

/**
 * Stdout of a finished command, or null when it failed, timed out or could not start. With
 * `anyExit` a nonzero exit still gives back what the command printed.
 */
export type CommandRunner = (command: string, args: string[], options?: { anyExit?: boolean }) => Promise<string | null>;

const TIMEOUT_MS = 30_000;

export const runCommand: CommandRunner = (command, args, options) =>
  new Promise((done) => {
    let stdout = '';
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'ignore'], timeout: TIMEOUT_MS });
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.on('error', () => done(null));
    child.on('close', (code) => done(code === 0 || (options?.anyExit && code !== null) ? stdout : null));
  });

/** Dev servers, bundlers and test runners that write into a project's build cache while they run. */
const BUILD_TOOL = /(^|[/\s])(ng|next|nx|vite|turbo|webpack|parcel|karma|jest|vitest|rspack|esbuild)(\s|$)|@angular\/cli|angular-devkit|next-server|webpack-dev-server/;

/** `pid command` lines of `ps -axo pid=,command=` whose command is a build tool. */
export function buildToolPids(ps: string): number[] {
  const pids: number[] = [];
  for (const line of ps.split('\n')) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (match && BUILD_TOOL.test(match[2])) pids.push(Number(match[1]));
  }
  return pids;
}

/** The `n` lines of `lsof -Fn`: one path per process. */
export function lsofPaths(output: string): string[] {
  return output
    .split('\n')
    .filter((line) => line.startsWith('n/'))
    .map((line) => line.slice(1));
}

/**
 * Working folders of the build tools running now. Null when ps failed: then nobody can tell a
 * project is idle, and its cache must stay.
 */
export async function buildToolFolders(run: CommandRunner = runCommand): Promise<string[] | null> {
  const ps = await run('/bin/ps', ['-axo', 'pid=,command=']);
  if (ps === null) return null;
  const pids = buildToolPids(ps);
  if (pids.length === 0) return [];
  // lsof exits 1 when one of the pids is gone; whatever it printed still counts.
  const lsof = await run('/usr/sbin/lsof', ['-a', '-d', 'cwd', '-Fn', '-p', pids.join(',')], { anyExit: true });
  return lsof === null ? null : lsofPaths(lsof);
}
