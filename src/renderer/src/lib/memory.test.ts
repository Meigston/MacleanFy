import { describe, expect, it } from 'vitest';
import type { EndResultDTO, MemoryGroupDTO, MemoryProcessDTO, MemoryReportDTO } from '../../../shared/api';
import {
  endTarget,
  endView,
  formatPercent,
  groupBlock,
  keptText,
  orderKeys,
  shownGroups,
  withoutProcesses,
  type EndTarget,
  type Ranked,
} from './memory';

const rank = (key: string, value: number, name = key): Ranked => ({ key, name, value });

describe('orderKeys', () => {
  it('sorts by value without a previous order, then by name, then by key', () => {
    const items = [rank('b', 10), rank('a', 30), rank('d', 20, 'Zeta'), rank('c', 20, 'Alfa'), rank('f', 5, 'Igual'), rank('e', 5, 'Igual')];
    expect(orderKeys([], items, false)).toEqual(['a', 'c', 'd', 'b', 'e', 'f']);
  });

  it('keeps two neighbours around 100 that swing ±2% in place', () => {
    let order = orderKeys([], [rank('x', 101), rank('y', 99)], false);
    expect(order).toEqual(['x', 'y']);
    order = orderKeys(order, [rank('x', 99), rank('y', 101)], false);
    expect(order).toEqual(['x', 'y']);
    order = orderKeys(order, [rank('x', 101), rank('y', 99)], false);
    expect(order).toEqual(['x', 'y']);
  });

  it('lets an item that passes the one above by more than 10% climb, even several places at once', () => {
    const previous = ['a', 'b', 'c', 'd'];
    expect(orderKeys(previous, [rank('a', 100), rank('b', 90), rank('c', 80), rank('d', 111)], false)).toEqual(['d', 'a', 'b', 'c']);
    // 108 passa o 90 e o 80, mas não o 100 × 1,1.
    expect(orderKeys(previous, [rank('a', 100), rank('b', 90), rank('c', 80), rank('d', 108)], false)).toEqual(['a', 'd', 'b', 'c']);
  });

  it('lets the ones below pass an item that dropped a lot', () => {
    expect(orderKeys(['a', 'b', 'c'], [rank('a', 10), rank('b', 90), rank('c', 80)], false)).toEqual(['b', 'c', 'a']);
  });

  it('leaves no item worth more than the one above it × 1.1', () => {
    const values = [5, 300, 12, 90, 91, 40, 400, 0, 7, 88];
    const items = values.map((value, index) => rank(`k${index}`, value));
    const previous = items.map((item) => item.key);
    const order = orderKeys(previous, items, false);
    const value = new Map(items.map((item) => [item.key, item.value]));
    for (let index = 1; index < order.length; index++) {
      expect(value.get(order[index])!).toBeLessThanOrEqual(value.get(order[index - 1])! * 1.1);
    }
  });

  it('freezes the order: who was there stays, who left goes, who arrived goes last', () => {
    const order = orderKeys(['a', 'b', 'c'], [rank('c', 500), rank('a', 1), rank('d', 300), rank('e', 900)], true);
    expect(order).toEqual(['a', 'c', 'e', 'd']);
  });

  it('does not break on zero, NaN or negative values', () => {
    const items = [rank('a', Number.NaN), rank('b', -5), rank('c', 0), rank('d', 3)];
    expect(orderKeys([], items, false)).toEqual(['d', 'a', 'b', 'c']);
    expect(orderKeys(['a', 'b', 'c', 'd'], items, false)).toEqual(['d', 'a', 'b', 'c']);
  });

  it('ignores a repeated key', () => {
    expect(orderKeys([], [rank('a', 1), rank('a', 9), rank('b', 5)], false)).toEqual(['b', 'a']);
  });
});

describe('shownGroups', () => {
  const ordered = Array.from({ length: 40 }, (_, index) => ({ key: `g${index}` }));
  const first = ordered.slice(0, 12).map((group) => group.key);
  const keys = (list: Array<{ key: string }>) => list.map((group) => group.key);
  const options = { all: false, limit: 12, open: new Set<string>(), frozen: false, shown: new Set<string>() };

  it('shows the first ones and the open ones that fell below them', () => {
    expect(keys(shownGroups(ordered, { ...options, open: new Set(['g29']) }))).toEqual([...first, 'g29']);
    expect(shownGroups(ordered, { ...options, all: true })).toHaveLength(40);
  });

  it('keeps a group collapsed below the cut in place while the list is still, and cuts it when the list moves', () => {
    // O Mail aberto caiu para a 30ª posição; recolhido com o mouse em cima, ele não some.
    const shown = new Set([...first, 'g29']);
    expect(keys(shownGroups(ordered, { ...options, frozen: true, shown }))).toEqual([...first, 'g29']);
    expect(keys(shownGroups(ordered, { ...options, frozen: false, shown }))).toEqual(first);
  });
});

