import type { Trade } from './types';

const SHOWN_TRADES = 20;

// the history and live trades may overlap, so merge by id, newest first
export function mergeTrades(old: Trade[] | null, incoming: Trade[]): Trade[] {
  const byId = new Map([...(old ?? []), ...incoming].map((t) => [t.id, t]));
  return [...byId.values()]
    .sort((a, b) => b.seq - a.seq)
    .slice(0, SHOWN_TRADES);
}
