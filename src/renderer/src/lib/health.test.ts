import { describe, expect, it } from 'vitest';
import { HEALTH_LIMITS, diskHealth, freeShare, healthOf } from './health';

describe('healthOf', () => {
  it('cuts at 25, 15 and 8 percent free', () => {
    expect(healthOf(0.25)).toBe('excellent');
    expect(healthOf(0.2499)).toBe('good');
    expect(healthOf(0.15)).toBe('good');
    expect(healthOf(0.1499)).toBe('attention');
    expect(healthOf(0.08)).toBe('attention');
    expect(healthOf(0.0799)).toBe('critical');
  });
});

describe('diskHealth', () => {
  it('counts everything as free without a disk', () => {
    expect(diskHealth(undefined)).toMatchObject({ freeRatio: 1, used: 0 });
  });

  it('shows the demo disk as critical with 7%', () => {
    expect(diskHealth({ total: 494.38e9, free: 38.2e9 })).toMatchObject({ health: 'critical', percentFree: 7 });
  });

  it('shows the demo disk after deleting the snapshots as needing attention with 10%', () => {
    expect(diskHealth({ total: 494.38e9, free: 49.6e9 })).toMatchObject({ health: 'attention', percentFree: 10 });
  });

  it('gives what is used next to what is free', () => {
    expect(diskHealth({ total: 1000, free: 290 })).toMatchObject({ used: 710, percentFree: 29 });
  });

  it('never shows a percentage that contradicts the health', () => {
    const total = 494_380_000_000;
    const frees: number[] = [];
    for (let free = 0; free <= total; free += 1_000_000_000) frees.push(free);
    for (const limit of Object.values(HEALTH_LIMITS)) {
      const edge = Math.round(total * limit);
      frees.push(edge - 1, edge, edge + 1);
    }
    for (const free of frees) {
      const { health, percentFree } = diskHealth({ total, free });
      expect(healthOf(percentFree / 100), `${free} bytes livres`).toBe(health);
    }
  });
});

describe('freeShare', () => {
  const total = 494_380_000_000;

  it('cuts down to one decimal of the percentage', () => {
    expect(freeShare(total * 0.1497, total)).toBe(0.149);
    expect(freeShare(total * 0.07969, total)).toBe(0.079);
    expect(freeShare(290, 1000)).toBe(0.29);
    expect(freeShare(1000, 1000)).toBe(1);
    expect(freeShare(5, 0)).toBe(0);
  });

  it('never shows in the whole disk a whole percentage other than the one on the health card', () => {
    // O "Livre" do disco inteiro sai com uma casa; arredondado, 14,97% viraria 15% ao lado de "Atenção (14%)".
    const format = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });
    const frees = [0, total];
    for (let whole = 0; whole < 100; whole++) {
      for (const tail of [0, 0.5, 0.95, 0.97, 0.99, 0.999]) frees.push(Math.round((total * (whole + tail)) / 100));
    }
    for (const free of frees) {
      const shown = format.format(freeShare(free, total));
      expect(Number.parseInt(shown, 10), `${free} bytes livres: ${shown}`).toBe(diskHealth({ total, free }).percentFree);
    }
  });
});
