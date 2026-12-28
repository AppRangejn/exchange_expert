import type { Level } from './types';

// bids go from the highest price down, asks from the lowest up
export function applyChanges(levels: Level[], changes: Level[], side: 'buy' | 'sell'): Level[] {
  const byPrice = new Map(levels.map((l) => [l.price, l]));
  for (const change of changes) {
    if (Number(change.quantity) === 0) byPrice.delete(change.price);
    else byPrice.set(change.price, change);
  }
  const direction = side === 'buy' ? -1 : 1;
  return [...byPrice.values()].sort((a, b) => direction * (Number(a.price) - Number(b.price)));
}
