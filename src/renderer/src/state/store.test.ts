import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AiItemDTO,
  AiScanDTO,
  CleanSummaryDTO,
  InstalledAppDTO,
  SystemInfo,
  UninstallResultDTO,
} from '../../../shared/api';

// O store lê window ao carregar (a rota inicial) e fala com o processo principal por window.macleanfy.
const bridge = vi.hoisted(() => {
  const bridge = {
    ai: { remove: vi.fn(), scan: vi.fn() },
    apps: { list: vi.fn(), uninstall: vi.fn() },
    clean: { run: vi.fn() },
    scan: { run: vi.fn() },
    system: { info: vi.fn<() => Promise<SystemInfo | null>>(async () => null) },
    history: { get: vi.fn(async () => null) },
  };
  Object.assign(globalThis, { window: { location: { hash: '' }, macleanfy: bridge } });
  return bridge;
});

import { useStore } from './store';

const DAY = 24 * 60 * 60 * 1000;

/** Deixa correr tudo o que já está na fila: as releituras com `void` terminam antes da conferência. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Uma Promise que o teste resolve ou rejeita quando quiser. */
function manual<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function systemWith(free: number): SystemInfo {
  return {
    appVersion: '0.1.6',
    osVersion: '26.3',
    locale: 'pt-BR',
    modelName: 'MacBook Pro',
    chip: 'Apple M3',
    memory: '16 GB',
    disk: { volumeName: 'Macintosh HD', total: 494.38e9, free },
    fullDiskAccess: true,
  };
}

const SUMMARY: CleanSummaryDTO = { results: [], totalFreedSpace: 0, totalCleanedItems: 0, totalErrors: 0, dryRun: false };
const UNINSTALLED: UninstallResultDTO = { uninstalled: 1, freedSpace: 1000, errors: [] };
const APPS: InstalledAppDTO[] = [];

/** Começa cada caso sem releitura pendente do anterior e com as contagens zeradas. */
async function settle() {
  await flush();
  vi.clearAllMocks();
  bridge.system.info.mockImplementation(async () => null);
}

function item(id: string, fields: Partial<AiItemDTO> = {}): AiItemDTO {
  return {
    id,
    tool: 'codex',
    kind: 'sessions',
    label: id,
    project: null,
    path: `/Users/ana/${id}`,
    size: 1000,
    count: 1,
    lastUsed: Date.now() - 60 * DAY,
    confidence: 'high',
    heat: 'cold',
    safety: 'moderate',
    removal: 'trash',
    ...fields,
  };
}

function load(items: AiItemDTO[], selected: string[] = []) {
  const ai: AiScanDTO = { scannedAt: Date.now(), items, failed: [] };
  useStore.setState({ ai, aiSelection: new Set(selected) });
}

describe('selectColdAi', () => {
  beforeEach(() => load([]));

  it('ticks only what is known to be cold', () => {
    load([
      item('session'),
      item('hf-model', { tool: 'hugging-face', kind: 'model', confidence: 'low', hint: 'redownload' }),
      item('never-loaded', { tool: 'lm-studio', kind: 'model', confidence: 'low', hint: 'never-loaded' }),
      item('images', { hint: 'generated-images' }),
      item('old-runtime', { tool: 'playwright', kind: 'runtime', confidence: 'low', junk: 'old-version' }),
      item('hot', { heat: 'hot' }),
    ]);
    useStore.getState().selectColdAi();
    expect([...useStore.getState().aiSelection].sort()).toEqual(['never-loaded', 'old-runtime', 'session']);
  });

  it('still lets the person tick a download-dated model by hand', () => {
    load([item('hf-model', { tool: 'hugging-face', kind: 'model', confidence: 'low' })]);
    useStore.getState().toggleAiItem('hf-model');
    expect(useStore.getState().aiSelection.has('hf-model')).toBe(true);
  });
});

