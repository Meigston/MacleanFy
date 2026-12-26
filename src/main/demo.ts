import { app, ipcMain, nativeImage, type WebContents } from 'electron';
import type { CategoryId, ItemFlag } from '../core/types';
import {
  CHANNELS,
  MEMORY_BLOCK_ORDER,
  type AiItemDTO,
  type AiRemoveResultDTO,
  type AiScanDTO,
  type CleanSelection,
  type DiskFolderDTO,
  type EndResultDTO,
  type History,
  type InstalledAppDTO,
  type ItemDTO,
  type LoginAppDTO,
  type LoginAppsDTO,
  type MemoryBlock,
  type MemoryGroupDTO,
  type MemoryProcessDTO,
  type MemoryReportDTO,
  type PerformanceSample,
  type ScanResultDTO,
  type StartupItemDTO,
  type SystemInfo,
} from '../shared/api';
import { COLLECTORS } from './ai/collectors';
import { isEndRequest } from './perf/processes';
import { isToggleable } from './startup';
import { getSystemInfo } from './system';
import type { ApfsContainer } from './volume';
import {
  DATA_ROOT,
  DEFAULT_FIRMLINKS,
  assemble,
  carveHome,
  classifyOutside,
  outsideCarves,
  outsideOperands,
  userVarFolder,
  visiblePath,
  wholeOptions,
  type OutsideMeasure,
} from './whole-disk';

/**
 * Ferramenta de desenvolvimento: `MACLEANFY_DEMO=1` troca o disco, os apps e o
 * Mac de quem roda por dados de demonstração, para gravar o vídeo e fotografar
 * as telas sem mostrar nada de ninguém. Nada é apagado nem encerrado: limpar,
 * desinstalar, mandar para a Lixeira e encerrar apps só mexem nestes dados.
 * Nunca vale no app empacotado.
 */

const GB = 1000 ** 3;
const MB = 1000 ** 2;
const KB = 1000;
const GIB = 1024 ** 3;
const HOME = '/Users/ana';
const DAY = 24 * 60 * 60 * 1000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Lang = 'pt' | 'en';
/** Os nomes que a conta de demonstração deu às próprias coisas, nos dois idiomas. */
const L = (pt: string, en: string) => ({ pt, en });

// ---------------------------------------------------------------------------
// Limpeza
// ---------------------------------------------------------------------------

type Fixture = [name: string, path: string, size: number, isDirectory?: boolean];

function items(fixtures: Fixture[]): ItemDTO[] {
  return fixtures.map(([name, path, size, isDirectory = true]) => ({
    name,
    path: path.startsWith('~') ? HOME + path.slice(1) : path,
    size: Math.round(size),
    isDirectory,
    modifiedAt: Date.now() - 40 * DAY,
  }));
}

/** Muitos itens pequenos com nomes parecidos (temporários, traduções, anexos). */
function many(count: number, total: number, make: (i: number) => [string, string]): Fixture[] {
  // Um decaimento suave: os primeiros pesam mais, como numa pasta de verdade.
  const weights = Array.from({ length: count }, (_, i) => 1 / (1 + i * 0.35));
  const sum = weights.reduce((s, w) => s + w, 0);
  return weights.map((w, i) => [...make(i), (w / sum) * total, false] as Fixture);
}

const LANGS = ['de', 'fr', 'it', 'ja', 'ko', 'zh_CN', 'zh_TW', 'ru', 'nl', 'sv', 'da', 'fi', 'nb', 'pl', 'tr', 'cs', 'hu', 'el', 'he', 'ar', 'th', 'uk', 'ro', 'sk', 'hr', 'ca', 'vi', 'id', 'ms', 'hi'];
const LANG_APPS = ['Google Chrome', 'Slack', 'Spotify', 'zoom.us', 'Docker', 'Visual Studio Code', 'Postman', 'GIMP', 'Android Studio', 'Parallels Desktop', 'UTM', 'WhatsApp', 'Microsoft Word', 'Microsoft Excel', 'Microsoft PowerPoint', 'LM Studio', 'Warp', 'Rider', 'DataGrip', 'Keynote', 'Pages', 'Numbers', 'OneDrive', 'Xnip', 'Rectangle', 'Notepad++', 'DBeaver', 'MongoDB Compass', 'Granola', 'Capsule', 'AltTab', 'Flycut', 'MQTT Explorer', 'Porting Kit', 'QuickDrop', 'Tunnelblick', 'WireGuard', 'LICEcap', 'AnyDesk', 'BambuStudio', 'Dropzone 4'];

function scanFixtures(lang: Lang): Record<CategoryId, ItemDTO[]> {
  const t = (x: { pt: string; en: string }) => x[lang];
  return {
    'system-cache': items([
      ['com.spotify.client', '~/Library/Caches/com.spotify.client', 2.34 * GB],
      ['com.docker.docker', '~/Library/Caches/com.docker.docker', 1.92 * GB],
      ['JetBrains', '~/Library/Caches/JetBrains', 1.61 * GB],
      ['com.tinyspeck.slackmacgap', '~/Library/Caches/com.tinyspeck.slackmacgap', 1.12 * GB],
      ['com.microsoft.VSCode.ShipIt', '~/Library/Caches/com.microsoft.VSCode.ShipIt', 0.81 * GB],
      ['us.zoom.xos', '~/Library/Caches/us.zoom.xos', 0.94 * GB],
      ['com.postmanlabs.mac', '~/Library/Caches/com.postmanlabs.mac', 0.52 * GB],
      ['com.microsoft.Word', '~/Library/Caches/com.microsoft.Word', 0.47 * GB],
      ['org.gimp.gimp-2.10', '~/Library/Caches/org.gimp.gimp-2.10', 0.38 * GB],
      ['com.parallels.desktop.console', '~/Library/Caches/com.parallels.desktop.console', 0.33 * GB],
      ['ai.lmstudio', '~/Library/Caches/ai.lmstudio', 0.29 * GB],
      ...many(35, 0.87 * GB, (i) => [`com.app.cache-${i + 1}`, `~/Library/Caches/com.app.cache-${i + 1}`]),
    ]),
    'system-logs': items([
      ['DiagnosticReports', '~/Library/Logs/DiagnosticReports', 0.42 * GB],
      ['Docker Desktop', '~/Library/Logs/Docker Desktop', 0.31 * GB],
      ['zoom.us', '~/Library/Logs/zoom.us', 0.18 * GB],
      ['JetBrains', '~/Library/Logs/JetBrains', 0.14 * GB],
      ...many(34, 0.25 * GB, (i) => [`log-${i + 1}.log`, `~/Library/Logs/app-${i + 1}.log`]),
    ]),
    'temp-files': items(
      many(127, 2.41 * GB, (i) => [`TemporaryItems-${(i * 7919).toString(36)}`, `/private/var/folders/x1/tmp${(i * 104729).toString(36)}`])
    ),
    trash: items([
      [t(L('Gravação da reunião.mov', 'Meeting recording.mov')), '~/.Trash/Meeting.mov', 2.3 * GB, false],
      ['Xcode_25.xip', '~/.Trash/Xcode_25.xip', 1.9 * GB, false],
      ...many(212, 1.4 * GB, (i) => [`IMG_${4120 + i}.HEIC`, `~/.Trash/IMG_${4120 + i}.HEIC`]),
    ]),
    downloads: items([
      ['Xcode_26.xip', '~/Downloads/Xcode_26.xip', 3.6 * GB, false],
      ['ubuntu-24.04-desktop-arm64.iso', '~/Downloads/ubuntu-24.04-desktop-arm64.iso', 2.9 * GB, false],
      ['Docker.dmg', '~/Downloads/Docker.dmg', 0.62 * GB, false],
      ['android-studio-mac_arm.dmg', '~/Downloads/android-studio-mac_arm.dmg', 1.1 * GB, false],
      ...many(19, 0.68 * GB, (i) => [`arquivo-${i + 1}.zip`, `~/Downloads/arquivo-${i + 1}.zip`]),
    ]),
    'browser-cache': items([
      ['Google Chrome', '~/Library/Caches/Google/Chrome', 2.12 * GB],
      ['Safari', '~/Library/Caches/com.apple.Safari', 0.94 * GB],
      ['Firefox', '~/Library/Caches/Firefox', 0.61 * GB],
      ['Brave', '~/Library/Caches/BraveSoftware', 0.23 * GB],
    ]),
    'dev-cache': items([
      ['Xcode DerivedData', '~/Library/Developer/Xcode/DerivedData', 4.3 * GB],
      ['Gradle', '~/.gradle/caches', 2.1 * GB],
      ['npm', '~/.npm/_cacache', 1.2 * GB],
      ['pnpm', '~/Library/pnpm/store', 0.91 * GB],
      ['CocoaPods', '~/Library/Caches/CocoaPods', 0.62 * GB],
      ['pip', '~/Library/Caches/pip', 0.31 * GB],
      ['Yarn', '~/Library/Caches/Yarn', 0.26 * GB],
    ]),
    homebrew: items(
      many(31, 2.78 * GB, (i) => [`${['node', 'python@3.14', 'openjdk', 'ffmpeg', 'postgresql@17', 'gradle', 'cmake', 'llvm'][i % 8]}--bottle-${i + 1}`, `~/Library/Caches/Homebrew/downloads/bottle-${i + 1}`])
    ),
    docker: items([
      ['Docker Images', 'docker:images', 4.1 * GB, false],
      ['Docker Build Cache', 'docker:build-cache', 2.1 * GB, false],
    ]),
    'ios-backups': items([
      ['iOS Backup: 00008110...', '~/Library/Application Support/MobileSync/Backup/00008110-001A', 21.3 * GB],
    ]),
    'mail-attachments': items(
      many(340, 1.62 * GB, (i) => [`${t(L('anexo', 'attachment'))}-${i + 1}.pdf`, `~/Library/Containers/com.apple.mail/Data/Library/Mail Downloads/${i + 1}.pdf`])
    ),
    'language-files': items(
      many(1240, 1.94 * GB, (i) => {
        const appName = LANG_APPS[i % LANG_APPS.length];
        const code = LANGS[Math.floor(i / LANG_APPS.length) % LANGS.length];
        return [`${code}.lproj`, `/Applications/${appName}.app/Contents/Resources/${code}.lproj`];
      })
    ),
    'large-files': items([
      [t(L('Patagônia 2026 bruto.mov', 'Patagonia 2026 raw.mov')), '~/Movies/Patagonia/raw.mov', 8.4 * GB, false],
      ['Windows 11 ARM.pvm', '~/Parallels/Windows 11 ARM.pvm', 6.2 * GB],
      ['ubuntu-24.04-desktop-arm64.iso', '~/Downloads/ubuntu-24.04-desktop-arm64.iso', 2.9 * GB, false],
      ['qwen3-14b-q4.gguf', '~/.lmstudio/models/qwen3-14b-q4.gguf', 0.9 * GB, false],
    ]),
    'node-modules': items([
      ['loja-online', '~/Projetos/loja-online/node_modules', 2.4 * GB],
      ['app-financas', '~/Projetos/app-financas/node_modules', 1.9 * GB],
      ['api-pagamentos', '~/Projetos/api-pagamentos/node_modules', 1.3 * GB],
      ['site-portfolio', '~/Projetos/site-portfolio/node_modules', 0.92 * GB],
      ['landing-evento', '~/Projetos/landing-evento/node_modules', 0.88 * GB],
    ]),
    duplicates: items(
      many(58, 3.2 * GB, (i) => [`IMG_${2040 + i} (1).jpg`, `~/Pictures/${t(L('Exportadas', 'Exports'))}/IMG_${2040 + i} (1).jpg`])
    ),
    'launch-agents': items([
      ['com.skype.skype.shareagent.plist → Skype.app (missing)', '~/Library/LaunchAgents/com.skype.skype.shareagent.plist', 0.8 * KB, false],
      ['com.evernote.EvernoteHelper.plist → Evernote.app (missing)', '~/Library/LaunchAgents/com.evernote.EvernoteHelper.plist', 0.7 * KB, false],
    ]),
    'app-leftovers': items([
      ['Evernote', '~/Library/Application Support/com.evernote.Evernote', 1.92 * GB],
      ['Skype', '~/Library/Application Support/Skype', 1.24 * GB],
      ['Adobe Premiere Pro', '~/Library/Caches/com.adobe.PremierePro', 0.86 * GB],
      ['Figma', '~/Library/Application Support/Figma', 0.41 * GB],
      ['Notion', '~/Library/Application Support/Notion', 0.18 * GB],
    ]),
    simulators: devices([
      ['iPhone 17 Pro', 'iOS 26.2', 'A3F1C2D4-7B21-4C8E-9F10-2D6E8B4A1C01', 3.4 * GB, 2],
      ['iPad Air 13-inch (M3)', 'iOS 26.2', 'B7E2D9A1-3C44-4F0B-8A21-6E9D2F7C3B02', 2.6 * GB, 18],
      ['iPhone 16', 'iOS 18.6', 'C9D4E1F2-5A66-4B3C-9D42-8F1A3E5B6C03', 2.2 * GB, 210, ['unavailable']],
      ['iPhone SE (3rd generation)', 'iOS 18.6', 'D1E5F2A3-6B77-4C4D-8E53-9A2B4F6C7D04', 1.3 * GB, 240, ['unavailable']],
      [t(L('iPhone de testes', 'Test iPhone')), 'iPhone 17 · iOS 26.2', 'E2F6A3B4-7C88-4D5E-9F64-1B3C5A7D8E05', 0.9 * GB, 95],
      ['Pixel 9 API 35', 'Android 15 · API 35 · Google Play', '~/.android/avd/Pixel_9_API_35.avd', 6.8 * GB, 0, ['running']],
      ['Pixel 7 API 33', 'Android 13 · API 33 · Google APIs', '~/.android/avd/Pixel_7_API_33.avd', 4.1 * GB, 160, ['unavailable']],
      ['Pixel Tablet API 34', 'Android 14 · API 34 · Google Play', '~/.android/avd/Pixel_Tablet_API_34.avd', 3.7 * GB, 41],
    ]),
    'project-caches': items([
      ['loja-online · .angular/cache', '~/Projetos/loja-online/.angular/cache', 6.8 * GB],
      ['loja-online-checkout · .angular/cache', '~/Projetos/loja-online/.worktrees/checkout/.angular/cache', 4.2 * GB],
      ['app-financas · .next/cache', '~/Projetos/app-financas/.next/cache', 1.4 * GB],
      ['api-pagamentos · .nx/cache', '~/Projetos/api-pagamentos/.nx/cache', 0.62 * GB],
      ['site-portfolio · node_modules/.vite', '~/Projetos/site-portfolio/node_modules/.vite', 0.18 * GB],
    ]),
    'ide-versions': items([
      ['IntelliJIdea 2025.2 · cache', '~/Library/Caches/JetBrains/IntelliJIdea2025.2', 3.1 * GB],
      ['IntelliJIdea 2025.1 · cache', '~/Library/Caches/JetBrains/IntelliJIdea2025.1', 2.6 * GB],
      ['AndroidStudio 2024.3 · cache', '~/Library/Caches/Google/AndroidStudio2024.3', 1.9 * GB],
      ['IntelliJIdea 2025.1 · settings', '~/Library/Application Support/JetBrains/IntelliJIdea2025.1', 0.44 * GB],
    ]),
    installers: items([
      ['android-studio-mac_arm.dmg', '~/Downloads/android-studio-mac_arm.dmg', 1.1 * GB, false],
      ['Docker.dmg', '~/Downloads/Docker.dmg', 0.62 * GB, false],
      ['LM-Studio-0.4.7-arm64.dmg', '~/Downloads/LM-Studio-0.4.7-arm64.dmg', 0.51 * GB, false],
    ]),
  };
}

