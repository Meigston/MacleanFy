import { lstat, readdir, readFile } from 'fs/promises';
import { homedir } from 'os';
import { join } from 'path';
import { BaseScanner } from './base-scanner.js';
import { CATEGORIES, type CleanableItem, type ScanResult, type ScannerOptions } from '../types.js';
import { getSize } from '../utils/fs.js';

/**
 * What old versions of JetBrains IDEs and Android Studio leave behind.
 *
 * Each release gets its own folders (`Rider2025.1` in Caches, Logs and Application Support), and
 * an update never removes the previous ones: a Mac that followed Rider for two years carried six
 * old copies, 18 GB in all. The newest version of each product stays, and so does any version an
 * installed app still uses (`dataDirectoryName` in its product-info.json), even when an EAP made a
 * newer folder.
 */

const KINDS = ['Caches', 'Logs', 'Application Support'] as const;
type Kind = (typeof KINDS)[number];

/** `Rider2025.1`, `IntelliJIdea2024.3`, `AndroidStudio2025.3.1`. */
const VERSIONED = /^([A-Za-z][A-Za-z-]*?)(\d{4}\.\d+(?:\.\d+)?)$/;

export interface IdeVersionsDeps {
  home?: string;
  /** Folders with installed apps. */
  applications?: string[];
}

interface VersionDir {
  product: string;
  version: string;
  name: string;
  path: string;
  kind: Kind;
}

export function compareVersions(a: string, b: string): number {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** The data folder names installed IDEs use, from each app's product-info.json. */
export async function installedDataDirs(applications: string[]): Promise<Set<string>> {
  const names = new Set<string>();
  for (const folder of applications) {
    for (const entry of await readdir(folder).catch(() => [])) {
      if (!entry.endsWith('.app')) continue;
      try {
        const info = JSON.parse(await readFile(join(folder, entry, 'Contents/Resources/product-info.json'), 'utf-8')) as { dataDirectoryName?: unknown };
        if (typeof info.dataDirectoryName === 'string') names.add(info.dataDirectoryName);
      } catch {
        // not an IntelliJ-based app
      }
    }
  }
  return names;
}

const KIND_LABEL: Record<Kind, string> = { Caches: 'cache', Logs: 'logs', 'Application Support': 'settings' };

export class IdeVersionsScanner extends BaseScanner {
  category = CATEGORIES['ide-versions'];

  constructor(private readonly deps: IdeVersionsDeps = {}) {
    super();
  }

  async scan(_options?: ScannerOptions): Promise<ScanResult> {
    const home = this.deps.home ?? homedir();
    const applications = this.deps.applications ?? ['/Applications', join(home, 'Applications')];
    const keep = await installedDataDirs(applications);

    const byProduct = new Map<string, VersionDir[]>();
    for (const vendor of ['JetBrains', 'Google']) {
      for (const kind of KINDS) {
        const base = join(home, 'Library', kind, vendor);
        for (const name of await readdir(base).catch(() => [])) {
          const match = VERSIONED.exec(name);
          // Under Google only Android Studio is an IDE; Chrome and the rest live there too.
          if (!match || (vendor === 'Google' && !match[1].startsWith('AndroidStudio'))) continue;
          const path = join(base, name);
          if (!(await lstat(path).catch(() => null))?.isDirectory()) continue;
          const dirs = byProduct.get(match[1]) ?? [];
          dirs.push({ product: match[1], version: match[2], name, path, kind });
          byProduct.set(match[1], dirs);
        }
      }
    }

    const items: CleanableItem[] = [];
    for (const [product, dirs] of byProduct) {
      const newest = dirs.map((dir) => dir.version).sort(compareVersions).at(-1)!;
      for (const dir of dirs) {
        if (dir.version === newest || keep.has(dir.name)) continue;
        const size = await getSize(dir.path);
        if (size <= 0) continue;
        const stats = await lstat(dir.path).catch(() => null);
        items.push({
          path: dir.path,
          size,
          name: `${product} ${dir.version} · ${KIND_LABEL[dir.kind]}`,
          detail: `${product} ${dir.version} · ${KIND_LABEL[dir.kind]} (keeps ${newest})`,
          isDirectory: true,
          ...(stats ? { modifiedAt: stats.mtime } : {}),
        });
      }
    }
    items.sort((a, b) => b.size - a.size);
    return this.createResult(items);
  }
}
