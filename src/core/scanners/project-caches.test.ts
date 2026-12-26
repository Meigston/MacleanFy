import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildToolPids, lsofPaths, type CommandRunner } from '../utils/process.js';
import { projectOf, ProjectCachesScanner } from './project-caches.js';

const MB = 1024 * 1024;

async function fill(path: string, megabytes: number) {
  await mkdir(path, { recursive: true });
  await writeFile(join(path, 'blob'), Buffer.alloc(megabytes * MB, 1));
}

/** ps and lsof as if `ng serve` ran in `busy`. */
function runner(busy: string[] | null): CommandRunner {
  return async (command) => {
    if (busy === null) return null;
    if (command === '/bin/ps') return busy.map((_, i) => `${100 + i} node /x/node_modules/.bin/ng serve`).join('\n');
    return busy.map((folder, i) => `p${100 + i}\nfcwd\nn${folder}`).join('\n');
  };
}

describe('ProjectCachesScanner', () => {
  let home: string;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'mfy-caches-'));
  });
  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it('finds build caches in projects and agent worktrees, biggest first', async () => {
    const code = join(home, 'Documents');
    await fill(join(code, 'loja/.angular/cache/20.1/angular-webpack/abc'), 30);
    await fill(join(code, 'loja/.worktrees/checkout/.angular/cache'), 40);
    await fill(join(code, 'app/.claude/worktrees/x/.next/cache'), 25);
    await fill(join(code, 'site/node_modules/.vite'), 21);
    // Pequeno demais para valer a categoria, e dentro de node_modules de dependência.
    await fill(join(code, 'mini/.nx/cache'), 1);
    await fill(join(code, 'site/node_modules/pacote/.angular/cache'), 30);

    const result = await new ProjectCachesScanner({ home, roots: [code], run: runner([]) }).scan();
    expect(result.items.map((item) => item.path.slice(code.length + 1))).toEqual([
      'loja/.worktrees/checkout/.angular/cache',
      'loja/.angular/cache',
      'app/.claude/worktrees/x/.next/cache',
      'site/node_modules/.vite',
    ]);
    expect(result.items[0]).toMatchObject({ name: 'checkout · .angular/cache', detail: '~/Documents/loja/.worktrees/checkout' });
  });

  it('flags the project with a build running, and keeps it on clean', async () => {
    const code = join(home, 'code');
    await fill(join(code, 'rodando/.angular/cache'), 25);
    await fill(join(code, 'parado/.angular/cache'), 25);
    const busy = [join(code, 'rodando')];

    const scanner = new ProjectCachesScanner({ home, roots: [code], run: runner(busy) });
    const { items } = await scanner.scan();
    const running = items.find((item) => item.path.includes('rodando'))!;
    expect(running.flags).toEqual(['running']);
    expect(items.find((item) => item.path.includes('parado'))!.flags).toBeUndefined();

    const result = await scanner.clean(items);
    expect(result.cleanedItems).toBe(1);
    expect(result.errors).toEqual(['Skipped 1 items in use']);
  });

  it('keeps everything when it cannot tell what runs', async () => {
    const code = join(home, 'code');
    await fill(join(code, 'p/.turbo'), 25);
    const { items } = await new ProjectCachesScanner({ home, roots: [code], run: runner(null) }).scan();
    expect(items[0].flags).toEqual(['running']);
  });

  it('finds the project of a cache path', () => {
    expect(projectOf('/u/p/.angular/cache')).toBe('/u/p');
    expect(projectOf('/u/p/node_modules/.cache')).toBe('/u/p');
    expect(projectOf('/u/p/cache')).toBeNull();
  });
});

describe('build tools running', () => {
  it('picks dev servers, bundlers and test runners out of ps', () => {
    const ps = [
      '  10 /usr/local/bin/node /p/node_modules/.bin/ng serve',
      '  11 node /p/node_modules/next/dist/bin/next dev',
      '  12 /p/node_modules/@esbuild/darwin-arm64/bin/esbuild --service=0.25.0 --ping',
      '  13 /Applications/Slack.app/Contents/MacOS/Slack',
      '  14 node server.js',
    ].join('\n');
    expect(buildToolPids(ps)).toEqual([10, 11, 12]);
  });

  it('reads the folders lsof prints', () => {
    expect(lsofPaths('p10\nfcwd\nn/u/p\np11\nfcwd\nn/u/q\n')).toEqual(['/u/p', '/u/q']);
  });
});