type DeviceFixture = [name: string, detail: string, where: string, size: number, usedDaysAgo: number, flags?: ItemFlag[]];

/** Aparelhos virtuais: o UDID vira a pasta do simulador; o resto já é o caminho do AVD. */
function devices(fixtures: DeviceFixture[]): ItemDTO[] {
  return fixtures.map(([name, detail, where, size, days, flags]) => {
    const path = where.startsWith('~')
      ? HOME + where.slice(1)
      : `${HOME}/Library/Developer/CoreSimulator/Devices/${where}`;
    const usedAt = Date.now() - days * DAY - 3 * 60 * 60 * 1000;
    return { name, path, size: Math.round(size), isDirectory: true, modifiedAt: usedAt, detail, usedAt, ...(flags ? { flags } : {}) };
  });
}

// ---------------------------------------------------------------------------
// Desinstalador
// ---------------------------------------------------------------------------

interface DemoApp {
  name: string;
  /** Onde o ícone de verdade está, se o app existir neste Mac. */
  bundle: string;
  size: number;
  related: Array<[path: string, size: number, personal?: boolean]>;
  system?: Array<[path: string, size: number]>;
}

const APPS: DemoApp[] = [
  {
    name: 'Android Studio',
    bundle: '/Applications/Android Studio.app',
    size: 3.92 * GB,
    related: [
      ['~/Library/Application Support/Google/AndroidStudio2026.1', 2.1 * GB, true],
      ['~/Library/Caches/Google/AndroidStudio2026.1', 1.6 * GB],
      ['~/Library/Logs/Google/AndroidStudio2026.1', 0.12 * GB],
    ],
  },
  {
    name: 'Docker',
    bundle: '/Applications/Docker.app',
    size: 2.14 * GB,
    related: [
      ['~/Library/Containers/com.docker.docker', 6.8 * GB, true],
      ['~/Library/Caches/com.docker.docker', 1.92 * GB],
      ['~/Library/Group Containers/group.com.docker', 0.21 * GB, true],
      ['~/Library/Preferences/com.docker.docker.plist', 4 * KB, true],
    ],
    system: [
      ['/Library/LaunchDaemons/com.docker.vmnetd.plist', 1.2 * KB],
      ['/Library/PrivilegedHelperTools/com.docker.vmnetd', 2.6 * MB],
    ],
  },
  {
    name: 'Parallels Desktop',
    bundle: '/Applications/Parallels Desktop.app',
    size: 1.21 * GB,
    related: [
      ['~/Library/Caches/com.parallels.desktop.console', 0.33 * GB],
      ['~/Library/Preferences/com.parallels.desktop.console.plist', 12 * KB, true],
    ],
    system: [['/Library/LaunchDaemons/com.parallels.desktop.launchdaemon.plist', 1.1 * KB]],
  },
  {
    name: 'Spotify',
    bundle: '/Applications/Spotify.app',
    size: 0.41 * GB,
    related: [
      ['~/Library/Caches/com.spotify.client', 2.34 * GB],
      ['~/Library/Application Support/Spotify', 0.36 * GB, true],
      ['~/Library/Preferences/com.spotify.client.plist', 6 * KB, true],
      ['~/Library/Saved Application State/com.spotify.client.savedState', 0.2 * MB],
    ],
  },
  {
    name: 'Slack',
    bundle: '/Applications/Slack.app',
    size: 0.52 * GB,
    related: [
      ['~/Library/Containers/com.tinyspeck.slackmacgap', 1.38 * GB, true],
      ['~/Library/Caches/com.tinyspeck.slackmacgap', 1.12 * GB],
    ],
  },
  {
    name: 'zoom.us',
    bundle: '/Applications/zoom.us.app',
    size: 0.31 * GB,
    related: [
      ['~/Library/Application Support/zoom.us', 1.86 * GB, true],
      ['~/Library/Caches/us.zoom.xos', 0.94 * GB],
      ['~/Library/Logs/zoom.us', 0.18 * GB],
      ['~/Library/Preferences/us.zoom.xos.plist', 8 * KB, true],
      ['~/Library/HTTPStorages/us.zoom.xos', 1.4 * MB],
      ['~/Library/Saved Application State/us.zoom.xos.savedState', 0.1 * MB],
    ],
    system: [
      ['/Library/LaunchDaemons/us.zoom.ZoomDaemon.plist', 1.3 * KB],
      ['/Library/PrivilegedHelperTools/us.zoom.ZoomDaemon', 3.8 * MB],
    ],
  },
  {
    name: 'Google Chrome',
    bundle: '/Applications/Google Chrome.app',
    size: 1.34 * GB,
    related: [
      ['~/Library/Application Support/Google/Chrome', 1.9 * GB, true],
      ['~/Library/Caches/Google/Chrome', 2.12 * GB],
    ],
    system: [['/Library/LaunchAgents/com.google.keystone.agent.plist', 0.9 * KB]],
  },
  {
    name: 'Visual Studio Code',
    bundle: '/Applications/Visual Studio Code.app',
    size: 0.64 * GB,
    related: [
      ['~/Library/Application Support/Code', 0.88 * GB, true],
      ['~/Library/Caches/com.microsoft.VSCode.ShipIt', 0.81 * GB],
    ],
  },
  {
    name: 'Postman',
    bundle: '/Applications/Postman.app',
    size: 0.48 * GB,
    related: [
      ['~/Library/Application Support/Postman', 0.31 * GB, true],
      ['~/Library/Caches/com.postmanlabs.mac', 0.52 * GB],
    ],
  },
  {
    name: 'GIMP',
    bundle: '/Applications/GIMP.app',
    size: 0.92 * GB,
    related: [
      ['~/Library/Application Support/GIMP', 42 * MB, true],
      ['~/Library/Caches/org.gimp.gimp-2.10', 0.38 * GB],
    ],
  },
  {
    name: 'UTM',
    bundle: '/Applications/UTM.app',
    size: 0.35 * GB,
    related: [['~/Library/Containers/com.utmapp.UTM', 0.12 * GB, true]],
  },
  {
    name: 'WhatsApp',
    bundle: '/Applications/WhatsApp.app',
    size: 0.28 * GB,
    related: [['~/Library/Group Containers/group.net.whatsapp.WhatsApp.shared', 0.94 * GB, true]],
  },
  {
    name: 'Warp',
    bundle: '/Applications/Warp.app',
    size: 0.21 * GB,
    related: [['~/Library/Application Support/dev.warp.Warp-Stable', 64 * MB, true]],
  },
  {
    name: 'LM Studio',
    bundle: '/Applications/LM Studio.app',
    size: 0.58 * GB,
    related: [
      ['~/Library/Application Support/LM Studio', 0.22 * GB, true],
      ['~/Library/Caches/ai.lmstudio', 0.29 * GB],
    ],
  },
];

