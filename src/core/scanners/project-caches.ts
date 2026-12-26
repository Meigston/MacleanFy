import { lstat, readdir, realpath } from 'fs/promises';
import { homedir } from 'os';
import { basename, join } from 'path';
import { BaseScanner } from './base-scanner.js';
import { CATEGORIES, type CleanableItem, type CleanResult, type ScanResult, type ScannerOptions } from '../types.js';
import { getSize, type FreedFn } from '../utils/fs.js';
import { buildToolFolders, runCommand, type CommandRunner } from '../utils/process.js';

/**
 * Build caches inside projects: `.angular/cache`, `.next/cache`, `.nx/cache` and friends.
 *
 * They grow without bound. The Angular CLI keys its webpack cache by a hash of the build options,
 * so every variation of `ng build`/`ng test` adds a 0.6–0.9 GB copy and none is ever removed; with
 * one worktree per agent task, a single checkout reached 42 GB in five days. Deleting one only
 * makes the next build slower.
 *
 * A project with a dev server, bundler or test runner working in it right now is listed but
 * flagged `running`, and `clean` checks again before touching it.
 */

/** Relative to the project root. Each one is rebuilt by its tool on the next run. */
export const PROJECT_CACHES = [
  '.angular/cache',
  '.next/cache',
  '.nx/cache',
  '.turbo',
  '.parcel-cache',
  'node_modules/.cache',
  'node_modules/.vite',
] as const;

/** Where people keep code. Missing ones are skipped; the same folder under two names counts once. */
export const CODE_ROOTS = [
  'Documents',
  'Developer',
  'Projects',
  'Projetos',
  'projects',
  'code',
  'Code',
  'src',
  'repos',
  'workspace',
  'dev',
  'git',
  'GitHub',
];

const MAX_DEPTH = 6;
/** Smaller caches are noise next to the ones this category exists for. */
const MIN_SIZE = 20 * 1024 * 1024;
/** Never walked into: dependency trees, git internals, app data. */
const SKIP = new Set(['node_modules', '.git', 'Library', 'Pods', 'DerivedData', '.build', 'build', 'dist', 'out', 'bin', 'obj']);
/** Hidden folders that hold checkouts: agent worktrees. */
const HIDDEN_CHECKOUTS = new Set(['.worktrees', '.claude']);

export interface ProjectCachesDeps {
  home?: string;
  /** Absolute folders to search. Defaults to CODE_ROOTS under the home folder. */
  roots?: string[];
  run?: CommandRunner;
}

/** The project a cache belongs to, from the cache path. */
export function projectOf(cachePath: string): string | null {
  for (const rel of PROJECT_CACHES) {
    if (cachePath.endsWith('/' + rel)) return cachePath.slice(0, -rel.length - 1);
  }
  return null;
}

const inside = (child: string, parent: string) => child === parent || child.startsWith(parent + '/');

export class ProjectCachesScanner extends BaseScanner {
  category = CATEGORIES['project-caches'];

  constructor(private readonly deps: ProjectCachesDeps = {}) {
    super();
  }

  async scan(_options?: ScannerOptions): Promise<ScanResult> {
    const home = this.deps.home ?? homedir();
    const roots = this.deps.roots ?? CODE_ROOTS.map((name) => join(home, name));
    const busy = await buildToolFolders(this.deps.run ?? runCommand);

    const seen = new Set<string>();
    const found: string[] = [];
    for (const root of roots) {
      const real = await realpath(root).catch(() => null);
      if (!real || seen.has(real)) continue;
      seen.add(real);
      await this.walk(root, 0, found);
    }

    const items: CleanableItem[] = [];
    for (const path of found) {
      const size = await getSize(path);
      if (size < MIN_SIZE) continue;
      const project = projectOf(path)!;
      const stats = await lstat(path).catch(() => null);
      const running = busy === null || busy.some((folder) => inside(folder, project));
      items.push({
        path,
        size,
        name: `${basename(project)} · ${path.slice(project.length + 1)}`,
        detail: project.startsWith(home + '/') ? '~' + project.slice(home.length) : project,
        isDirectory: true,
        ...(stats ? { modifiedAt: stats.mtime } : {}),
        ...(running ? { flags: ['running' as const] } : {}),
      });
    }
    items.sort((a, b) => b.size - a.size);
    return this.createResult(items);
  }

  private async walk(dir: string, depth: number, found: string[]): Promise<void> {
    for (const rel of PROJECT_CACHES) {
      const path = join(dir, rel);
      const stats = await lstat(path).catch(() => null);
      if (stats?.isDirectory()) found.push(path);
    }
    if (depth >= MAX_DEPTH) return;

    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory() || SKIP.has(entry.name)) continue;
      if (entry.name.startsWith('.') && !HIDDEN_CHECKOUTS.has(entry.name)) continue;
      const path = entry.name === '.claude' ? join(dir, entry.name, 'worktrees') : join(dir, entry.name);
      await this.walk(path, depth + 1, found);
    }
  }

  async clean(items: CleanableItem[], dryRun = false, onFreed?: FreedFn): Promise<CleanResult> {
    // A build that started after the scan writes into the cache while it goes: those stay.
    const busy = dryRun ? [] : await buildToolFolders(this.deps.run ?? runCommand);
    const idle = items.filter((item) => {
      const project = projectOf(item.path);
      return project !== null && busy !== null && !busy.some((folder) => inside(folder, project));
    });
    const result = await super.clean(idle, dryRun, onFreed);
    const skipped = items.length - idle.length;
    if (skipped > 0) result.errors.push(`Skipped ${skipped} items in use`);
    return result;
  }
}
