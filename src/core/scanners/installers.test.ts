import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appKeys, installerKey, InstallersScanner, matchesApp, mountedImages } from './installers.js';

describe('installer names', () => {
  const apps = ['Blender.app', 'LM Studio.app', 'BambuStudio.app', 'T3 Code (Beta).app', 'Warp.app', 'NoSQLBooster for MongoDB.app', 'Granola.app', 'MacleanFy.app', 'Android Studio.app'].map(appKeys);
  const match = (file: string) => matchesApp(installerKey(file), apps);

  it('matches installers of the apps that are there', () => {
    for (const file of [
      'blender-5.3.1-macos-arm64.dmg',
      'LM-Studio-0.4.7-4-arm64.dmg',
      'Bambu_Studio_mac-v02.09.02.65.dmg',
      'T3-Code-0.1.13-arm64.dmg',
      'Warp.dmg',
      'nosqlbooster4mongo-11.0.1-arm64.dmg',
      'Granola - AI Notepad.dmg',
      'MacleanFy-arm64.dmg',
      'android-studio-mac_arm.dmg',
    ]) {
      expect(match(file), file).toBe(true);
    }
  });

  it('leaves installers of other apps alone', () => {
    for (const file of ['Docker.dmg', 'googledrive.dmg', 'Zoom.pkg', 'v1.2.dmg', 'ab.dmg']) expect(match(file), file).toBe(false);
  });

  it('reads the mounted images out of hdiutil info', () => {
    const info = 'framework : 1\n================================================\nimage-path      : /Users/u/Downloads/Warp.dmg\nimage-alias     : x\n';
    expect(mountedImages(info)).toEqual(new Set(['/Users/u/Downloads/Warp.dmg']));
  });
});

describe('InstallersScanner', () => {
  let home: string;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'mfy-inst-'));
  });
  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it('lists installers of installed apps, flags the mounted one and keeps it on clean', async () => {
    const apps = join(home, 'Apps');
    await mkdir(join(apps, 'Warp.app'), { recursive: true });
    await mkdir(join(apps, 'Granola.app'), { recursive: true });
    await mkdir(join(home, 'Downloads'), { recursive: true });
    await mkdir(join(home, 'Desktop'), { recursive: true });
    const warp = join(home, 'Downloads/Warp.dmg');
    const granola = join(home, 'Desktop/Granola - AI Notepad.dmg');
    await writeFile(warp, Buffer.alloc(8192, 1));
    await writeFile(granola, Buffer.alloc(4096, 1));
    await writeFile(join(home, 'Downloads/Outro.dmg'), Buffer.alloc(4096, 1));

    const run = async () => `image-path      : ${warp}\n`;
    const scanner = new InstallersScanner({ home, applications: [apps], run });
    const { items } = await scanner.scan();
    expect(items.map((item) => [item.name, item.flags])).toEqual([
      ['Warp.dmg', ['running']],
      ['Granola - AI Notepad.dmg', undefined],
    ]);
    expect(items[1].detail).toBe('Granola - AI Notepad.dmg → Granola');

    const result = await scanner.clean(items);
    expect(result.cleanedItems).toBe(1);
    expect(result.errors).toEqual(['Skipped 1 mounted images']);
  });
});