const proc = (pid: number, memory: number, extra: Partial<MemoryProcessDTO> = {}): MemoryProcessDTO => ({
  pid,
  name: `p${pid}`,
  memory,
  cpu: 1,
  main: false,
  ...extra,
});

function group(key: string, processes: MemoryProcessDTO[], extra: Partial<MemoryGroupDTO> = {}): MemoryGroupDTO {
  const endable = processes.filter((entry) => !entry.blocked).length;
  const blocked = groupBlock(processes);
  return {
    key,
    name: key,
    kind: processes.some((entry) => entry.main && !entry.blocked) ? 'app' : 'process',
    memory: processes.reduce((sum, entry) => sum + entry.memory, 0),
    cpu: processes.reduce((sum, entry) => sum + entry.cpu, 0),
    processes,
    endable,
    ...(blocked ? { blocked } : {}),
    ...extra,
  };
}

function report(groups: MemoryGroupDTO[]): MemoryReportDTO {
  const all = groups.flatMap((entry) => entry.processes);
  return {
    at: 1,
    source: 'footprint',
    groups,
    total: all.reduce((sum, entry) => sum + entry.memory, 0),
    count: all.length,
    used: 5000,
    physical: 8000,
    system: all
      .filter((entry) => entry.blocked === 'system' || entry.blocked === 'other-user')
      .reduce((sum, entry) => sum + entry.memory, 0),
  };
}

describe('groupBlock', () => {
  it('gives nothing while any process can quit', () => {
    expect(groupBlock([proc(1, 1), proc(2, 1, { blocked: 'system' })])).toBeUndefined();
    expect(groupBlock([])).toBeUndefined();
  });

  it('follows self > system > service > other-user > shell', () => {
    expect(groupBlock([proc(1, 1, { blocked: 'shell' }), proc(2, 1, { blocked: 'other-user' })])).toBe('other-user');
    expect(groupBlock([proc(1, 1, { blocked: 'service' }), proc(2, 1, { blocked: 'system' })])).toBe('system');
    expect(groupBlock([proc(1, 1, { blocked: 'system' }), proc(2, 1, { blocked: 'self' })])).toBe('self');
  });
});

describe('withoutProcesses', () => {
  const docker = group('app:/Docker.app', [
    proc(10, 400, { main: true }),
    proc(11, 1400, { blocked: 'service' }),
    proc(12, 100),
  ]);
  const windowServer = group('exe:WindowServer', [proc(20, 600, { blocked: 'system' })]);
  const node = group('exe:node', [proc(30, 300), proc(31, 50)]);
  const base = report([docker, windowServer, node]);

  it('redoes the sums, endable, blocked and kind of each group', () => {
    const next = withoutProcesses(base, [10, 12]);
    const left = next.groups.find((entry) => entry.key === docker.key)!;
    expect(left).toMatchObject({ memory: 1400, endable: 0, blocked: 'service', kind: 'process', cpu: 1 });
    expect(left.processes.map((entry) => entry.pid)).toEqual([11]);
    expect(next.total).toBe(base.total - 500);
    expect(next.count).toBe(base.count - 2);
    // Um serviço não é do macOS: o que sai do Docker não mexe no `system`.
    expect(next.system).toBe(base.system);
  });

  it('drops a group left empty and takes macOS processes off the system share', () => {
    const next = withoutProcesses(base, [20, 30, 31]);
    expect(next.groups.map((entry) => entry.key)).toEqual([docker.key]);
    expect(next.system).toBe(0);
    expect(next.total).toBe(1900);
    expect(next.count).toBe(3);
  });

  it('keeps the group reason when only blocked processes are left, and untouched groups as they were', () => {
    const blockedOnly = group('exe:x', [proc(40, 10, { blocked: 'shell' }), proc(41, 5, { blocked: 'shell' })]);
    const mixed = withoutProcesses(report([blockedOnly, node]), [40]);
    expect(mixed.groups[0]).toMatchObject({ blocked: 'shell', endable: 0 });
    expect(mixed.groups[1]).toBe(node);
    expect(withoutProcesses(base, [])).toBe(base);
    expect(withoutProcesses(base, [999])).toEqual(base);
  });
});

