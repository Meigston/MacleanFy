import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { addSkipped, cloneFolders, clonedBytes } from './clones';

const BUILT = new Date('2026-12-01T10:00:00Z');

describe('browser copies', () => {
  let root: string;
  let clones: string;
  let apps: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'mfy-clones-'));
    clones = join(root, 'X', 'com.google.Chrome.code_sign_clone');
    apps = join(root, 'Applications');
    await mkdir(clones, { recursive: true });
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  async function put(path: string, bytes: number, when = BUILT) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, Buffer.alloc(bytes, 1));
    await utimes(path, when, when);
  }
  const inCopy = (copy: string, path: string) => join(clones, `code_sign_clone.${copy}`, 'Google Chrome.app.bundle', path);

  it('counts a file repeated across copies once', async () => {
    for (const copy of ['a', 'b', 'c']) await put(inCopy(copy, 'Contents/Versions/1/framework'), 40_000);
    expect(await clonedBytes(clones, [apps])).toBe(40_000);
  });

  it('tells versions apart by path, size or date', async () => {
    await put(inCopy('a', 'Contents/Versions/1/framework'), 40_000);
    await put(inCopy('b', 'Contents/Versions/2/framework'), 40_000);
    await put(inCopy('c', 'Contents/Versions/2/framework'), 50_000);
    await put(inCopy('d', 'Contents/Versions/2/framework'), 50_000, new Date('2026-12-09T10:00:00Z'));
    expect(await clonedBytes(clones, [apps])).toBe(180_000);
  });

  it('leaves out what the installed app already accounts for, wherever it is installed', async () => {
    const personal = join(root, 'home', 'Applications');
    await put(join(personal, 'Google Chrome.app', 'Contents/Versions/2/framework'), 50_000);
    await put(inCopy('a', 'Contents/Versions/2/framework'), 50_000);
    await put(inCopy('a', 'Contents/Versions/1/framework'), 40_000);
    expect(await clonedBytes(clones, [apps, personal])).toBe(40_000);
    expect(await clonedBytes(clones, [apps])).toBe(90_000);
  });

  it('never follows a link out of a copy', async () => {
    await put(join(root, 'elsewhere', 'big'), 900_000);
    await put(inCopy('a', 'Contents/file'), 10_000);
    await symlink(join(root, 'elsewhere'), inCopy('a', 'Contents/Current'));
    expect(await clonedBytes(clones, [apps])).toBeLessThan(20_000);
  });

  it('stops when the measure is cancelled', async () => {
    await put(inCopy('a', 'Contents/file'), 10_000);
    expect(await clonedBytes(clones, [apps], () => false)).toBe(0);
  });

  it('finds only the clone folders of the account, and none when there is no X', async () => {
    await mkdir(join(root, 'X', 'com.microsoft.edgemac.code_sign_clone'));
    await mkdir(join(root, 'X', 'com.apple.something'));
    await writeFile(join(root, 'X', 'file.code_sign_clone'), '');
    expect((await cloneFolders(root)).sort()).toEqual([clones, join(root, 'X', 'com.microsoft.edgemac.code_sign_clone')]);
    expect(await cloneFolders(join(root, 'nothing'))).toEqual([]);
  });

  it('adds what du skipped to every measured folder above it, and to no other', () => {
    const sizes = new Map([
      ['/data/private', 100],
      ['/data/private/var/folders/ab/cd', 40],
      ['/data/private/tmp', 10],
    ]);
    addSkipped(sizes, '/data/private/var/folders/ab/cd/X/com.google.Chrome.code_sign_clone', 7);
    expect([...sizes.values()]).toEqual([107, 47, 10]);
  });
});
