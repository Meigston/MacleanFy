/** A saúde do cartão da Visão geral é o espaço livre: é o que um limpador consegue de fato mudar. */
export type Health = 'excellent' | 'good' | 'attention' | 'critical';

/** Os cortes da saúde. O texto do (i) (`overview.health.tip`) os recebe por variável: mudar aqui muda lá. */
export const HEALTH_LIMITS = { excellent: 0.25, good: 0.15, attention: 0.08 } as const;

export function healthOf(freeRatio: number): Health {
  if (freeRatio >= HEALTH_LIMITS.excellent) return 'excellent';
  if (freeRatio >= HEALTH_LIMITS.good) return 'good';
  if (freeRatio >= HEALTH_LIMITS.attention) return 'attention';
  return 'critical';
}

/** Sem disco, a proporção é 1 (a tela mostra "—"). */
export function diskHealth(disk: { total: number; free: number } | undefined): {
  health: Health;
  freeRatio: number;
  used: number;
  /** Para baixo: o número mostrado nunca contradiz a saúde (7,7% aparece como 7% em "Crítica", nunca 8%). */
  percentFree: number;
} {
  if (!disk || disk.total <= 0) return { health: 'excellent', freeRatio: 1, used: 0, percentFree: 100 };
  const freeRatio = disk.free / disk.total;
  // Pelos bytes, não por `freeRatio * 100`: 0,29 × 100 dá 28,999…, e o rótulo mostraria 28%.
  const percentFree = Math.min(100, Math.max(0, Math.floor((disk.free * 100) / disk.total)));
  return { health: healthOf(freeRatio), freeRatio, used: disk.total - disk.free, percentFree };
}

/**
 * A fração livre com uma casa no percentual, cortada para baixo como o `percentFree`: o "Livre" do
 * disco inteiro, que o cartão abre, mostra 14,9% onde o cartão mostra 14% em "Atenção", nunca 15%.
 */
export function freeShare(free: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(1, Math.max(0, Math.floor((free * 1000) / total) / 1000));
}