describe('endTarget', () => {
  const chrome = group('app:/Chrome.app', [
    proc(1, 500, { main: true, name: 'Google Chrome' }),
    proc(2, 300, { name: 'Google Chrome Helper (Renderer)' }),
    proc(3, 200, { name: 'com.apple.WebKit.WebContent', blocked: 'service' }),
  ]);

  it('asks the whole app, without the blocked processes, from the group and from the main process', () => {
    const target = endTarget(chrome);
    expect(target).toEqual({
      key: chrome.key,
      name: chrome.name,
      kind: 'app',
      pids: [1, 2],
      mains: [1],
      memory: 800,
      kept: 1,
    });
    expect(endTarget(chrome, chrome.processes[0])).toEqual(target);
    // O grupo não mostra pid: o pid só serve para separar uma instância das outras.
    expect('pid' in target).toBe(false);
    expect('pid' in endTarget(chrome, chrome.processes[0])).toBe(false);
  });

  it('quits one instance alone when the group has two main processes (open -n)', () => {
    const twoSafaris = group('app:/Safari.app', [
      proc(10, 400, { main: true, name: 'Safari' }),
      proc(11, 300, { main: true, name: 'Safari' }),
      proc(12, 100, { name: 'Safari Helper' }),
    ]);
    expect(endTarget(twoSafaris, twoSafaris.processes[1])).toEqual({
      key: twoSafaris.key,
      name: twoSafaris.name,
      kind: 'app',
      pids: [11],
      mains: [11],
      memory: 300,
      kept: 0,
      pid: 11,
    });
    expect(endTarget(twoSafaris)).toMatchObject({ kind: 'app', pids: [10, 11, 12], mains: [10, 11], memory: 800 });
    // Com o outro principal bloqueado, sobra um só: encerrar o principal volta a ser o app inteiro.
    const oneFree = group('app:/Safari.app', [proc(10, 400, { main: true, blocked: 'self' }), proc(11, 300, { main: true }), proc(12, 100)]);
    expect(endTarget(oneFree, oneFree.processes[1])).toMatchObject({ kind: 'app', pids: [11, 12], mains: [11], kept: 1 });
  });

  it('turns an app group with a blocked main process into plain processes', () => {
    const dev = group('app:/Terminal.app', [proc(5, 100, { main: true, blocked: 'self' }), proc(6, 40), proc(7, 20)]);
    expect(endTarget(dev)).toMatchObject({ kind: 'process', pids: [6, 7], mains: [], memory: 60, kept: 1 });
  });

  it('quits a helper alone, naming the app it belongs to', () => {
    expect(endTarget(chrome, chrome.processes[1])).toEqual({
      key: chrome.key,
      name: 'Google Chrome Helper (Renderer)',
      kind: 'helper',
      app: chrome.name,
      pids: [2],
      mains: [],
      memory: 300,
      kept: 0,
      pid: 2,
    });
  });

  it('quits a loose process as a process', () => {
    const node = group('exe:node', [proc(30, 300, { name: 'node' }), proc(31, 50, { name: 'node' })]);
    const target = endTarget(node, node.processes[1]);
    expect(target).toMatchObject({ kind: 'process', name: 'node', pids: [31], mains: [], memory: 50, kept: 0, pid: 31 });
    expect(target.app).toBeUndefined();
  });
});

describe('keptText', () => {
  it('says the processes left alone may close with the app only when the app is asked to quit', () => {
    const chrome = group('app:/Chrome.app', [proc(1, 500, { main: true }), proc(2, 300), proc(3, 200, { blocked: 'service' })]);
    expect(keptText(endTarget(chrome))).toBe('perf.mem.dialog.kept.one');
    // O principal bloqueado fica de fora: ele não fecha com app nenhum.
    const dev = group('app:/Terminal.app', [proc(5, 100, { main: true, blocked: 'self' }), proc(6, 40)]);
    expect(keptText(endTarget(dev))).toBe('perf.mem.dialog.kept.process.one');
    // /usr/bin/perl, do macOS, ao lado de um perl do Homebrew: nenhum app recebe pedido.
    const perl = group('exe:perl', [proc(7, 10, { blocked: 'system' }), proc(8, 10, { blocked: 'system' }), proc(9, 10)]);
    expect(keptText(endTarget(perl))).toBe('perf.mem.dialog.kept.process');
    const twoKept = group('app:/X.app', [proc(10, 1, { main: true }), proc(11, 1, { blocked: 'other-user' }), proc(12, 1, { blocked: 'service' })]);
    expect(keptText(endTarget(twoKept))).toBe('perf.mem.dialog.kept');
    expect(keptText(endTarget(perl, perl.processes[2]))).toBeNull();
  });
});

