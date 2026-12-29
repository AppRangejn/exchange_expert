import { BookDelta, BookDepth, DepthLevel } from '../order-book/order-book.types';

// price levels which differ; quantity "0" means the level is gone
function changedLevels(before: DepthLevel[], after: DepthLevel[]): DepthLevel[] {
  const old = new Map(before.map((level) => [level.price, level.quantity]));
  const changed = after.filter((level) => old.get(level.price) !== level.quantity);

  const left = new Set(after.map((level) => level.price));
  for (const level of before) {
    if (!left.has(level.price)) changed.push({ price: level.price, quantity: '0' });
  }
  return changed;
}

export function diffBooks(before: BookDepth, after: BookDepth): BookDelta {
  return {
    prevSeq: before.seq,
    seq: after.seq,
    bids: changedLevels(before.bids, after.bids),
    asks: changedLevels(before.asks, after.asks),
  };
}