describe('removeAiSelected', () => {
  it('reports a failed removal instead of throwing, and keeps the list and the selection', async () => {
    load([item('a'), item('b')], ['a', 'b']);
    bridge.ai.remove.mockRejectedValueOnce(new Error('IPC gone'));

    const result = await useStore.getState().removeAiSelected();

    expect(result).toEqual({ removed: 0, freedSpace: 0, failed: [{ id: 'a' }, { id: 'b' }], error: true });
    expect(useStore.getState().ai?.items.map((entry) => entry.id)).toEqual(['a', 'b']);
    expect([...useStore.getState().aiSelection]).toEqual(['a', 'b']);
  });

  it('drops what went and keeps what stayed with its new lock', async () => {
    load([item('a'), item('b'), item('c')], ['a', 'b']);
    bridge.ai.remove.mockResolvedValueOnce({ removed: 1, freedSpace: 1000, failed: [{ id: 'b', blocked: 'app-open' }] });

    const result = await useStore.getState().removeAiSelected();

    expect(result.error).toBeUndefined();
    const items = useStore.getState().ai?.items ?? [];
    expect(items.map((entry) => entry.id)).toEqual(['b', 'c']);
    expect(items[0]).toMatchObject({ blocked: 'app-open', heat: 'cold' });
    expect(useStore.getState().aiSelection.size).toBe(0);
  });

  it('reads the disk again even when the removal never answered', async () => {
    await settle();
    load([item('a')], ['a']);
    bridge.ai.remove.mockRejectedValueOnce(new Error('IPC gone'));

    await useStore.getState().removeAiSelected();
    await flush();

    expect(bridge.system.info).toHaveBeenCalledTimes(1);
  });
});

describe('refresh', () => {
  beforeEach(settle);

  it('folds calls made during a reading into one more reading, with the latest value', async () => {
    const first = manual<SystemInfo>();
    const second = manual<SystemInfo>();
    bridge.system.info.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);

    const calls = [useStore.getState().refresh(), useStore.getState().refresh(), useStore.getState().refresh()];
    expect(bridge.system.info).toHaveBeenCalledTimes(1);

    first.resolve(systemWith(38.2e9));
    await flush();
    expect(bridge.system.info).toHaveBeenCalledTimes(2);

    second.resolve(systemWith(49.6e9));
    await Promise.all(calls);
    expect(bridge.system.info).toHaveBeenCalledTimes(2);
    expect(useStore.getState().system?.disk.free).toBe(49.6e9);

    // Tudo resolvido: um pedido novo lê de novo, sem ficar preso à leitura que acabou.
    await useStore.getState().refresh();
    expect(bridge.system.info).toHaveBeenCalledTimes(3);
  });

  it('never throws, and a failed reading keeps the previous one', async () => {
    const previous = systemWith(38.2e9);
    useStore.setState({ system: previous });
    bridge.system.info.mockRejectedValueOnce(new Error('IPC gone'));

    await expect(useStore.getState().refresh()).resolves.toBeUndefined();
    expect(useStore.getState().system).toBe(previous);
  });
});

describe('health card reads around a scan', () => {
  beforeEach(settle);

  it('reads at the start and at the end', async () => {
    const run = manual<void>();
    bridge.scan.run.mockImplementationOnce(() => run.promise);

    const scanning = useStore.getState().scan(['trash']);
    await flush();
    expect(bridge.system.info).toHaveBeenCalledTimes(1);

    run.resolve();
    await scanning;
    expect(bridge.system.info).toHaveBeenCalledTimes(2);
    expect(useStore.getState().scanning).toBe(false);
  });

  it('reads at the end when the scan fails, and still rejects', async () => {
    const run = manual<void>();
    bridge.scan.run.mockImplementationOnce(() => run.promise);

    const scanning = useStore.getState().scan(['trash']);
    await flush();
    expect(bridge.system.info).toHaveBeenCalledTimes(1);

    run.reject(new Error('scan failed'));
    await expect(scanning).rejects.toThrow('scan failed');
    expect(bridge.system.info).toHaveBeenCalledTimes(2);
    expect(useStore.getState().scanning).toBe(false);
  });
});