describe('endView', () => {
  const app: EndTarget = { key: 'k', name: 'App', kind: 'app', pids: [1, 2, 3], mains: [1], memory: 10, kept: 0 };
  const loose: EndTarget = { key: 'k', name: 'node', kind: 'process', pids: [4, 5], mains: [], memory: 10, kept: 0 };
  const result = (extra: Partial<EndResultDTO>): EndResultDTO => ({
    ended: [],
    freed: 0,
    running: [],
    unasked: [],
    skipped: 0,
    failed: 0,
    ...extra,
  });

  it('shows done when everything quit', () => {
    expect(endView(result({ ended: [1, 2, 3], freed: 10 }), app, false)).toEqual({ view: 'done', canForce: false });
  });

  it('shows open when the app is still there, maybe asking to save', () => {
    expect(endView(result({ running: [1, 2, 3] }), app, false)).toEqual({ view: 'open', canForce: true });
    // O principal aberto vale mais que os ajudantes que saíram.
    expect(endView(result({ ended: [2], running: [1, 3] }), app, false)).toEqual({ view: 'open', canForce: true });
  });

  it('shows unasked only when every main process still open never got the request', () => {
    expect(endView(result({ running: [1], unasked: [1] }), app, false)).toEqual({ view: 'unasked', canForce: true });
    const twoMains: EndTarget = { ...app, mains: [1, 2] };
    expect(endView(result({ running: [1, 2], unasked: [1] }), twoMains, false).view).toBe('open');
    expect(endView(result({ running: [1, 2], unasked: [1, 2] }), twoMains, false).view).toBe('unasked');
  });

  it('shows partial when one main process quit and the other never got the request', () => {
    const twoMains: EndTarget = { ...app, mains: [1, 2] };
    expect(endView(result({ ended: [1, 3], running: [2], unasked: [2], freed: 10 }), twoMains, false)).toEqual({
      view: 'partial',
      canForce: true,
    });
    // Só um ajudante que já tinha saído: o app nem recebeu o pedido, e nada foi fechado.
    expect(endView(result({ ended: [3], running: [1], unasked: [1], freed: 5 }), app, false)).toEqual({
      view: 'unasked',
      canForce: true,
    });
  });

  it('shows partial when some quit and some are still running', () => {
    expect(endView(result({ ended: [4], running: [5] }), loose, false)).toEqual({ view: 'partial', canForce: true });
  });

  it('shows still when nothing quit yet', () => {
    expect(endView(result({ running: [4, 5] }), loose, false)).toEqual({ view: 'still', canForce: true });
  });

  it('shows stuck, without forcing again, when even forcing left something running', () => {
    expect(endView(result({ running: [1] }), app, true)).toEqual({ view: 'stuck', canForce: false });
    expect(endView(result({ ended: [4], running: [5] }), loose, true)).toEqual({ view: 'stuck', canForce: false });
    expect(endView(result({ ended: [1] }), app, true)).toEqual({ view: 'done', canForce: false });
  });

  it('shows none when nothing was asked', () => {
    expect(endView(result({ skipped: 2 }), loose, false)).toEqual({ view: 'none', canForce: false });
    expect(endView(result({ failed: 1 }), app, true)).toEqual({ view: 'none', canForce: false });
  });
});

describe('formatPercent', () => {
  it('uses a comma in Portuguese and a point in English', () => {
    expect(formatPercent(12.43, 'pt-BR', 1)).toBe('12,4%');
    expect(formatPercent(12.43, 'en', 1)).toBe('12.4%');
    expect(formatPercent(63.6, 'pt-BR')).toBe('64%');
    expect(formatPercent(Number.NaN, 'en', 1)).toBe('0%');
  });
});
