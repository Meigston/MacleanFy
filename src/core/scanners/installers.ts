import { lstat, readdir } from 'fs/promises';
import { homedir } from 'os';
import { join } from 'path';
import { BaseScanner } from './base-scanner.js';
import { CATEGORIES, type CleanableItem, type CleanResult, type ScanResult, type ScannerOptions } from '../types.js';
import { getSize, sizeOnDisk, type FreedFn } from '../utils/fs.js';
import { runCommand, type CommandRunner } from '../utils/process.js';

/**
 * Installers (.dmg, .pkg) left in Downloads and on the Desktop for apps that are already installed.
 * They did their job, and the app updates itself or comes from the web again. A disk image that is
 * mounted right now is flagged `running` and stays.
 */

const INSTALLER = /\.(dmg|pkg|mpkg)$/i;
/** Words that end the app name in an installer file name: versions, architectures, "installer". */
const STOP = new Set(['arm64', 'x64', 'x86', 'x8664', 'intel', 'universal', 'mac', 'macos', 'osx', 'darwin', 'aarch64', 'setup', 'installer', 'latest', 'apple', 'silicon']);

export interface InstallersDeps {
  home?: string;
  /** Folders with installed apps. */
  applications?: string[];
  run?: CommandRunner;
}

const key = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The app name an installer file carries: "LM-Studio-0.4.7-4-arm64.dmg" → "lmstudio". */
export function installerKey(file: string): string {
  const words: string[] = [];
  for (const word of file.replace(INSTALLER, '').split(/[-_.\s]+/)) {
    if (/^v?\d/i.test(word) || STOP.has(key(word))) break;
    words.push(word);
  }
  return key(words.join(''));
}

/** How an installed app is matched: its whole name ("T3 Code (Beta)" → "t3code") and its first word. */
export function appKeys(appName: string): { whole: string; first: string } {
  const base = appName.replace(/\.app$/, '').replace(/\s*\(.*?\)/g, '').trim();
  return { whole: key(base), first: key(base.split(/\s+/)[0] ?? '') };
}

/**
 * The installer belongs to one of the apps. A short name has to match whole; a longer one may
 * carry extra words ("Granola - AI Notepad" for Granola) or be the start of the app name.
 */
export function matchesApp(installer: string, apps: Array<{ whole: string; first: string }>): boolean {
  if (installer.length < 3) return false;
  return apps.some(
    ({ whole, first }) =>
      installer === whole ||
      (whole.length >= 5 && installer.startsWith(whole)) ||
      (installer.length >= 5 && whole.startsWith(installer)) ||
      (first.length >= 8 && installer.startsWith(first))
  );
}

/** Image paths in `hdiutil info`. */
export function mountedImages(info: string): Set<string> {
  return new Set([...info.matchAll(/^image-path\s*:\s*(.+)$/gm)].map((match) => match[1].trim()));
}

export class InstallersScanner extends BaseScanner {
  category = CATEGORIES['installers'];

  constructor(private readonly deps: InstallersDeps = {}) {
    super();
  }

  private async mounted(): Promise<Set<string> | null> {
    const info = await (this.deps.run ?? runCommand)('/usr/bin/hdiutil', ['info']);
    return info === null ? null : mountedImages(info);
  }

  async scan(_options?: ScannerOptions): Promise<ScanResult> {
    const home = this.deps.home ?? homedir();
    const applications = this.deps.applications ?? ['/Applications', join(home, 'Applications'), '/Applications/Utilities'];
    const apps: Array<{ whole: string; first: string; name: string }> = [];
    for (const folder of applications) {
      for (const entry of await readdir(folder).catch(() => [])) {
        if (entry.endsWith('.app')) apps.push({ ...appKeys(entry), name: entry.replace(/\.app$/, '') });
      }
    }
    const mounted = await this.mounted();

    const items: CleanableItem[] = [];
    for (const folder of [join(home, 'Downloads'), join(home, 'Desktop')]) {
      for (const entry of await readdir(folder).catch(() => [])) {
        if (!INSTALLER.test(entry)) continue;
        const installer = installerKey(entry);
        const app = apps.find((candidate) => matchesApp(installer, [candidate]));
        if (!app) continue;
        const path = join(folder, entry);
        const stats = await lstat(path).catch(() => null);
        if (!stats || stats.isSymbolicLink()) continue;
        items.push({
          path,
          size: stats.isDirectory() ? await getSize(path) : sizeOnDisk(stats),
          name: entry,
          detail: `${entry} → ${app.name}`,
          isDirectory: stats.isDirectory(),
          modifiedAt: stats.mtime,
          ...(mounted === null || mounted.has(path) ? { flags: ['running' as const] } : {}),
        });
      }
    }
    items.sort((a, b) => b.size - a.size);
    return this.createResult(items);
  }

  async clean(items: CleanableItem[], dryRun = false, onFreed?: FreedFn): Promise<CleanResult> {
    const mounted = dryRun ? new Set<string>() : await this.mounted();
    const idle = items.filter((item) => mounted !== null && !mounted.has(item.path));
    const result = await super.clean(idle, dryRun, onFreed);
    if (idle.length < items.length) result.errors.push(`Skipped ${items.length - idle.length} mounted images`);
    return result;
  }
}
