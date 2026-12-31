import { randomUUID } from 'crypto';
import { Order } from '../database/entities/order.entity';
import { BookSnapshot, MatchResult, Trade } from './order-book.types';

/**
 * A pure function which matches an order against the book (price-time
 * priority). It touches no outside state: takes a snapshot of the book and
 * returns the result. Side effects (changing the real book, saving) are the
 * caller's job.
 */
export function matchOrder(book: BookSnapshot, incoming: Order): MatchResult {
  const trades: Trade[] = [];
  const isBuy = incoming.side === 'buy';
  const limit = Number(incoming.price);
  const crosses = (resting: Readonly<Order>) =>
    isBuy ? limit >= Number(resting.price) : limit <= Number(resting.price);

  // Only orders with a price which fits can trade, usually a few of thousands.
  // They are sorted here, without trusting that the caller passed a sorted book
  const opposite = isBuy ? book.asks : book.bids;
  const crossing = sortByPriceTimePriority(opposite.filter(crosses), isBuy ? 'sell' : 'buy');
  const remainingOpposite: Readonly<Order>[] = [];
  const updatedResting: Order[] = [];

  let remainingQty = Number(incoming.remainingQuantity);
  let meetsOwnOrder = false;

  for (const resting of crossing) {
    // self-trade prevention: orders of one owner are never matched
    const sameOwner = resting.ownerId === incoming.ownerId;

    if (remainingQty > 0 && !sameOwner) {
      const tradeQty = Math.min(remainingQty, Number(resting.remainingQuantity));
      trades.push({
        id: randomUUID(),
        instrument: incoming.instrument,
        buyOrderId: isBuy ? incoming.id : resting.id,
        sellOrderId: isBuy ? resting.id : incoming.id,
        buyerId: isBuy ? incoming.ownerId : resting.ownerId,
        sellerId: isBuy ? resting.ownerId : incoming.ownerId,
        price: resting.price, // the trade gets the price of the order which was waiting in the book
        quantity: tradeQty.toFixed(8),
        executedAt: new Date(),
      });

      remainingQty = Number((remainingQty - tradeQty).toFixed(8));
      const restingRemainder = Number(
        (Number(resting.remainingQuantity) - tradeQty).toFixed(8),
      );

      const updated: Order = {
        ...resting,
        remainingQuantity: restingRemainder.toFixed(8),
        status: restingRemainder > 0 ? 'partially_filled' : 'filled',
      };
      updatedResting.push(updated);

      // a fully filled order does not go back to the book
      if (restingRemainder > 0) {
        remainingOpposite.push(updated);
      }
    } else {
      // others with a better price did not fill the order, the next one is own
      if (remainingQty > 0 && sameOwner) meetsOwnOrder = true;
      remainingOpposite.push(resting);
    }
  }

  const restingOrder: Order | null =
    remainingQty > 0
      ? {
          ...incoming,
          remainingQuantity: remainingQty.toFixed(8),
          status: remainingQty < Number(incoming.quantity) ? 'partially_filled' : 'open',
        }
      : null;

  // what is left of the best prices stays in front of the rest
  const updatedOpposite =
    crossing.length > 0
      ? [...remainingOpposite, ...opposite.filter((resting) => !crosses(resting))]
      : opposite;
  const same = isBuy ? book.bids : book.asks;
  const updatedSame = restingOrder ? insertByPriceTimePriority(same, restingOrder) : same;

  return {
    trades,
    restingOrder,
    meetsOwnOrder,
    updatedResting,
    updatedBids: isBuy ? updatedSame : updatedOpposite,
    updatedAsks: isBuy ? updatedOpposite : updatedSame,
  };
}

// The list is sorted already, so the place is found by halving: 16 comparisons for
// 50 000 orders instead of sorting all of them again
function insertByPriceTimePriority(list: BookSnapshot['bids'], order: Order): BookSnapshot['bids'] {
  let from = 0;
  let to = list.length;
  while (from < to) {
    const middle = Math.floor((from + to) / 2);
    if (byPriceTimePriority(list[middle], order, order.side) <= 0) from = middle + 1;
    else to = middle;
  }
  return [...list.slice(0, from), order, ...list.slice(from)];
}

export function sortByPriceTimePriority<T extends Readonly<Order>>(
  list: readonly T[],
  side: Order['side'],
): T[] {
  return [...list].sort((a, b) => byPriceTimePriority(a, b, side));
}

// below zero = "a" goes first
function byPriceTimePriority(a: Readonly<Order>, b: Readonly<Order>, side: Order['side']): number {
  const priceDiff =
    side === 'buy'
      ? Number(b.price) - Number(a.price) // bids: highest price first
      : Number(a.price) - Number(b.price); // asks: lowest price first
  return priceDiff !== 0 ? priceDiff : a.createdAt.getTime() - b.createdAt.getTime();
}