const APP_ICON_SIZE = { width: 76, height: 76 };

async function appsFixture(removed: Set<string>): Promise<InstalledAppDTO[]> {
  const list = APPS.filter((info) => !removed.has(info.bundle));
  const apps = await Promise.all(
    list.map(async (info) => {
      const related = info.related.map(([path, size, personal = false]) => ({
        path: path.replace(/^~/, HOME),
        size: Math.round(size),
        personal,
      }));
      const system = (info.system ?? []).map(([path, size]) => ({ path, size: Math.round(size) }));
      const icon = await nativeImage
        .createThumbnailFromPath(info.bundle, APP_ICON_SIZE)
        .then((image) => image.toDataURL())
        .catch(() => undefined);
      return {
        name: info.name,
        path: info.bundle,
        size: Math.round(info.size),
        related,
        system,
        totalSize: Math.round(info.size + [...related, ...system].reduce((sum, entry) => sum + entry.size, 0)),
        icon,
      };
    })
  );
  // Do maior para o menor, como a listagem de verdade.
  return apps.sort((a, b) => b.totalSize - a.totalSize);
}

// ---------------------------------------------------------------------------
// Espaço em disco
// ---------------------------------------------------------------------------

interface Node {
  name: string;
  size: number;
  children?: Node[];
}

const dir = (name: string, children: Node[]): Node => ({
  name,
  size: children.reduce((sum, child) => sum + child.size, 0),
  children,
});
const file = (name: string, size: number): Node => ({ name, size: Math.round(size) });

function diskTree(lang: Lang): Node {
  const t = (x: { pt: string; en: string }) => x[lang];
  return dir('ana', [
    dir('Library', [
      file('Application Support', 24.1 * GB),
      file('Containers', 13.8 * GB),
      file('Caches', 11.8 * GB),
      file('Developer', 7.9 * GB),
      file('Group Containers', 2.2 * GB),
      file('Mobile Documents', 1.6 * GB),
    ]),
    dir('Movies', [
      dir(t(L('Patagônia 2026 (4K)', 'Patagonia 2026 (4K)')), [
        file('A001_C014.mov', 8.4 * GB),
        file('A001_C009.mov', 6.1 * GB),
        file('A002_C003.mov', 5.3 * GB),
        file('A002_C011.mov', 4.6 * GB),
        file('drone_0412.mp4', 3.9 * GB),
        file('timelapse_glaciar.mov', 2.9 * GB),
      ]),
      file(t(L('Casamento Bia e Léo.fcpbundle', 'Bia and Leo Wedding.fcpbundle')), 12.4 * GB),
      file(t(L('Aulas gravadas', 'Recorded classes')), 3.1 * GB),
      file('Screen Recordings', 1.6 * GB),
    ]),
    dir(t(L('Projetos', 'Projects')), [
      file('loja-online', 9.3 * GB),
      file('app-financas', 7.8 * GB),
      file('api-pagamentos', 5.1 * GB),
      file('site-portfolio', 2.2 * GB),
      file('landing-evento', 1.9 * GB),
    ]),
    dir('Downloads', [
      file('Xcode_26.xip', 9.8 * GB),
      file('ubuntu-24.04-desktop-arm64.iso', 2.9 * GB),
      file('android-studio-mac_arm.dmg', 1.1 * GB),
      file('Docker.dmg', 0.62 * GB),
      file(t(L('Fotos da viagem.zip', 'Trip photos.zip')), 2.4 * GB),
      file(t(L('Apresentação final.key', 'Final presentation.key')), 0.38 * GB),
    ]),
    dir('Pictures', [file('Photos Library.photoslibrary', 16.9 * GB), file(t(L('Exportadas', 'Exports')), 1.3 * GB)]),
    file('Documents', 9.4 * GB),
    file('Parallels', 6.2 * GB),
    file('Music', 6.1 * GB),
    file('.docker', 4.2 * GB),
    file('.gradle', 2.9 * GB),
    file('Desktop', 2.3 * GB),
    file('.npm', 1.8 * GB),
  ]);
}

// ---------------------------------------------------------------------------
// Disco inteiro
// ---------------------------------------------------------------------------

/** A pasta temporária da conta de demonstração, como o os.tmpdir() a daria. */
const DEMO_TMP = '/var/folders/x1/k2m9q7_d4z81r6wq0000gn/T';

/** Os volumes do sistema de um Mac de 512 GB, em bytes; o de dados sai do espaço livre. */
const DEMO_VOLUMES = [
  { device: 'disk3s1', name: 'Macintosh HD', roles: ['System'], inUse: 12.46 * GB },
  { device: 'disk3s2', name: 'Preboot', roles: ['Preboot'], inUse: 9.87 * GB },
  { device: 'disk3s3', name: 'Recovery', roles: ['Recovery'], inUse: 2.51 * GB },
  { device: 'disk3s4', name: 'Update', roles: ['Update'], inUse: 0.006 * GB },
  { device: 'disk3s6', name: 'VM', roles: ['VM'], inUse: 4.29 * GB },
];
const DEMO_STRUCTURE = 0.16 * GB;

/** O que o du de fora da pasta pessoal acharia, como árvore a partir da raiz do volume de dados. */
function outsideTree(): Node[] {
  return [
    dir('Applications', [
      file('Xcode.app', 12.1 * GB),
      file('Logic Pro.app', 7.9 * GB),
      file('Rider.app', 6.5 * GB),
      file('Final Cut Pro.app', 6.2 * GB),
      file('DaVinci Resolve.app', 4.8 * GB),
      file('Android Studio.app', 3.1 * GB),
      file('Microsoft Word.app', 2.6 * GB),
      file('GarageBand.app', 2.6 * GB),
      file('Microsoft Excel.app', 2.2 * GB),
      file('Docker.app', 2.1 * GB),
      file('Microsoft PowerPoint.app', 1.9 * GB),
      file('Blender.app', 1.9 * GB),
      file('Google Chrome.app', 1.6 * GB),
      file('Parallels Desktop.app', 1.4 * GB),
      file('Pixelmator Pro.app', 0.9 * GB),
      file('Visual Studio Code.app', 0.7 * GB),
      file('Keynote.app', 0.7 * GB),
      file('Slack.app', 0.6 * GB),
      file('Pages.app', 0.6 * GB),
      file('zoom.us.app', 0.5 * GB),
      file('Numbers.app', 0.5 * GB),
      file('Spotify.app', 0.4 * GB),
    ]),
    dir('Library', [
      dir('Developer', [file('CoreSimulator', 18.9 * GB), file('CommandLineTools', 2.7 * GB)]),
      file('Caches', 1.1 * GB),
      dir('Application Support', [file('Logic', 58.9 * GB), file('GarageBand', 4.2 * GB), file('Native Instruments', 3.1 * GB)]),
      file('Audio', 5.8 * GB),
      file('Frameworks', 1.0 * GB),
      file('Fonts', 0.7 * GB),
    ]),
    dir('opt', [file('homebrew', 6.3 * GB)]),
    dir('usr', [file('local', 2.4 * GB)]),
    dir('private', [
      dir('tmp', [file('node-compile-cache', 2.3 * GB), file('vscode-typescript501', 0.8 * GB)]),
      dir('var', [
        dir('folders', [dir('x1', [dir('k2m9q7_d4z81r6wq0000gn', [file('T', 13.9 * GB), file('C', 2.0 * GB)])])]),
        file('tmp', 0.4 * GB),
        file('vm', 1.07 * GB),
        file('db', 2.6 * GB),
        file('log', 0.83 * GB),
      ]),
    ]),
    dir('System', [dir('Library', [file('AssetsV2', 7.2 * GB), file('Speech', 1.3 * GB), file('Caches', 1.1 * GB)])]),
    dir('Users', [file('Shared', 0.2 * GB)]),
  ];
}

/** Uma árvore como as linhas que o du daria: cada pasta com o caminho e o total dela. */
function flatten(nodes: Node[], parent: string, into = new Map<string, number>()): Map<string, number> {
  for (const node of nodes) {
    const path = `${parent}/${node.name}`;
    into.set(path, Math.round(node.size));
    if (node.children) flatten(node.children, path, into);
  }
  return into;
}

