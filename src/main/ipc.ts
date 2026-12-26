import {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  nativeImage,
  shell,
  type IpcMainInvokeEvent,
  type WebContents,
} from 'electron';
import electronUpdater from 'electron-updater';
import { lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CATEGORIES, type CategoryId } from '../core/types';
import { listInstalledApps, uninstallApps, type AppInfo } from '../core/apps';
import { validatePathSafety } from '../core/utils/fs';
import {
  CHANNELS,
  type CleanOptions,
  type CleanSelection,
  type InstalledAppDTO,
  type MaintenanceTask,
  type StartupItemDTO,
  type UninstallResultDTO,
  type UpdateState,
} from '../shared/api';
import { SUPPORT, isPixOption } from '../shared/support';
import { agentsInfo } from './agents';
import { COLLECTORS } from './ai/collectors';
import { createContext } from './ai/context';
import { AiScanner } from './ai/scanner';
import { DiskMap } from './disk';
import { Engine } from './engine';
import { HistoryStore } from './history';
import { defaultMemoryDeps, MemoryWatch } from './perf/memory';
import { PerformanceMonitor } from './perf/monitor';
import { LoginApps, signerOf } from './login-apps';
import { listStartupItems, readStartupPlists, setStartupEnabled } from './startup';
import { removalScript, systemFilesOf, type SystemFile } from './system-files';
import { getMaintenanceInfo, getSystemInfo, hasFullDiskAccess, runAsAdmin, runMaintenance, setNoDsStore } from './system';
import { WholeDisk, wholeOptions } from './whole-disk';
import { Updater } from './updater';
import { firstLaunchOf } from './whats-new';

const FULL_DISK_ACCESS_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles';
const ACTIVITY_MONITOR = '/System/Applications/Utilities/Activity Monitor.app';
const LOGIN_ITEMS_URL = 'x-apple.systempreferences:com.apple.LoginItems-Settings.extension';
const AUTOMATION_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation';

/** A primeira busca por versão nova espera o app assentar; depois, uma por dia enquanto ele estiver aberto. */
const UPDATE_FIRST_CHECK_MS = 10 * 1000;
const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * Ferramenta de desenvolvimento: `MACLEANFY_UPDATE_DEMO=available pnpm start` mostra uma
 * etapa da atualização rodando do código-fonte, para conferir e fotografar as telas.
 * Nunca vale no app empacotado.
 */
function demoUpdate(step: string | undefined): UpdateState | null {
  const version = '9.9.9';
  switch (step) {
    case 'checking':
    case 'error':
      return { status: step };
    case 'current':
      return { status: 'current', checkedAt: Date.now() };
    case 'available':
    case 'ready':
      return { status: step, version };
    case 'downloading':
      return { status: 'downloading', version, transferred: 48_300_000, total: 117_600_000 };
    default:
      return null;
  }
}

/** O ícone aparece a 38px; o dobro cobre telas Retina. */
const APP_ICON_SIZE = { width: 76, height: 76 };

/**
 * Só o que o próprio app aponta: o repositório, o projeto de origem, quem o desenvolve (perfil e
 * outro app) e a doação.
 */
const EXTERNAL_ALLOWLIST = [
  'https://github.com/',
  'https://www.linkedin.com/in/meigston/',
  'https://airdroidfy.com/',
  SUPPORT.stripe,
];

