import { describe, expect, it, vi } from 'vitest';
import type { AiItemDTO, AiScanDTO, CleanSelection, ScanResultDTO, WholeDiskDTO } from '../../shared/api';
import { isAgentPending, type AgentRequest } from '../../shared/agents';
import { AgentService, type AgentDeps, type Approval } from './service';

const GB = 1e9;

function scanResult(): ScanResultDTO[] {
  return [
    {
      categoryId: 'project-caches',
      totalSize: 9 * GB,
      items: [
        { path: '/u/a/.angular/cache', name: 'a · .angular/cache', size: 6 * GB, isDirectory: true },
        { path: '/u/b/.angular/cache', name: 'b · .angular/cache', size: 2 * GB, isDirectory: true },
        { path: '/u/c/.next/cache', name: 'c · .next/cache', size: 1 * GB, isDirectory: true, flags: ['running'] },
      ],
    },
    { categoryId: 'trash', totalSize: 0, items: [] },
  ];
}

function aiItem(id: string, extra: Partial<AiItemDTO> = {}): AiItemDTO {
  return {
    id,
    tool: 'claude-code',
    kind: 'worktree',
    label: id,
    project: null,
    path: `/u/${id}`,
    size: GB,
    count: 1,
    lastUsed: 0,
    confidence: 'high',
    heat: 'cold',
    safety: 'safe',
    removal: 'trash',
    ...extra,
  } as AiItemDTO;
}

function setup(overrides: Partial<AgentDeps> = {}) {
  const approvals: Approval[] = [];
  const cleaned: CleanSelection[][] = [];
  let answer = true;
  const deps: AgentDeps = {
    engine: {
      scan: vi.fn(async () => scanResult()),
      clean: vi.fn(async (selection: CleanSelection[], options) => {
        if (!options.dryRun) cleaned.push(selection);
        const bytes = selection.flatMap((s) => s.paths).length * GB;
        return {
          results: selection.map((s) => ({ categoryId: s.categoryId, cleanedItems: s.paths.length, freedSpace: s.paths.length * GB, errors: [] })),
          totalFreedSpace: bytes,
          totalCleanedItems: selection.flatMap((s) => s.paths).length,
          totalErrors: 0,
          dryRun: options.dryRun === true,
        };
      }),
    },
    ai: {
      scan: vi.fn(async (): Promise<AiScanDTO> => ({
        scannedAt: 1,
        failed: [],
        items: [aiItem('frio'), aiItem('aberto', { blocked: 'in-use' }), aiItem('so-mostra', { removal: 'none', hint: 'tmp-cleaner' })],
      })),
      remove: vi.fn(async (ids: readonly string[]) => ({ removed: ids.length, freedSpace: ids.length * GB, failed: [] })),
    },
    disk: { list: vi.fn(async () => null) },
    whole: { read: vi.fn(), markChanged: vi.fn() },
    history: { read: vi.fn(), add: vi.fn(async () => ({ since: 0, totalFreedSpace: 0, totalItems: 0, entries: [] })) },
    systemInfo: vi.fn(),
    approve: vi.fn(async (request: Approval) => {
      approvals.push(request);
      return answer;
    }),
    version: '9.9.9',
    dev: false,
    ...overrides,
  } as AgentDeps;
  const service = new AgentService(deps);
  let id = 1;
  const call = (method: AgentRequest['method'], params: Record<string, unknown> = {}, client = 'claude-code') =>
    service.handle({ id: id++, method, params, client });
  return { service, deps, call, approvals, cleaned, deny: () => (answer = false) };
}