// ---------------------------------------------------------------------------
// Sessões de IA
// ---------------------------------------------------------------------------

type AiFixture = Omit<AiItemDTO, 'id' | 'size' | 'lastUsed' | 'confidence' | 'heat' | 'path' | 'project'> & {
  path: string;
  size: number;
  /** Dias desde o último uso; nulo quando não há como saber. */
  days: number | null;
  project?: string;
  confidence?: 'high' | 'low';
  /** Separa dois itens no mesmo caminho, como as sessões frias e as quentes de um projeto. */
  key?: string;
  /** Em uso agora: quente, seja qual for a data. */
  live?: boolean;
};

/** Uma conta com três projetos e as ferramentas de IA que quem programa costuma ter. */
function aiFixtures(lang: Lang): AiItemDTO[] {
  const projects = `${HOME}/${L('Projetos', 'Projects')[lang]}`;
  const loja = `${projects}/loja-online`;
  const financas = `${projects}/app-financas`;
  const site = `${projects}/site-pessoal`;
  const encoded = (project: string) => `${HOME}/.claude/projects/${project.replace(/\//g, '-')}`;
  const tmp = '/private/var/folders/x1/k2m9q7_d4z81r6wq0000gn/T';

  const list: AiFixture[] = [
    // Claude Code: sessões por projeto, uma aberta agora, worktrees, rascunho e binários.
    { tool: 'claude-code', kind: 'sessions', label: 'loja-online', project: loja, path: encoded(loja), key: 'cold', size: 186 * MB, count: 41, days: 23, safety: 'moderate', removal: 'trash', hint: 'cleanup-period' },
    { tool: 'claude-code', kind: 'sessions', label: 'loja-online', project: loja, path: encoded(loja), key: 'hot', size: 38 * MB, count: 6, days: 1, safety: 'moderate', removal: 'trash' },
    { tool: 'claude-code', kind: 'sessions', label: 'app-financas', project: financas, path: encoded(financas), key: 'cold', size: 74 * MB, count: 17, days: 12, safety: 'moderate', removal: 'trash', hint: 'cleanup-period' },
    { tool: 'claude-code', kind: 'sessions', label: 'app-financas', project: financas, path: encoded(financas), key: 'live', size: 12 * MB, count: 3, days: 0.01, safety: 'moderate', removal: 'trash', blocked: 'live-session', live: true },
    { tool: 'claude-code', kind: 'sessions', label: 'site-pessoal', project: site, path: encoded(site), key: 'cold', size: 22 * MB, count: 9, days: 40, safety: 'moderate', removal: 'trash', hint: 'cleanup-period' },
    { tool: 'claude-code', kind: 'worktree', label: 'checkout-pix', project: loja, path: `${loja}/.claude/worktrees/checkout-pix`, size: 6.8 * GB, count: 48211, days: 18, safety: 'moderate', removal: 'git', hint: 'branch-kept' },
    { tool: 'claude-code', kind: 'worktree', label: 'frete-correios', project: loja, path: `${loja}/.claude/worktrees/frete-correios`, size: 4.1 * GB, count: 31877, days: 26, safety: 'moderate', removal: 'git', hint: 'branch-kept' },
    { tool: 'claude-code', kind: 'worktree', label: 'graficos-mensais', project: financas, path: `${financas}/.claude/worktrees/graficos-mensais`, size: 3.2 * GB, count: 26405, days: 11, safety: 'moderate', removal: 'git', hint: 'branch-kept' },
    { tool: 'claude-code', kind: 'worktree', label: 'importar-ofx', project: financas, path: `${financas}/.claude/worktrees/importar-ofx`, size: 2.7 * GB, count: 22950, days: 15, safety: 'moderate', removal: 'git', blocked: 'uncommitted' },
    { tool: 'claude-code', kind: 'worktree', label: 'novo-blog', project: site, path: `${site}/.claude/worktrees/novo-blog`, size: 1.1 * GB, count: 9804, days: 2, safety: 'moderate', removal: 'git', hint: 'branch-kept' },
    { tool: 'claude-code', kind: 'jobs', label: 'revisar-acessibilidade', project: loja, path: `${HOME}/.claude/jobs/8f3a51c2`, size: 1.4 * GB, count: 1, days: 30, safety: 'moderate', removal: 'trash' },
    { tool: 'claude-code', kind: 'checkpoints', label: 'file-history', path: `${HOME}/.claude/file-history`, size: 310 * MB, count: 2140, days: 9, safety: 'moderate', removal: 'trash' },
    { tool: 'claude-code', kind: 'scratch', label: 'loja-online', project: loja, path: '/private/tmp/claude-501/-Users-ana-Projetos-loja-online', size: 2.3 * GB, count: 3, days: 0.1, safety: 'safe', removal: 'none', blocked: 'self-cleaning', hint: 'tmp-cleaner' },
    { tool: 'claude-code', kind: 'versions', label: '2.4.12', path: `${HOME}/.local/share/claude/versions/2.4.12`, size: 212 * MB, count: 1, days: 21, safety: 'safe', removal: 'trash', junk: 'old-version' },
    { tool: 'claude-code', kind: 'versions', label: '2.4.18', path: `${HOME}/.local/share/claude/versions/2.4.18`, size: 214 * MB, count: 1, days: 9, safety: 'safe', removal: 'trash', junk: 'old-version' },
    { tool: 'claude-code', kind: 'versions', label: '2.5.3', path: `${HOME}/.local/share/claude/versions/2.5.3`, size: 218 * MB, count: 1, days: 0.02, safety: 'safe', removal: 'none', blocked: 'current' },
    { tool: 'claude-code', kind: 'logs', label: 'mcp-logs', path: `${HOME}/Library/Caches/claude-cli-nodejs`, size: 96 * MB, count: 412, days: 14, safety: 'safe', removal: 'trash' },
    // Claude: o disco da VM do Cowork só sai pelo app.
    { tool: 'claude-desktop', kind: 'vm', label: 'Cowork', path: `${HOME}/Library/Application Support/Claude/vm_bundles`, size: 11.2 * GB, count: 1, days: 18, safety: 'moderate', removal: 'none', blocked: 'via-app', hint: 'cowork-vm' },
    // Codex: uma conversa gerou imagens, que saem com ela; as outras pedem para arquivar no app antes.
    { tool: 'codex', kind: 'sessions', label: 'loja-online', project: loja, path: `${HOME}/.codex/sessions`, key: 'loja', size: 64 * MB, count: 12, days: 34, safety: 'moderate', removal: 'trash', hint: 'generated-images' },
    { tool: 'codex', kind: 'sessions', label: 'app-financas', project: financas, path: `${HOME}/.codex/sessions`, key: 'financas', size: 9 * MB, count: 4, days: 3, safety: 'moderate', removal: 'trash', hint: 'archive-first' },
    { tool: 'codex', kind: 'cache', label: 'cache', path: `${HOME}/.codex/cache`, size: 120 * MB, count: 860, days: 16, safety: 'safe', removal: 'trash' },
    // Copilot: os chats do VS Code ficam no armazenamento de cada workspace.
    { tool: 'copilot', kind: 'sessions', label: 'loja-online', project: loja, path: `${HOME}/Library/Application Support/Code/User/workspaceStorage/4c1e9a7b/chatSessions`, size: 58 * MB, count: 22, days: 19, safety: 'moderate', removal: 'trash' },
    { tool: 'copilot', kind: 'sessions', label: 'site-pessoal', project: site, path: `${HOME}/Library/Application Support/Code/User/workspaceStorage/b72d03f1/chatSessions`, size: 31 * MB, count: 8, days: 4, safety: 'moderate', removal: 'trash' },
    { tool: 'copilot', kind: 'index', label: 'project-index', project: loja, path: `${HOME}/Library/Application Support/Code/User/globalStorage/github.copilot-chat/project-index`, size: 240 * MB, count: 1, days: 19, safety: 'safe', removal: 'trash' },
    // Cursor: o app já saiu do Mac, os restos ficaram.
    { tool: 'cursor', kind: 'leftovers', label: 'Application Support/Cursor', path: `${HOME}/Library/Application Support/Cursor`, size: 2.9 * GB, count: 1, days: 95, safety: 'moderate', removal: 'trash' },
    { tool: 'cursor', kind: 'leftovers', label: '.cursor', path: `${HOME}/.cursor`, size: 1.2 * GB, count: 1, days: 95, safety: 'moderate', removal: 'trash' },
    { tool: 'cursor', kind: 'cache', label: 'com.todesktop.230313mzl4w4u92', path: `${HOME}/Library/Caches/com.todesktop.230313mzl4w4u92.ShipIt`, size: 380 * MB, count: 1, days: 95, safety: 'safe', removal: 'trash' },
    // LM Studio: um modelo baixado e nunca carregado, outro carregado agora (o lsof o vê aberto).
    { tool: 'lm-studio', kind: 'model', label: 'Qwen3.6-35B-A3B-Q4_K_M', path: `${HOME}/.lmstudio/models/lmstudio-community/Qwen3.6-35B-A3B-GGUF`, size: 19.4 * GB, count: 2, days: 188, confidence: 'low', safety: 'moderate', removal: 'trash', hint: 'never-loaded' },
    { tool: 'lm-studio', kind: 'model', label: 'gemma-4-12b-it-Q4_K_M', path: `${HOME}/.lmstudio/models/lmstudio-community/gemma-4-12b-it-GGUF`, size: 7.9 * GB, count: 1, days: 0.05, safety: 'moderate', removal: 'trash', blocked: 'in-use', live: true },
    // Ollama: sai pelo ollama rm, que apaga de vez, e não pela Lixeira.
    { tool: 'ollama', kind: 'model', label: 'llama3.2:3b', path: `${HOME}/.ollama/models/manifests/registry.ollama.ai/library/llama3.2/3b`, size: 2.0 * GB, count: 3, days: 26, safety: 'moderate', removal: 'command', hint: 'redownload' },
    // Hugging Face: sai pela Lixeira, e a única data é a do download.
    { tool: 'hugging-face', kind: 'model', label: 'openai/whisper-large-v3', path: `${HOME}/.cache/huggingface/hub/models--openai--whisper-large-v3`, size: 3.1 * GB, count: 1, days: 120, confidence: 'low', safety: 'moderate', removal: 'trash', hint: 'redownload' },
    // Chrome: o Gemini Nano usado sozinho pelo alerta de golpe.
    { tool: 'chrome-ai', kind: 'model', label: 'Gemini Nano', path: `${HOME}/Library/Application Support/Google/Chrome/OptGuideOnDeviceModel/2026.8.8.1141`, size: 4.0 * GB, count: 1, days: 4, safety: 'moderate', removal: 'trash', hint: 'chrome-ai' },
    // Remotion: sobras de renders interrompidos, sem processo dono.
    { tool: 'remotion', kind: 'temp', label: 'remotion-assets-*', path: `${tmp}/remotion-v4.0.361-assets`, size: 9.8 * GB, count: 180, days: 1, safety: 'safe', removal: 'trash', junk: 'orphan' },
    { tool: 'remotion', kind: 'temp', label: 'react-motion-render-*', path: `${tmp}/react-motion-render`, size: 3.8 * GB, count: 65, days: 1, safety: 'safe', removal: 'trash', junk: 'orphan' },
    { tool: 'playwright', kind: 'runtime', label: 'chromium-1187', path: `${HOME}/Library/Caches/ms-playwright/chromium-1187`, size: 420 * MB, count: 1, days: 61, confidence: 'low', safety: 'safe', removal: 'trash', junk: 'old-version' },
    // npx: pacotes baixados para rodar servidores MCP.
    { tool: 'npx', kind: 'packages', label: '@playwright/mcp', path: `${HOME}/.npm/_npx/6a0b1f2c9e4d7a31`, size: 310 * MB, count: 1, days: 21, safety: 'moderate', removal: 'trash', hint: 'redownload' },
    { tool: 'npx', kind: 'packages', label: '@modelcontextprotocol/server-filesystem', path: `${HOME}/.npm/_npx/d9c4e81a07b25f66`, size: 48 * MB, count: 1, days: 45, safety: 'safe', removal: 'trash', junk: 'old-version' },
  ];

  const now = Date.now();
  return list
    .map(({ days, key, live, project, confidence, ...rest }) => {
      const lastUsed = days === null ? 0 : Math.round(now - days * DAY);
      const cold = !!rest.junk || days === null || days > 7;
      return {
        ...rest,
        id: key ? `${rest.path}#${key}` : rest.path,
        project: project ?? null,
        size: Math.round(rest.size),
        lastUsed,
        confidence: confidence ?? 'high',
        heat: live || !cold ? ('hot' as const) : ('cold' as const),
      };
    })
    .sort((a, b) => b.size - a.size);
}

