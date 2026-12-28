import type { Stats } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { sizeOnDisk } from '../core/utils/fs';

/**
 * As cópias de si mesmo que o Chrome, e outros navegadores feitos do Chromium, deixa em
 * `/var/folders/<conta>/X/<bundle>.code_sign_clone`: uma por abertura, cada uma um clone do
 * APFS do app inteiro. No disco os arquivos iguais existem uma vez só, mas o `du` conta cada
 * cópia: 217 delas somavam 485 GB num Mac em que ocupavam menos de 2 GB. Por isso o `du` pula
 * essas pastas e elas são medidas aqui, com cada arquivo repetido contado uma vez.
 */
export const CLONE_MASK = '*.code_sign_clone';
const CLONE_FOLDER = /\.code_sign_clone$/;

/** Pastas abertas ao mesmo tempo numa medida. */
const WORKERS = 8;

/** Passa por todos os arquivos de uma árvore, sem seguir link; para assim que `alive` disser que não. */
async function eachFile(root: string, alive: () => boolean, visit: (path: string, stats: Stats) => void): Promise<void> {
  const pending = [root];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (!alive()) return;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        pending.push(path);
        continue;
      }
      const stats = await lstat(path).catch(() => null);
      if (stats) visit(path, stats);
    }
  };
  while (pending.length > 0 && alive()) await Promise.all(pending.splice(-WORKERS).map(walk));
}

/** As pastas de cópias da conta; nenhuma quando o navegador nunca as criou. */
export async function cloneFolders(varFolder: string): Promise<string[]> {
  const root = join(varFolder, 'X');
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isDirectory() && CLONE_FOLDER.test(entry.name)).map((entry) => join(root, entry.name));
}

/**
 * O que uma pasta de cópias ocupa além dos apps instalados. O clone guarda o caminho dentro do
 * app, o tamanho e a data do original: dois arquivos com os três iguais são o mesmo dado. O app
 * que segue instalado em `appFolders` já é contado lá, então o que é igual a ele não entra.
 */
export async function clonedBytes(folder: string, appFolders: readonly string[], alive: () => boolean = () => true): Promise<number> {
  const seen = new Set<string>();
  const keyOf = (app: string, path: string, stats: Stats) => `${relative(app, path)}\0${stats.size}\0${stats.mtimeMs}`;

  // <pasta>/code_sign_clone.AbC123/Google Chrome.app.bundle
  const copies: string[] = [];
  const names = new Set<string>();
  for (const copy of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    if (!copy.isDirectory()) continue;
    for (const app of await readdir(join(folder, copy.name), { withFileTypes: true }).catch(() => [])) {
      if (!app.isDirectory()) continue;
      copies.push(join(folder, copy.name, app.name));
      names.add(app.name.replace(/\.bundle$/, ''));
    }
  }

  for (const name of names) {
    for (const parent of appFolders) {
      const app = join(parent, name);
      await eachFile(app, alive, (path, stats) => seen.add(keyOf(app, path, stats)));
    }
  }

  let bytes = 0;
  for (const app of copies) {
    if (!alive()) break;
    await eachFile(app, alive, (path, stats) => {
      const key = keyOf(app, path, stats);
      if (seen.has(key)) return;
      seen.add(key);
      bytes += sizeOnDisk(stats);
    });
  }
  return bytes;
}

/** Soma o que o `du` pulou em cada pasta medida que contém `path`, para a conta das raízes continuar fechando. */
export function addSkipped(sizes: Map<string, number>, path: string, bytes: number): void {
  for (let dir = dirname(path); dir !== dirname(dir); dir = dirname(dir)) {
    const known = sizes.get(dir);
    if (known !== undefined) sizes.set(dir, known + bytes);
  }
}