describe('AgentService', () => {
  it('summarizes a scan, biggest category first, with the open items counted', async () => {
    const { call } = setup();
    const result = (await call('scan', { categories: ['project-caches', 'trash'] })) as {
      categories: Array<{ id: string; total: number; count: number; running: number; top: unknown[] }>;
    };
    expect(result.categories.map((c) => c.id)).toEqual(['project-caches', 'trash']);
    expect(result.categories[0]).toMatchObject({ total: 9 * GB, count: 3, running: 1 });
  });

  it('tells an unmeasured category from an empty one, in the scan and in its list', async () => {
    const { call } = setup({
      engine: {
        scan: vi.fn(async (): Promise<ScanResultDTO[]> => [
          { categoryId: 'docker', totalSize: 0, items: [], unmeasured: { reason: 'docker-off', occupied: 62 * GB } },
          { categoryId: 'trash', totalSize: 0, items: [] },
        ]),
        clean: vi.fn(),
      },
    });
    const { categories } = (await call('scan')) as { categories: Array<{ id: string; unmeasured?: unknown }> };
    const unmeasured = { reason: 'docker-off', occupied: 62 * GB, message: expect.stringContaining('Docker está desligado') };
    expect(categories.find((c) => c.id === 'docker')!.unmeasured).toEqual(unmeasured);
    expect(categories.find((c) => c.id === 'trash')).not.toHaveProperty('unmeasured');
    expect(await call('items', { category: 'docker' })).toMatchObject({ total: 0, unmeasured });
  });

  it('passes on how much the folders add up beyond the disk, only when they do', async () => {
    const whole = { segments: [], home: null, snapshots: [], overcount: 0 };
    const read = vi.fn(async () => whole as unknown as WholeDiskDTO);
    const { call } = setup({ whole: { read, markChanged: vi.fn() } });
    expect(await call('disk.whole')).not.toHaveProperty('overcount');
    read.mockResolvedValueOnce({ ...whole, overcount: 9 * GB } as unknown as WholeDiskDTO);
    expect(await call('disk.whole')).toMatchObject({ overcount: 9 * GB });
  });

  it('refuses unknown categories by name', async () => {
    const { call } = setup();
    await expect(call('scan', { categories: ['tudo'] })).rejects.toMatchObject({ code: 'bad-request' });
  });

  it('never cleans without a scan, and never what is open now', async () => {
    const { call, approvals, cleaned } = setup();
    const before = (await call('clean', { items: [{ category: 'project-caches' }] })) as { approved: boolean; ignored: unknown[] };
    expect(before.approved).toBe(false);
    expect(approvals).toHaveLength(0);

    await call('scan', { categories: ['project-caches'] });
    const result = (await call('clean', { items: [{ category: 'project-caches' }] })) as { approved: boolean; cleaned: number; ignored: Array<{ reason: string }> };
    expect(result.approved).toBe(true);
    expect(cleaned[0][0].paths).toEqual(['/u/a/.angular/cache', '/u/b/.angular/cache']);
    expect(result.ignored).toEqual([expect.objectContaining({ path: '/u/c/.next/cache', reason: 'aberto agora' })]);
  });

  it('asks in the app window with who asks, how much and what', async () => {
    const { call, approvals } = setup();
    await call('scan', { categories: ['project-caches'] });
    await call('clean', { items: [{ category: 'project-caches', paths: ['/u/a/.angular/cache', '/nao/listado'] }] });
    expect(approvals).toEqual([
      { client: 'Claude Code', action: 'delete', count: 1, bytes: 6 * GB, lines: [{ label: 'Project Build Caches: /u/a/.angular/cache', bytes: 6 * GB }] },
    ]);
  });

  it('deletes nothing when the person declines, and records nothing', async () => {
    const { call, cleaned, deny, deps } = setup();
    deny();
    await call('scan', { categories: ['project-caches'] });
    const result = (await call('clean', { items: [{ category: 'project-caches' }] })) as { approved: boolean };
    expect(result.approved).toBe(false);
    expect(cleaned).toHaveLength(0);
    expect(deps.history.add).not.toHaveBeenCalled();
  });

  it('counts a clean in the history, marks the disk changed and asks for a new scan', async () => {
    const { call, deps } = setup();
    await call('scan', { categories: ['project-caches'] });
    await call('clean', { items: [{ category: 'project-caches' }] });
    expect(deps.history.add).toHaveBeenCalledWith(expect.objectContaining({ kind: 'clean', items: 2, freedSpace: 2 * GB, labels: ['project-caches'] }));
    expect(deps.whole.markChanged).toHaveBeenCalled();
    await expect(call('items', { category: 'project-caches' })).rejects.toMatchObject({ code: 'bad-request' });
  });

  it('a dry run asks nothing and deletes nothing', async () => {
    const { call, approvals, cleaned } = setup();
    await call('scan', { categories: ['project-caches'] });
    const result = (await call('clean', { items: [{ category: 'project-caches' }], dryRun: true })) as { wouldClean: number };
    expect(result.wouldClean).toBe(2);
    expect(approvals).toHaveLength(0);
    expect(cleaned).toHaveLength(0);
  });

  it('turns a slow call into a job, and hands the result over once', async () => {
    let release: () => void = () => undefined;
    const { call } = setup({
      approve: () => new Promise<boolean>((resolve) => (release = () => resolve(true))),
    });
    await call('scan', { categories: ['project-caches'] });
    const pending = await call('clean', { items: [{ category: 'project-caches' }], waitMs: 10 });
    expect(isAgentPending(pending)).toBe(true);
    if (!isAgentPending(pending)) return;
    expect(pending.stage).toBe('aguardando aprovação na janela do MacleanFy');

    const still = await call('job', { job: pending.job, waitMs: 10 });
    expect(isAgentPending(still)).toBe(true);
    release();
    const done = (await call('job', { job: pending.job, waitMs: 1000 })) as { approved: boolean };
    expect(done.approved).toBe(true);
    await expect(call('job', { job: pending.job })).rejects.toMatchObject({ code: 'unknown-job' });
  });

  it('removes only removable AI leftovers, after approval, to the Trash', async () => {
    const { call, approvals, deps } = setup();
    await call('ai.scan');
    const result = (await call('ai.remove', { ids: ['frio', 'aberto', 'so-mostra', 'sumiu'] })) as { removed: number; ignored: Array<{ id: string }> };
    expect(result.removed).toBe(1);
    expect(deps.ai.remove).toHaveBeenCalledWith(['frio']);
    expect(approvals[0]).toMatchObject({ action: 'trash', count: 1 });
    expect(result.ignored.map((entry) => entry.id)).toEqual(['aberto', 'so-mostra', 'sumiu']);
  });
});