function isCategoryId(value: unknown): value is CategoryId {
  return typeof value === 'string' && value in CATEGORIES;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

export function isAllowedExternal(url: string): boolean {
  return EXTERNAL_ALLOWLIST.some((prefix) => url.startsWith(prefix));
}

/** O que a interface divide com os agentes de IA (src/main/agents). */
export interface IpcServices {
  disk: DiskMap;
  whole: WholeDisk;
  history: HistoryStore;
}

export function registerIpc(): IpcServices {
  const engine = new Engine();
  const performance = new PerformanceMonitor();
  // A memória por app e o encerrar. O próprio app e os processos dele nunca entram no que se encerra.
  const memory = new MemoryWatch(defaultMemoryDeps(() => [process.pid, ...app.getAppMetrics().map((metric) => metric.pid)]));
  const history = new HistoryStore(join(app.getPath('userData'), 'history.json'));
  const rendererFile = pathToFileURL(join(__dirname, '../renderer/index.html')).href;

  // Apps devolvidos pela última listagem, por caminho do bundle, e o que cada um deixou em /Library.
  let knownApps = new Map<string, AppInfo>();
  let knownSystem = new Map<string, Array<SystemFile & { size: number }>>();
  // Itens de inicialização da última listagem: só eles podem ser mostrados no Finder, ligados e desligados.
  let knownStartup = new Map<string, StartupItemDTO>();
  // A permissão do System Events é do app instalado; rodando do código-fonte, quem pede é o Electron.
  const loginApps = new LoginApps(
    join(app.getPath('userData'), app.isPackaged ? 'login-apps.json' : 'login-apps-dev.json'),
    signerOf(resolve(app.getPath('exe'), '../../..'))
  );
  // O mapa do espaço da conta, e o que a última pasta listada mostrou.
  const disk = new DiskMap();
  let knownDisk = new Map<string, number>();
  // O disco inteiro: os volumes do APFS na hora, e o volume de dados separado pelo du.
  const whole = new WholeDisk(disk, { fullDiskAccess: hasFullDiskAccess });
  app.on('will-quit', () => {
    whole.cancel();
    disk.cancel();
  });
  // O que as ferramentas de IA deixaram no disco; sai só pela Lixeira ou pelo git, e não entra no histórico.
  const ai = new AiScanner(COLLECTORS, () => createContext({ trash: (path) => shell.trashItem(path) }));

  // Rodando do código-fonte não há instalação para atualizar: o atualizador fica inerte.
  const updater = new Updater(app.isPackaged ? electronUpdater.autoUpdater : null, (state) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(CHANNELS.updateChanged, state);
    }
  });
  const updateDemo = app.isPackaged ? null : demoUpdate(process.env.MACLEANFY_UPDATE_DEMO);
  if (app.isPackaged) {
    setTimeout(() => updater.check(false), UPDATE_FIRST_CHECK_MS);
    setInterval(() => updater.check(false), UPDATE_CHECK_INTERVAL_MS);
  }

  /** Recusa chamadas que não venham da página do próprio app. */
  function handle<Args extends unknown[], Result>(
    channel: string,
    listener: (sender: WebContents, ...args: Args) => Promise<Result> | Result
  ): void {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      const url = event.senderFrame?.url ?? '';
      const devUrl = process.env.ELECTRON_RENDERER_URL;
      const trusted = url.startsWith(rendererFile) || (!!devUrl && url.startsWith(devUrl));
      if (!trusted) throw new Error(`Blocked IPC from ${url}`);
      return listener(event.sender, ...(args as Args));
    });
  }

  handle(CHANNELS.systemInfo, () => getSystemInfo());
  handle(CHANNELS.historyGet, () => history.read());
  // A resposta vale para o processo inteiro: recarregar a página com o aviso aberto o mostra de novo.
  // Rodando do código-fonte, a pasta de dados é a mesma do app instalado; ali o aviso só abre com
  // MACLEANFY_WHATS_NEW, para não gastar a primeira abertura do app de verdade nem cobrir capturas.
  let whatsNew: Promise<string | null> | undefined;
  handle(CHANNELS.whatsNew, () =>
    app.isPackaged
      ? (whatsNew ??= firstLaunchOf(app.getVersion(), join(app.getPath('userData'), 'last-version')))
      : (process.env.MACLEANFY_WHATS_NEW ?? null)
  );

  handle(CHANNELS.updateState, () => updateDemo ?? updater.current());
  handle(CHANNELS.updateCheck, () => updater.check(true));
  handle(CHANNELS.updateDownload, () => updater.download());
  handle(CHANNELS.updateInstall, () => updater.install());

  handle(CHANNELS.scanRun, (sender, categoryIds?: unknown) => {
    const ids = Array.isArray(categoryIds) ? categoryIds.filter(isCategoryId) : undefined;
    return engine.scan(ids, (progress) => {
      if (!sender.isDestroyed()) sender.send(CHANNELS.scanProgress, progress);
    });
  });

  handle(CHANNELS.cleanRun, async (sender, selection: unknown, options?: CleanOptions) => {
    const valid: CleanSelection[] = (Array.isArray(selection) ? selection : []).filter(
      (entry): entry is CleanSelection => isCategoryId(entry?.categoryId) && isStringArray(entry?.paths)
    );

    const summary = await engine.clean(valid, { dryRun: options?.dryRun === true }, (progress) => {
      if (!sender.isDestroyed()) sender.send(CHANNELS.cleanProgress, progress);
    });

    if (!summary.dryRun && summary.totalCleanedItems > 0) {
      whole.markChanged();
      await history.add({
        kind: 'clean',
        freedSpace: summary.totalFreedSpace,
        items: summary.totalCleanedItems,
        labels: summary.results.filter((r) => r.cleanedItems > 0).map((r) => r.categoryId),
      });
    }
    return summary;
  });

  handle(CHANNELS.appsList, async (sender): Promise<InstalledAppDTO[]> => {
    const apps = await listInstalledApps({
      onProgress: (completed, total) => {
        if (!sender.isDestroyed()) sender.send(CHANNELS.appsProgress, { completed, total });
      },
    });

    // O próprio MacleanFy não entra na lista de desinstalação.
    const self = app.getPath('exe');
    const listed = apps.filter((info) => !self.startsWith(info.path + '/'));
    knownApps = new Map(listed.map((info) => [info.path, info]));

    // Só arquivos comuns: um link ou uma pasta no lugar de um plist não é apagado.
    const plists = await readStartupPlists().catch(() => []);
    knownSystem = new Map(
      await Promise.all(
        listed.map(async (info) => {
          const files = await Promise.all(
            systemFilesOf(info, plists).map(async (file) => {
              const stats = await lstat(file.path).catch(() => null);
              return stats?.isFile() ? [{ ...file, size: stats.size }] : [];
            })
          );
          return [info.path, files.flat()] as const;
        })
      )
    );

    return Promise.all(
      listed.map(async (info) => {
        const system = (knownSystem.get(info.path) ?? []).map(({ path, size }) => ({ path, size }));
        return {
          name: info.name,
          path: info.path,
          size: info.size,
          related: info.related,
          system,
          totalSize: info.totalSize + system.reduce((sum, file) => sum + file.size, 0),
          // Miniatura do Quick Look: o app.getFileIcon devolve o ícone genérico para bundles.
          icon: await nativeImage
            .createThumbnailFromPath(info.path, APP_ICON_SIZE)
            .then((image) => image.toDataURL())
            .catch(() => undefined),
        };
      })
    );
  });

  handle(CHANNELS.appsUninstall, async (_sender, appPaths: unknown, options: unknown): Promise<UninstallResultDTO> => {
    const apps = (isStringArray(appPaths) ? appPaths : [])
      .map((path) => knownApps.get(path))
      .filter((info): info is AppInfo => info !== undefined);
    const keepPersonal = (options as { keepPersonal?: unknown } | undefined)?.keepPersonal === true;

    // Desinstalar manda para a Lixeira: dá para voltar atrás até esvaziá-la.
    const result: UninstallResultDTO = await uninstallApps(
      apps,
      async (path) => {
        await shell.trashItem(path);
        return true;
      },
      { keepPersonal }
    );

    const removed = apps.filter((info) => !result.errors.includes(info.name));

    // O que ficou em /Library só sai como root, e de vez: o macOS não deixa mandar para a Lixeira.
    const system = removed.flatMap((info) => knownSystem.get(info.path) ?? []);
    if (system.length > 0) {
      const outcome = await runAsAdmin(removalScript(system, process.getuid?.() ?? -1));
      result.system = outcome.success ? { removed: system.length, kept: 0 } : { removed: 0, kept: system.length };
      if (outcome.success) result.freedSpace += system.reduce((sum, file) => sum + file.size, 0);
    }

    for (const info of removed) {
      knownApps.delete(info.path);
      knownSystem.delete(info.path);
    }

    if (result.uninstalled > 0) {
      whole.markChanged();
      await history.add({
        kind: 'uninstall',
        freedSpace: result.freedSpace,
        items: result.uninstalled,
        labels: removed.map((info) => info.name),
      });
    }
    return result;
  });

  handle(CHANNELS.performanceSample, () => performance.sample());
  handle(CHANNELS.performanceMemory, () => memory.read());
  // Não entra no histórico: memória não é espaço em disco.
  handle(CHANNELS.performanceEnd, (_sender, request: unknown) => memory.end(request));
  // Os processos da própria conta saem pela lista de Desempenho; o Monitor de Atividade fica para o resto, que pede a senha.
  handle(CHANNELS.openActivityMonitor, async () => {
    await shell.openPath(ACTIVITY_MONITOR);
  });
  handle(CHANNELS.diskList, async (sender, path: unknown, options: unknown) => {
    const { refresh, cachedOnly } = (options ?? {}) as { refresh?: unknown; cachedOnly?: unknown };
    const folder = await disk.list(
      typeof path === 'string' ? path : undefined,
      { refresh: refresh === true, cachedOnly: cachedOnly === true },
      (progress) => {
        if (!sender.isDestroyed()) sender.send(CHANNELS.diskProgress, progress);
      }
    );
    if (folder) knownDisk = new Map(folder.entries.map((entry) => [entry.path, entry.size]));
    return folder;
  });

  // Vai para a Lixeira, de onde dá para trazer de volta.
  handle(CHANNELS.diskTrash, async (_sender, path: unknown) => {
    if (typeof path !== 'string' || !knownDisk.has(path) || !disk.canTrash(path) || validatePathSafety(path) !== null) {
      return false;
    }
    await shell.trashItem(path);
    disk.remove(path, knownDisk.get(path) ?? 0);
    knownDisk.delete(path);
    return true;
  });

  handle(CHANNELS.aiScan, (sender) =>
    ai.scan((progress) => {
      if (!sender.isDestroyed()) sender.send(CHANNELS.aiProgress, progress);
    })
  );
  handle(CHANNELS.aiRemove, async (_sender, ids: unknown) => {
    const result = await ai.remove(isStringArray(ids) ? ids : []);
    if (result.removed > 0) whole.markChanged();
    return result;
  });
  handle(CHANNELS.diskWhole, (sender, options: unknown) =>
    whole.read(wholeOptions(options), (progress) => {
      if (!sender.isDestroyed()) sender.send(CHANNELS.diskWholeProgress, progress);
    })
  );

  handle(CHANNELS.startupList, async () => {
    const items = await listStartupItems();
    knownStartup = new Map(items.map((item) => [item.id, item]));
    return items;
  });
  handle(CHANNELS.startupSetEnabled, async (_sender, id: unknown, on: unknown) => {
    const item = typeof id === 'string' ? knownStartup.get(id) : undefined;
    if (!item?.toggleable || typeof on !== 'boolean') return false;
    const done = await setStartupEnabled(item.label, on);
    if (done) knownStartup.set(item.id, { ...item, disabled: !on });
    return done;
  });
  handle(CHANNELS.loginApps, (_sender, ask: unknown) => loginApps.list(ask === true));
  handle(CHANNELS.loginAppSet, async (_sender, path: unknown, on: unknown) =>
    typeof path === 'string' && typeof on === 'boolean'
      ? loginApps.set(path, on)
      : { done: false, list: await loginApps.list() }
  );
  // O que o app não desliga sozinho fica com os Ajustes, que pedem a senha quando precisa.
  handle(CHANNELS.openLoginItems, () => shell.openExternal(LOGIN_ITEMS_URL));
  handle(CHANNELS.openAutomation, () => shell.openExternal(AUTOMATION_URL));

  handle(CHANNELS.maintenanceInfo, () => getMaintenanceInfo());
  handle(CHANNELS.maintenanceRun, async (_sender, task: MaintenanceTask) => {
    const result = await runMaintenance(task);
    if (task === 'snapshots' && result.success) whole.markChanged();
    return result;
  });
  handle(CHANNELS.maintenanceNoDsStore, (_sender, on: unknown) => setNoDsStore(on === true));

  handle(CHANNELS.openFullDiskAccess, () => shell.openExternal(FULL_DISK_ACCESS_URL));

  handle(CHANNELS.openExternal, async (_sender, url: unknown) => {
    if (typeof url === 'string' && isAllowedExternal(url)) await shell.openExternal(url);
  });

  // A interface não manda texto para a área de transferência: só diz qual dos códigos do app quer.
  handle(CHANNELS.copyPixCode, (_sender, option: unknown) => {
    if (isPixOption(option)) clipboard.writeText(SUPPORT.pix[option]);
  });

  handle(CHANNELS.agentsInfo, () => agentsInfo());
  // Como o Pix: a interface não manda texto para a área de transferência, só pede o comando.
  handle(CHANNELS.agentsCopy, () => {
    const { command } = agentsInfo();
    if (command) clipboard.writeText(command);
  });

  handle(CHANNELS.reveal, (_sender, path: unknown) => {
    if (typeof path !== 'string') return;
    const isRelated = [...knownApps.values()].some((info) => info.related.some((r) => r.path === path));
    const isSystem = [...knownSystem.values()].some((files) => files.some((file) => file.path === path));
    if (engine.knows(path) || knownApps.has(path) || isRelated || isSystem || [...knownStartup.values()].some((item) => item.path === path) || loginApps.knows(path) || knownDisk.has(path) || ai.knows(path) || whole.knows(path)) {
      shell.showItemInFolder(path);
    }
  });

  return { disk, whole, history };
}