// ---------------------------------------------------------------------------
// Desempenho
// ---------------------------------------------------------------------------

function wave(seed: number, tick: number, base: number, swing: number): number {
  return base + Math.sin(tick * 0.9 + seed) * swing + Math.sin(tick * 2.3 + seed * 3) * swing * 0.4;
}

function performanceSample(tick: number): PerformanceSample {
  const cores = Array.from({ length: 12 }, (_, i) => Math.min(1, Math.max(0.03, wave(i, tick, i < 4 ? 0.72 : 0.34, 0.18))));
  const usage = cores.reduce((sum, v) => sum + v, 0) / cores.length;
  const total = 18 * GIB;
  const used = wave(1, tick, 15.3, 0.25) * GIB;
  return {
    at: Date.now(),
    cpu: { usage, cores, load: [7.8, 7.1, 6.4] },
    memory: { total, used, cached: 2.1 * GIB, pressure: 'warning', swapUsed: 3.4 * GIB, swapTotal: 4 * GIB },
    disk: { read: wave(8, tick, 38, 20) * MB, write: wave(9, tick, 12, 8) * MB },
    network: { iface: 'en0', down: wave(10, tick, 4.2, 2.6) * MB, up: wave(11, tick, 0.6, 0.4) * MB },
    battery: { percent: 84, charging: false, plugged: false, cycles: 212, health: 0.91, temperature: 33.4 },
    uptime: 23 * 86400 + 4 * 3600,
    thermal: 'nominal',
    findings: [
      { id: 'memory', severity: 'warning', apps: ['Google Chrome', 'Xcode', 'Docker'] },
      { id: 'runaway', severity: 'warning', app: 'Docker', hours: 9, average: 94 },
      { id: 'uptime', severity: 'warning', days: 23 },
    ],
  };
}

const MIB = 1024 ** 2;

/** `n` valores decrescentes em progressão geométrica que somam `total` (MiB); o primeiro leva a sobra do arredondamento. */
function series(total: number, n: number, ratio = 0.82): number[] {
  const first = (total * (1 - ratio)) / (1 - ratio ** n);
  const values = Array.from({ length: n }, (_, index) => Math.round(first * ratio ** index));
  values[0] += total - values.reduce((sum, value) => sum + value, 0);
  return values;
}

interface DemoProcess {
  pid: number;
  /** Vazio no principal: ele mostra o nome do app. */
  name: string;
  /** MiB, antes da oscilação de cada leitura. */
  memory: number;
  cpu: number;
  main?: true;
  blocked?: MemoryBlock;
}

interface DemoGroup {
  key: string;
  name: string | { pt: string; en: string };
  processes: DemoProcess[];
  /** O app pergunta se quer salvar: o pedido normal não fecha nada, só o Forçar. */
  askSave?: true;
}

const proc = (pid: number, name: string, memory: number, cpu = 0, blocked?: MemoryBlock): DemoProcess => ({
  pid,
  name,
  memory,
  cpu,
  ...(blocked ? { blocked } : {}),
});
const mainProc = (pid: number, memory: number, cpu = 0, blocked?: MemoryBlock): DemoProcess => ({
  ...proc(pid, '', memory, cpu, blocked),
  main: true,
});
/** Um grupo de executável: todos os processos com o mesmo nome. */
const exeGroup = (name: string, values: Array<[pid: number, memory: number, cpu?: number]>, blocked?: MemoryBlock): DemoGroup => ({
  key: `exe:${name}`,
  name,
  processes: values.map(([pid, memory, cpu]) => proc(pid, name, memory, cpu, blocked)),
});

/**
 * Os processos do Mac de demonstração: só apps conhecidos, nomes de executável e pids
 * inventados. São 98, perto de 13,7 GB, contra os 15,3 GB "em uso" do cartão Memória.
 */
const DEMO_MEMORY: DemoGroup[] = [
  {
    key: 'app:/Applications/Google Chrome.app',
    name: 'Google Chrome',
    processes: [
      mainProc(643, 410, 6.2),
      proc(732, 'Google Chrome Helper (GPU)', 360, 4.1),
      proc(733, 'Google Chrome Helper', 90, 0.8),
      proc(790, 'Google Chrome Helper', 40, 0.1),
      ...series(2600, 26).map((memory, index) =>
        proc(14400 + index, 'Google Chrome Helper (Renderer)', memory, [12.4, 3.2, 1.1, 0.4][index] ?? 0)
      ),
      proc(821, 'chrome_crashpad_handler', 6),
    ],
  },
  {
    key: 'app:/Applications/Xcode.app',
    name: 'Xcode',
    processes: [
      mainProc(1210, 1450, 9),
      proc(1290, 'SourceKitService', 420, 3),
      proc(1291, 'XCBBuildService', 190, 0.5),
      proc(1292, 'com.apple.dt.SKAgent', 60),
      proc(1293, 'lldb-rpc-server', 80),
    ],
  },
  {
    // A VM é um serviço do macOS que o Docker usa: fica sem botão e sai junto com o app.
    key: 'app:/Applications/Docker.app',
    name: 'Docker',
    processes: [
      mainProc(1500, 380, 2),
      proc(1501, 'com.docker.backend', 260, 18),
      proc(1502, 'com.docker.build', 60, 0.3),
      proc(1503, 'com.docker.virtualization', 40, 1),
      proc(1504, 'com.apple.Virtualization.VirtualMachine', 1400, 74, 'service'),
      proc(1505, 'Docker Helper (Renderer)', 120, 0.4),
      proc(1506, 'Docker Helper (GPU)', 70, 0.2),
    ],
  },
  {
    key: 'app:/Applications/Slack.app',
    name: 'Slack',
    processes: [
      mainProc(1700, 210, 1),
      proc(1701, 'Slack Helper (Renderer)', 380, 2.1),
      proc(1702, 'Slack Helper (Renderer)', 120, 0.4),
      proc(1703, 'Slack Helper (Renderer)', 60, 0.1),
      proc(1704, 'Slack Helper (GPU)', 110, 0.6),
      proc(1705, 'Slack Helper', 30),
    ],
  },
  {
    key: 'app:/Applications/Visual Studio Code.app',
    name: 'Visual Studio Code',
    processes: [
      mainProc(1800, 260, 2),
      ...series(520, 3).map((memory, index) => proc(1801 + index, 'Code Helper (Renderer)', memory, [1.2, 0.3, 0.1][index])),
      proc(1804, 'Code Helper (Plugin)', 240, 3.4),
      proc(1805, 'Code Helper (Plugin)', 90, 0.6),
      proc(1806, 'Code Helper (GPU)', 80, 0.5),
      proc(1807, 'Code Helper', 25),
    ],
  },
  {
    key: 'app:/Applications/Figma.app',
    name: 'Figma',
    processes: [
      mainProc(1900, 180, 0.8),
      ...series(380, 3).map((memory, index) => proc(1901 + index, 'Figma Helper (Renderer)', memory, [1.6, 0.2, 0][index])),
      proc(1904, 'Figma Helper (GPU)', 60, 0.4),
    ],
  },
  {
    key: 'app:/Applications/Spotify.app',
    name: 'Spotify',
    processes: [
      mainProc(2000, 150, 0.6),
      proc(2001, 'Spotify Helper (Renderer)', 160, 1.1),
      proc(2002, 'Spotify Helper (Renderer)', 40, 0.1),
      proc(2003, 'Spotify Helper (GPU)', 50, 0.3),
    ],
  },
  {
    // Com uma nota sem salvar: o pedido para sair fica esperando a resposta, e a tela mostra o Forçar.
    key: 'app:/System/Applications/Notes.app',
    name: L('Notas', 'Notes'),
    processes: [mainProc(2210, 150, 0.2)],
    askSave: true,
  },
  {
    key: 'app:/Applications/MacleanFy.app',
    name: 'MacleanFy',
    processes: [
      mainProc(2300, 140, 1.4, 'self'),
      proc(2301, 'MacleanFy Helper (Renderer)', 120, 2.2, 'self'),
      proc(2302, 'MacleanFy Helper (GPU)', 60, 0.6, 'self'),
      proc(2303, 'MacleanFy Helper', 25, 0, 'self'),
    ],
  },
  exeGroup('node', [
    [3100, 520, 14],
    [3101, 180, 2],
    [3102, 64, 0.4],
    [3103, 40, 0.1],
    [3104, 22, 0],
  ]),
  exeGroup('python3', [
    [3200, 260, 9],
    [3201, 34],
  ]),
  exeGroup(
    'postgres',
    series(150, 7).map((memory, index) => [3300 + index, memory, index < 2 ? 0.2 : 0])
  ),
  exeGroup(
    'zsh',
    [
      [3400, 3],
      [3401, 3],
      [3402, 2],
      [3403, 2],
    ],
    'shell'
  ),
  exeGroup('WindowServer', [[399, 610, 9]], 'system'),
  {
    key: 'app:/System/Library/CoreServices/Finder.app',
    name: 'Finder',
    processes: [mainProc(520, 140, 0.3, 'system')],
  },
  {
    key: 'app:/System/Library/CoreServices/Dock.app',
    name: 'Dock',
    processes: [mainProc(521, 90, 0.1, 'system')],
  },
  exeGroup(
    'mds_stores',
    [
      [600, 120, 0.6],
      [601, 40, 0.1],
    ],
    'system'
  ),
  exeGroup(
    'cfprefsd',
    [
      [610, 12],
      [611, 8],
      [612, 4],
    ],
    'system'
  ),
  exeGroup('kernel_task', [[0, 24]], 'system'),
];