describe('health card reads around the app and AI lists', () => {
  beforeEach(settle);

  it('loadApps reads at the start and at the end', async () => {
    const list = manual<InstalledAppDTO[]>();
    bridge.apps.list.mockImplementationOnce(() => list.promise);

    const loading = useStore.getState().loadApps();
    await flush();
    expect(bridge.system.info).toHaveBeenCalledTimes(1);

    list.resolve(APPS);
    await loading;
    await flush();
    expect(bridge.system.info).toHaveBeenCalledTimes(2);
  });

  it('loadAi reads at the start and at the end, also when the scan fails', async () => {
    const scan = manual<AiScanDTO>();
    bridge.ai.scan.mockImplementationOnce(() => scan.promise);

    const loading = useStore.getState().loadAi();
    await flush();
    expect(bridge.system.info).toHaveBeenCalledTimes(1);

    scan.reject(new Error('IPC gone'));
    await loading;
    await flush();
    expect(bridge.system.info).toHaveBeenCalledTimes(2);
    expect(useStore.getState().aiError).toBe(true);
  });
});

describe('health card reads after a cleanup', () => {
  beforeEach(settle);

  it('reads after cleaning, on top of the scan it starts', async () => {
    const run = manual<void>();
    bridge.scan.run.mockImplementationOnce(() => run.promise);
    bridge.clean.run.mockResolvedValueOnce(SUMMARY);
    useStore.setState({ selection: { trash: new Set(['/Users/ana/.Trash/a']) } });

    await useStore.getState().clean(['trash'], false);
    await flush();
    expect(bridge.scan.run).toHaveBeenCalledWith(['trash']);
    // A do começo da análise e a da limpeza, que chegou durante ela e virou mais uma.
    expect(bridge.system.info).toHaveBeenCalledTimes(2);

    run.resolve();
    await flush();
    expect(bridge.system.info).toHaveBeenCalledTimes(3);
  });

  it('does not scan nor read after a dry run', async () => {
    bridge.clean.run.mockResolvedValueOnce({ ...SUMMARY, dryRun: true });

    await useStore.getState().clean(['trash'], true);
    await flush();
    expect(bridge.scan.run).not.toHaveBeenCalled();
    expect(bridge.system.info).not.toHaveBeenCalled();
  });

  it('reads when the cleanup fails', async () => {
    bridge.clean.run.mockRejectedValueOnce(new Error('clean failed'));

    await expect(useStore.getState().clean(['trash'], false)).rejects.toThrow('clean failed');
    await flush();
    expect(bridge.scan.run).not.toHaveBeenCalled();
    expect(bridge.system.info).toHaveBeenCalledTimes(1);
  });
});

describe('health card reads after an uninstall', () => {
  beforeEach(settle);

  it('reads after uninstalling, and lists the apps again', async () => {
    bridge.apps.uninstall.mockResolvedValueOnce(UNINSTALLED);
    bridge.apps.list.mockResolvedValueOnce(APPS);

    await expect(useStore.getState().uninstallSelected()).resolves.toBe(UNINSTALLED);
    await flush();
    expect(bridge.apps.list).toHaveBeenCalledTimes(1);
    expect(bridge.system.info).toHaveBeenCalled();
  });

  it('reads when the uninstall never answered, and still rejects', async () => {
    bridge.apps.uninstall.mockRejectedValueOnce(new Error('IPC gone'));

    await expect(useStore.getState().uninstallSelected()).rejects.toThrow('IPC gone');
    await flush();
    expect(bridge.apps.list).not.toHaveBeenCalled();
    expect(bridge.system.info).toHaveBeenCalledTimes(1);
  });
});

describe('whole disk from the overview card', () => {
  it('goes to the disk screen once, asking it to measure', () => {
    useStore.setState({ route: 'overview', diskIntent: null });
    useStore.getState().openWholeDisk();
    expect(useStore.getState().route).toBe('disk');
    expect(useStore.getState().consumeDiskIntent()).toBe('whole');
    expect(useStore.getState().consumeDiskIntent()).toBeNull();
  });
});

describe('memory list busy flag', () => {
  it('starts off, and turns on and off', () => {
    expect(useStore.getState().memoryBusy).toBe(false);
    useStore.getState().setMemoryBusy(true);
    expect(useStore.getState().memoryBusy).toBe(true);
    useStore.getState().setMemoryBusy(false);
    expect(useStore.getState().memoryBusy).toBe(false);
  });
});
