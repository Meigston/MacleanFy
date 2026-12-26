import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compareVersions, IdeVersionsScanner } from './ide-versions.js';

async function folder(path: string) {
  await mkdir(path, { recursive: true });
  await writeFile(join(path, 'data'), Buffer.alloc(4096, 1));
}

describe('IdeVersionsScanner', () => {
  let home: string;
  let apps: string;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'mfy-ide-'));
    apps = join(home, 'Apps');
  });
  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it('lists old versions and keeps the newest and the installed one', async () => {
    const lib = join(home, 'Library');
    for (const v of ['2024.3', '2025.1', '2025.3', '2026.1']) await folder(join(lib, 'Caches/JetBrains', `Rider${v}`));
    await folder(join(lib, 'Application Support/JetBrains/Rider2025.1'));
    await folder(join(lib, 'Logs/JetBrains/Rider2025.3'));
    await folder(join(lib, 'Caches/Google/AndroidStudio2024.3'));
    await folder(join(lib, 'Caches/Google/AndroidStudio2025.3.1'));
    // Pastas sem versão e o resto do Google ficam de fora.
    await folder(join(lib, 'Application Support/JetBrains/Toolbox'));
    await folder(join(lib, 'Caches/Google/Chrome2025.1'));
    // O Rider instalado ainda usa a 2025.3 (a 2026.1 veio de um EAP).
    await mkdir(join(apps, 'Rider.app/Contents/Resources'), { recursive: true });
    await writeFile(join(apps, 'Rider.app/Contents/Resources/product-info.json'), JSON.stringify({ dataDirectoryName: 'Rider2025.3' }));

    const { items } = await new IdeVersionsScanner({ home, applications: [apps] }).scan();
    const names = items.map((item) => item.path.slice(lib.length + 1)).sort();
    expect(names).toEqual([
      'Application Support/JetBrains/Rider2025.1',
      'Caches/Google/AndroidStudio2024.3',
      'Caches/JetBrains/Rider2024.3',
      'Caches/JetBrains/Rider2025.1',
    ]);
    expect(items.find((item) => item.path.endsWith('Support/JetBrains/Rider2025.1'))!.name).toBe('Rider 2025.1 · settings');
  });

  it('orders versions by number, not by text', () => {
    expect(['2025.10', '2025.2', '2025.3.1'].sort(compareVersions)).toEqual(['2025.2', '2025.3.1', '2025.10']);
  });
});