/**
 * Uma leitura de memória da demonstração, montada como o processo principal monta
 * (`buildMemoryReport`): somas, `endable`, o motivo do grupo e o `system` sem os serviços.
 * Cada leitura oscila um pouco, para a lista ter vida.
 */
function memoryReport(gone: ReadonlySet<number>, tick: number, used: number, lang: Lang): MemoryReportDTO {
  const report: MemoryReportDTO = {
    at: Date.now(),
    source: 'footprint',
    groups: [],
    total: 0,
    count: 0,
    used: Math.round(used),
    physical: 18 * GIB,
    system: 0,
  };
  for (const group of DEMO_MEMORY) {
    const name = typeof group.name === 'string' ? group.name : group.name[lang];
    const processes: MemoryProcessDTO[] = group.processes
      .filter((entry) => !gone.has(entry.pid))
      .map((entry) => ({
        pid: entry.pid,
        name: entry.main ? name : entry.name,
        memory: Math.round(entry.memory * MIB * (1 + 0.02 * Math.sin(tick * 0.7 + entry.pid))),
        cpu: Math.round(entry.cpu * (1 + 0.15 * Math.sin(tick * 1.3 + entry.pid)) * 10) / 10,
        main: entry.main === true,
        ...(entry.blocked ? { blocked: entry.blocked } : {}),
      }))
      .sort((a, b) => b.memory - a.memory);
    if (processes.length === 0) continue;

    const endable = processes.filter((entry) => !entry.blocked).length;
    const blocked = endable === 0 ? MEMORY_BLOCK_ORDER.find((reason) => processes.some((entry) => entry.blocked === reason)) : undefined;
    const dto: MemoryGroupDTO = {
      key: group.key,
      name,
      kind: processes.some((entry) => entry.main && !entry.blocked) ? 'app' : 'process',
      memory: processes.reduce((sum, entry) => sum + entry.memory, 0),
      cpu: Math.round(processes.reduce((sum, entry) => sum + entry.cpu, 0) * 10) / 10,
      processes,
      endable,
      ...(blocked ? { blocked } : {}),
    };
    report.groups.push(dto);
    report.total += dto.memory;
    report.count += processes.length;
    for (const entry of processes) {
      if (entry.blocked === 'system' || entry.blocked === 'other-user') report.system += entry.memory;
    }
  }
  report.groups.sort((a, b) => b.memory - a.memory);
  return report;
}

const STARTUP: StartupItemDTO[] = [
  { label: 'com.docker.vmnetd', app: 'Docker', scope: 'daemon', when: 'load', running: true },
  { label: 'com.nordvpn.macos.helper', app: 'NordVPN', scope: 'daemon', when: 'load', running: true },
  { label: 'com.spotify.webhelper', app: 'Spotify', scope: 'user', when: 'load', running: true },
  { label: 'com.docker.helper', app: 'Docker', scope: 'helper', when: 'load' },
  { label: 'com.skype.skype.shareagent', app: null, scope: 'user', when: 'load', missing: true },
  { label: 'com.dropbox.DropboxMacUpdate.agent', app: 'Dropbox', scope: 'user', when: 'schedule' },
  { label: 'com.google.keystone.agent', app: 'Google Chrome', scope: 'agent', when: 'schedule' },
  { label: 'com.parallels.desktop.launchdaemon', app: 'Parallels Desktop', scope: 'daemon', when: 'load', running: true },
  { label: 'com.evernote.EvernoteHelper', app: null, scope: 'user', when: 'load', missing: true },
  { label: 'com.microsoft.OneDriveLauncher', app: 'OneDrive', scope: 'helper', when: 'load', disabled: true },
  { label: 'com.microsoft.update.agent', app: 'Microsoft AutoUpdate', scope: 'agent', when: 'schedule' },
  { label: 'org.postgresql.postgres', app: null, scope: 'daemon', when: 'load', running: true },
  { label: 'com.adobe.ARMDC.Communicator', app: null, scope: 'daemon', when: 'demand', disabled: true },
].map((item) => {
  const scope = item.scope as StartupItemDTO['scope'];
  const when = item.when as StartupItemDTO['when'];
  const disabled = item.disabled ?? false;
  const path =
    scope === 'helper'
      ? `/Applications/${item.app}.app/Contents/Library/LoginItems/${item.app} Helper.app`
      : `${scope === 'user' ? `${HOME}/Library/LaunchAgents` : scope === 'agent' ? '/Library/LaunchAgents' : '/Library/LaunchDaemons'}/${item.label}.plist`;
  return {
    id: scope === 'helper' ? `helper:${item.label}` : path,
    label: item.label,
    path,
    scope,
    app: item.app,
    program: null,
    when,
    missing: item.missing ?? false,
    disabled,
    running: item.running ?? false,
    toggleable: isToggleable({ scope, when, disabled }),
  };
});

/** "Abrir ao iniciar sessão" da conta de demonstração. */
const LOGIN_APPS: LoginAppDTO[] = [
  { name: 'Spotify', path: '/Applications/Spotify.app', hidden: false, off: false },
  { name: 'Slack', path: '/Applications/Slack.app', hidden: false, off: false },
  { name: 'Dropbox', path: '/Applications/Dropbox.app', hidden: true, off: false },
  { name: 'Rectangle', path: '/Applications/Rectangle.app', hidden: false, off: false },
  { name: 'Microsoft Teams', path: '/Applications/Microsoft Teams.app', hidden: false, off: false },
];

// ---------------------------------------------------------------------------
// Os canais
// ---------------------------------------------------------------------------

