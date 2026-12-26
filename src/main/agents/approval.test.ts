import { describe, expect, it } from 'vitest';
import { approvalText } from './approval';

describe('approval window', () => {
  const request = {
    client: 'Claude Code',
    action: 'delete' as const,
    count: 14,
    bytes: 45_700_000_000,
    lines: [
      { label: 'Project Build Caches', bytes: 42_200_000_000, count: 12 },
      { label: 'Old IDE Versions: Rider 2025.1 · cache', bytes: 3_500_000_000 },
    ],
  };

  it('says who asks, how much goes and that it is for good', () => {
    const text = approvalText(request, true);
    expect(text.message).toBe('Claude Code pede para apagar 14 itens (45,7 GB)');
    expect(text.detail).toContain('• Project Build Caches · 12 itens — 42,2 GB');
    expect(text.detail).toContain('• e mais 1');
    expect(text.detail).toContain('Apaga de vez');
    expect(text.buttons).toEqual(['Cancelar', 'Apagar']);
  });

  it('speaks English, and says when it goes to the Trash', () => {
    const text = approvalText({ ...request, client: null, action: 'trash', count: 1, lines: [{ label: 'Claude Code: worktree', bytes: 1e9 }] }, false);
    expect(text.message).toBe('An AI agent asks to move 1 item to the Trash (45.7 GB)');
    expect(text.detail).toContain('Trash');
    expect(text.buttons).toEqual(['Cancel', 'Move to Trash']);
  });
});