export function registerDemoIpc(): void {
  const lang: Lang = (process.env.MACLEANFY_LOCALE ?? '').startsWith('en') ? 'en' : 'pt';
  const fixtures = scanFixtures(lang);
  const cleaned = new Set<CategoryId>();
  const removedApps = new Set<string>();
  const tree = diskTree(lang);
  let aiItems = aiFixtures(lang);
  let measured = false;
  let tick = 0;

  // Um Mac de 512 GB quase cheio.
  const disk = { volumeName: 'Macintosh HD', total: 494.38 * GB, free: 38.2 * GB };
  const now = Date.now();
  const history: History = {
    since: now - 104 * DAY,
    totalFreedSpace: 23.6 * GB,
    totalItems: 1873,
    entries: [
      { at: now - 6 * DAY, kind: 'clean', freedSpace: 4.2 * GB, items: 312, labels: ['browser-cache', 'trash'] },
      { at: now - 15 * DAY, kind: 'uninstall', freedSpace: 2.9 * GB, items: 1, labels: ['Microsoft Teams'] },
      { at: now - 27 * DAY, kind: 'clean', freedSpace: 16.5 * GB, items: 1560, labels: ['system-cache', 'dev-cache', 'node-modules'] },
    ],
  };
  const maintenance = {
    noDsStore: false,
    snapshots: ['2026-10-25-093011', '2026-10-26-101544', '2026-10-27-084902'],
    purgeable: 18.6 * GB,
  };
  // O disco inteiro: o que já foi medido fora da pasta pessoal, e quando.
  const outside = outsideTree();
  const whole = {
    outside: null as OutsideMeasure | null,
    homeAt: null as number | null,
    dataAtMeasure: null as number | null,
    changedAt: null as number | null,
    /** O que a limpeza tirou e a próxima medida ainda não viu. */
    cleaned: 0,
  };

  const handle = (channel: string, listener: (sender: WebContents, ...args: unknown[]) => unknown) =>
    ipcMain.handle(channel, (event, ...args) => listener(event.sender, ...args));
  const send = (sender: WebContents, channel: string, payload: unknown) => {
    if (!sender.isDestroyed()) sender.send(channel, payload);
  };

  handle(CHANNELS.systemInfo, async (): Promise<SystemInfo> => {
    const real = await getSystemInfo();
    return {
      ...real,
      appVersion: app.getVersion(),
      modelName: 'MacBook Pro',
      chip: 'Apple M3 Pro',
      memory: '18 GB',
      disk: { ...disk, total: Math.round(disk.total), free: Math.round(disk.free) },
      fullDiskAccess: true,
    };
  });
  handle(CHANNELS.historyGet, () => history);
  // A pasta de dados da demonstração nasce vazia a cada vez: as novidades cobririam toda captura.
  // Para fotografar o aviso, `MACLEANFY_WHATS_NEW=0.1.4` o abre com as novidades dessa versão.
  handle(CHANNELS.whatsNew, () => process.env.MACLEANFY_WHATS_NEW ?? null);
  handle(CHANNELS.updateState, () => ({ status: 'unsupported' }));
  for (const channel of [CHANNELS.updateCheck, CHANNELS.updateDownload, CHANNELS.updateInstall]) handle(channel, () => undefined);

  const resultOf = (id: CategoryId): ScanResultDTO => {
    const list = cleaned.has(id) ? [] : fixtures[id];
    return { categoryId: id, items: list, totalSize: list.reduce((sum, item) => sum + item.size, 0) };
  };

  handle(CHANNELS.scanRun, async (sender, categoryIds) => {
    const ids = (Array.isArray(categoryIds) ? categoryIds : Object.keys(fixtures)) as CategoryId[];
    const results: ScanResultDTO[] = [];
    // As respostas chegam fora de ordem, como as de verdade: as pastas pequenas primeiro.
    const order = [...ids].sort((a, b) => resultOf(a).items.length - resultOf(b).items.length || a.localeCompare(b));
    for (const [index, id] of order.entries()) {
      await sleep(ids.length > 4 ? 140 + ((index * 53) % 170) : 260);
      const result = resultOf(id);
      results.push(result);
      send(sender, CHANNELS.scanProgress, { completed: index + 1, total: ids.length, result });
    }
    return results;
  });

  handle(CHANNELS.cleanRun, async (sender, selection, options) => {
    const valid = (Array.isArray(selection) ? selection : []) as CleanSelection[];
    const dryRun = (options as { dryRun?: boolean } | undefined)?.dryRun === true;
    const plan = valid.map((entry) => {
      const chosen = new Set(entry.paths);
      const list = fixtures[entry.categoryId].filter((item) => chosen.has(item.path));
      return { id: entry.categoryId, count: list.length, size: list.reduce((sum, item) => sum + item.size, 0) };
    });
    const totalBytes = plan.reduce((sum, entry) => sum + entry.size, 0);
    const steps = 40;
    let doneBytes = 0;
    for (const [index, entry] of plan.entries()) {
      const slices = Math.max(4, Math.round((steps * entry.size) / Math.max(totalBytes, 1)));
      for (let s = 0; s < slices; s++) {
        await sleep(55);
        doneBytes += entry.size / slices;
        send(sender, CHANNELS.cleanProgress, {
          completed: index,
          total: plan.length,
          categoryId: entry.id,
          doneBytes: Math.min(doneBytes, totalBytes),
          totalBytes,
        });
      }
    }
    const totalCleanedItems = plan.reduce((sum, entry) => sum + entry.count, 0);
    if (!dryRun) {
      for (const entry of plan) cleaned.add(entry.id);
      disk.free += totalBytes;
      if (totalCleanedItems > 0) {
        whole.cleaned += totalBytes;
        whole.changedAt = Date.now();
      }
      history.totalFreedSpace += totalBytes;
      history.totalItems += totalCleanedItems;
      history.entries.unshift({
        at: Date.now(),
        kind: 'clean',
        freedSpace: totalBytes,
        items: totalCleanedItems,
        labels: plan.map((entry) => entry.id),
      });
    }
    return {
      results: plan.map((entry) => ({ categoryId: entry.id, cleanedItems: entry.count, freedSpace: entry.size, errors: [] })),
      totalFreedSpace: totalBytes,
      totalCleanedItems,
      totalErrors: 0,
      dryRun,
    };
  });

  handle(CHANNELS.appsList, async (sender) => {
    const total = 214;
    for (let done = 0; done <= total; done += 18) {
      send(sender, CHANNELS.appsProgress, { completed: Math.min(done, total), total });
      await sleep(70);
    }
    return appsFixture(removedApps);
  });

  handle(CHANNELS.appsUninstall, async (_sender, appPaths, options) => {
    const keepPersonal = (options as { keepPersonal?: boolean } | undefined)?.keepPersonal === true;
    const chosen = APPS.filter((info) => (appPaths as string[]).includes(info.bundle) && !removedApps.has(info.bundle));
    await sleep(1600);
    let freed = 0;
    let system = 0;
    for (const info of chosen) {
      removedApps.add(info.bundle);
      freed += info.size + info.related.filter(([, , personal]) => !(keepPersonal && personal)).reduce((sum, [, size]) => sum + size, 0);
      for (const [, size] of info.system ?? []) {
        freed += size;
        system++;
      }
    }
    // O app vai para a Lixeira: o espaço livre só muda quando ela é esvaziada.
    history.totalFreedSpace += freed;
    history.entries.unshift({ at: Date.now(), kind: 'uninstall', freedSpace: freed, items: chosen.length, labels: chosen.map((info) => info.name) });
    return {
      uninstalled: chosen.length,
      freedSpace: Math.round(freed),
      errors: [],
      ...(system > 0 ? { system: { removed: system, kept: 0 } } : {}),
    };
  });

  // A memória por app: o "em uso" é o do último cartão Memória, e o que foi encerrado some das próximas leituras.
  const endedPids = new Set<number>();
  /** Por grupo, os pids que o último pedido deixou abertos: só eles podem ser forçados, como no processo principal. */
  const forcible = new Map<string, Set<number>>();
  let memoryTick = 0;
  let lastUsed = 15.3 * GIB;

  handle(CHANNELS.performanceSample, () => {
    const sample = performanceSample(tick++);
    lastUsed = sample.memory.used;
    return sample;
  });
  handle(CHANNELS.performanceMemory, async (): Promise<MemoryReportDTO> => {
    await sleep(250);
    return memoryReport(endedPids, memoryTick++, lastUsed, lang);
  });
  handle(CHANNELS.performanceEnd, async (_sender, request): Promise<EndResultDTO> => {
    const result: EndResultDTO = { ended: [], freed: 0, running: [], unasked: [], skipped: 0, failed: 0 };
    if (!isEndRequest(request)) return result;
    const { key, force } = request;
    const group = DEMO_MEMORY.find((entry) => entry.key === key);
    const allowed = forcible.get(key);

    // Só o que está na lista, deste grupo e sem bloqueio; forçar, só quem ficou aberto no último pedido.
    const targets: DemoProcess[] = [];
    for (const pid of new Set(request.pids)) {
      const entry = group?.processes.find((candidate) => candidate.pid === pid);
      if (!entry || endedPids.has(pid) || entry.blocked || (force && !allowed?.has(pid))) result.skipped++;
      else targets.push(entry);
    }

    if (group && targets.length > 0) {
      const withMain = targets.some((entry) => entry.main);
      await sleep(force ? 400 : withMain ? 1200 : 600);
      if (!force && group.askSave) {
        // O app está perguntando se quer salvar: nada fecha, e a tela oferece o Forçar.
        result.running = targets.map((entry) => entry.pid);
      } else {
        for (const entry of targets) {
          endedPids.add(entry.pid);
          result.ended.push(entry.pid);
          result.freed += entry.memory * MIB;
        }
        // Os serviços que o app usava (a VM do Docker) saem com ele, sem entrar na conta do pedido.
        if (withMain) {
          for (const entry of group.processes) if (entry.blocked === 'service') endedPids.add(entry.pid);
        }
      }
    }
    forcible.set(key, new Set(result.running));
    return result;
  });

  const startup = STARTUP.map((item) => ({ ...item }));
  handle(CHANNELS.startupList, async () => {
    await sleep(300);
    return startup.map((item) => ({ ...item }));
  });
  handle(CHANNELS.startupSetEnabled, async (_sender, id, on) => {
    await sleep(250);
    const item = startup.find((entry) => entry.id === id);
    if (!item?.toggleable || typeof on !== 'boolean') return false;
    item.disabled = !on;
    return true;
  });
  // A permissão de Automação da demonstração: pedida no primeiro clique, nunca negada.
  let loginGranted = false;
  const loginApps = LOGIN_APPS.map((entry) => ({ ...entry }));
  const loginList = (): LoginAppsDTO =>
    loginGranted ? { status: 'granted', apps: loginApps.map((entry) => ({ ...entry })) } : { status: 'unasked', apps: [] };
  handle(CHANNELS.loginApps, async (_sender, ask) => {
    if (ask === true) {
      await sleep(700);
      loginGranted = true;
    }
    return loginList();
  });
  handle(CHANNELS.loginAppSet, async (_sender, path, on) => {
    await sleep(300);
    const entry = loginGranted ? loginApps.find((candidate) => candidate.path === path) : undefined;
    if (entry && typeof on === 'boolean') entry.off = !on;
    return { done: !!entry, list: loginList() };
  });

  /** O nó de um caminho da conta de demonstração, e o rastro até ele. */
  const find = (path?: string): { node: Node; crumbs: Array<{ name: string; path: string }> } | null => {
    const parts = (path ?? HOME).replace(HOME, '').split('/').filter(Boolean);
    let node = tree;
    const crumbs = [{ name: tree.name, path: HOME }];
    for (const part of parts) {
      const next = node.children?.find((child) => child.name === part);
      if (!next) return null;
      node = next;
      crumbs.push({ name: part, path: `${crumbs[crumbs.length - 1].path}/${part}` });
    }
    return { node, crumbs };
  };
  const folderOf = (path?: string): DiskFolderDTO | null => {
    const found = find(path);
    if (!found) return null;
    const here = found.crumbs[found.crumbs.length - 1].path;
    return {
      path: here,
      crumbs: found.crumbs,
      size: found.node.size,
      entries: [...(found.node.children ?? [])]
        .sort((a, b) => b.size - a.size)
        .map((child) => ({ name: child.name, path: `${here}/${child.name}`, size: child.size, directory: !!child.children || !/\.[a-z0-9]{2,5}$/i.test(child.name) })),
      scannedAt: Date.now() - 4000,
      home: tree.size,
      disk: { total: Math.round(disk.total), free: Math.round(disk.free) },
    };
  };

  handle(CHANNELS.diskList, async (sender, path, options) => {
    const { cachedOnly, refresh } = (options ?? {}) as { cachedOnly?: boolean; refresh?: boolean };
    if (!measured || refresh) {
      if (cachedOnly) return null;
      const order = [...(tree.children ?? [])].reverse();
      let bytes = 0;
      for (const child of order) {
        for (let i = 0; i < 3; i++) {
          bytes += child.size / 3;
          send(sender, CHANNELS.diskProgress, { bytes, path: `${HOME}/${child.name}/${['…', 'Data', 'Cache'][i]}` });
          await sleep(60);
        }
      }
      measured = true;
    } else await sleep(40);
    return folderOf(typeof path === 'string' ? path : undefined);
  });

  handle(CHANNELS.diskTrash, async (_sender, path) => {
    if (typeof path !== 'string') return false;
    const parent = find(path.slice(0, path.lastIndexOf('/')));
    const name = path.slice(path.lastIndexOf('/') + 1);
    const index = parent?.node.children?.findIndex((child) => child.name === name) ?? -1;
    if (!parent || index < 0) return false;
    await sleep(500);
    const [gone] = parent.node.children!.splice(index, 1);
    // As pastas entre o item e a pasta pessoal descontam o que saiu; ele vai para a ~/.Trash,
    // que é da própria pasta pessoal: o total dela e o espaço livre ficam como estão.
    let node: Node = tree;
    for (const crumb of parent.crumbs.slice(1)) {
      node = node.children!.find((child) => child.name === crumb.name)!;
      node.size -= gone.size;
    }
    let trash = tree.children!.find((child) => child.name === '.Trash');
    if (!trash) tree.children!.push((trash = { name: '.Trash', size: 0, children: [] }));
    trash.children!.push(gone);
    trash.size += gone.size;
    return true;
  });

  handle(CHANNELS.aiScan, async (sender): Promise<AiScanDTO> => {
    // Um passo por coletor, como o scanner de verdade, em uns dois segundos.
    const total = COLLECTORS.length;
    for (let done = 0; done <= total; done++) {
      send(sender, CHANNELS.aiProgress, { done, total });
      if (done < total) await sleep(30 + ((done * 37) % 40));
    }
    return { scannedAt: Date.now(), items: aiItems, failed: [] };
  });

  handle(CHANNELS.aiRemove, async (_sender, ids): Promise<AiRemoveResultDTO> => {
    const asked = new Set(Array.isArray(ids) ? (ids as string[]) : []);
    const result: AiRemoveResultDTO = { removed: 0, freedSpace: 0, failed: [] };
    await sleep(900 + asked.size * 60);
    // Como o processo principal: o que está bloqueado ou só se mostra fica, com o motivo.
    for (const item of aiItems) {
      if (!asked.has(item.id)) continue;
      asked.delete(item.id);
      if (item.blocked || item.removal === 'none') {
        result.failed.push({ id: item.id, blocked: item.blocked });
        continue;
      }
      result.removed++;
      result.freedSpace += item.size;
    }
    for (const id of asked) result.failed.push({ id });
    const failed = new Set(result.failed.map((entry) => entry.id));
    aiItems = aiItems.filter((item) => failed.has(item.id) || !(Array.isArray(ids) && ids.includes(item.id)));
    return result;
  });

  handle(CHANNELS.maintenanceInfo, async () => {
    await sleep(200);
    return { purgeable: Math.round(maintenance.purgeable), snapshots: maintenance.snapshots, spotlight: true, noDsStore: maintenance.noDsStore };
  });
  handle(CHANNELS.maintenanceRun, async (_sender, task) => {
    await sleep(task === 'spotlight' ? 2200 : 1500);
    if (task === 'snapshots' && maintenance.snapshots.length > 0) {
      // Os snapshots eram parte do purgável: saem dele e voltam como espaço livre.
      maintenance.snapshots = [];
      disk.free += 11.4 * GB;
      maintenance.purgeable -= 11.4 * GB;
      whole.changedAt = Date.now();
    }
    return { success: true };
  });

  /** O volume de dados agora: o que está usado, menos os volumes do sistema. */
  const dataNow = () =>
    disk.total - disk.free - DEMO_VOLUMES.reduce((sum, volume) => sum + volume.inUse, 0) - DEMO_STRUCTURE;

  /** Tira até `amount` de dentro de um nó, das folhas para cima, para cada pasta seguir somando o que mostra. */
  const drain = (node: Node, amount: number): number => {
    if (amount <= 0) return 0;
    let taken = 0;
    if (node.children && node.children.length > 0) {
      for (const child of [...node.children].sort((a, b) => b.size - a.size)) {
        if (taken >= amount) break;
        taken += drain(child, amount - taken);
      }
    } else taken = Math.min(amount, node.size);
    node.size -= taken;
    return taken;
  };

  /** Tira até `amount` de uma pasta da árvore e das de cima dela; devolve o que tirou. */
  const shrinkIn = (roots: Node[], parts: string[], amount: number, above: Node[] = []) => {
    const chain: Node[] = [];
    let list: Node[] | undefined = roots;
    for (const part of parts) {
      const next: Node | undefined = list?.find((child) => child.name === part);
      if (!next) return 0;
      chain.push(next);
      list = next.children;
    }
    const taken = drain(chain[chain.length - 1], amount);
    for (const entry of [...above, ...chain.slice(0, -1)]) entry.size -= taken;
    return taken;
  };

  handle(CHANNELS.diskWhole, async (sender, options) => {
    const { measure, refresh } = wholeOptions(options);
    const lang = (process.env.MACLEANFY_LOCALE ?? '').startsWith('en') ? 'en' : 'pt';
    if (measure || refresh) {
      // O que a limpeza tirou sai das pastas onde ela mexe, para a medida nova fechar a conta.
      let left = whole.cleaned;
      left -= shrinkIn(outside, ['private', 'var', 'folders', 'x1', 'k2m9q7_d4z81r6wq0000gn', 'T'], left);
      left -= shrinkIn(outside, ['private', 'tmp', 'node-compile-cache'], left);
      for (const parts of [['Library', 'Caches'], ['Library', 'Application Support'], ['Downloads'], [L('Projetos', 'Projects')[lang]], ['Movies']]) {
        left -= shrinkIn(tree.children ?? [], parts, left, [tree]);
      }
      whole.cleaned = 0;
      const varFolder = userVarFolder(DEMO_TMP)!;
      const sizes = flatten(outside, DATA_ROOT);
      const changed = whole.changedAt ?? 0;

      if (refresh || !whole.outside || changed > whole.outside.at) {
        whole.outside = null;
        let bytes = 0;
        for (const node of outside) {
          bytes += node.size;
          send(sender, CHANNELS.diskWholeProgress, { phase: 'outside', bytes, path: `${DATA_ROOT}/${node.name}` });
          await sleep(110);
        }
        const top = outside.map((node) => ({ name: node.name, sameDevice: true, symlink: false, directory: true }));
        const users = [
          { name: 'Shared', sameDevice: true, symlink: false, directory: true },
          { name: 'ana', sameDevice: true, symlink: false, directory: true },
        ];
        const operands = outsideOperands(top, users, 'ana', HOME);
        whole.outside = classifyOutside(sizes, operands, outsideCarves(DATA_ROOT, varFolder, sizes), [], Date.now());
        send(sender, CHANNELS.diskWholeProgress, { phase: 'outside', bytes: whole.outside.total, path: '', done: true });
      }
      if (refresh || !measured || changed > (whole.homeAt ?? 0)) {
        let bytes = 0;
        for (const child of [...(tree.children ?? [])].reverse()) {
          bytes += child.size;
          send(sender, CHANNELS.diskWholeProgress, { phase: 'home', bytes, path: `${HOME}/${child.name}` });
          await sleep(70);
        }
        measured = true;
        whole.homeAt = Date.now();
        send(sender, CHANNELS.diskWholeProgress, { phase: 'home', bytes: tree.size, path: '', done: true });
      }
      whole.dataAtMeasure = dataNow();
    }

    const data = dataNow();
    const container: ApfsContainer = {
      reference: 'disk3',
      ceiling: Math.round(disk.total),
      free: Math.round(disk.free),
      volumes: [...DEMO_VOLUMES, { device: 'disk3s5', name: 'Macintosh HD - Data', roles: ['Data'], inUse: data }].map((volume) => ({
        ...volume,
        inUse: Math.round(volume.inUse),
      })),
    };
    const homeSizes = measured ? flatten(tree.children ?? [], HOME, new Map([[HOME, Math.round(tree.size)]])) : null;
    return assemble({
      apfs: { container, system: 'disk3s1s1', data: 'disk3s5' },
      statfs: { total: container.ceiling, free: container.free, dataUsed: null },
      volumeName: disk.volumeName,
      purgeable: Math.round(maintenance.purgeable),
      snapshots: maintenance.snapshots,
      outside: whole.outside,
      home: homeSizes
        ? { bytes: Math.round(tree.size), shares: carveHome(homeSizes, HOME, []), partial: false, at: whole.homeAt ?? Date.now() - 4000 }
        : null,
      homeOnData: true,
      homePath: HOME,
      phases: { outside: whole.outside ? 'done' : 'idle', home: measured ? 'done' : 'idle' },
      dataAtMeasure: whole.dataAtMeasure,
      changedAt: whole.changedAt,
      otherAccounts: 0,
      fullDiskAccess: true,
      visible: (path) => visiblePath(path, DEFAULT_FIRMLINKS),
    });
  });
  handle(CHANNELS.maintenanceNoDsStore, async (_sender, on) => {
    await sleep(300);
    maintenance.noDsStore = on === true;
    return { success: true };
  });

  // Nada sai do app: Finder, Ajustes, navegador e área de transferência ficam quietos.
  for (const channel of [
    CHANNELS.reveal,
    CHANNELS.openExternal,
    CHANNELS.openFullDiskAccess,
    CHANNELS.openLoginItems,
    CHANNELS.openAutomation,
    CHANNELS.openActivityMonitor,
    CHANNELS.copyPixCode,
    CHANNELS.agentsCopy,
  ]) {
    handle(channel, () => undefined);
  }
  handle(CHANNELS.agentsInfo, () => ({
    command: 'claude mcp add --scope user macleanfy -- "/Applications/MacleanFy.app/Contents/Resources/bin/macleanfy-mcp"',
    listening: true,
  }))
}
