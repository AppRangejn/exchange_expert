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
  const rawOpposite = incoming.side === 'buy' ? [...book.asks] : [...book.bids];
  const oppositeSide: Order['side'] = incoming.side === 'buy' ? 'sell' : 'buy';
  // sort the opposite side by price-time priority here, without trusting that
  // the caller passed an already sorted snapshot
  const opposite = sortByPriceTimePriority(rawOpposite, oppositeSide);
  const remainingOpposite: Order[] = [];
  const updatedResting: Order[] = [];

  let remainingQty = Number(incoming.remainingQuantity);
  let meetsOwnOrder = false;

  for (const resting of opposite) {
    const priceCrosses =
      incoming.side === 'buy'
        ? Number(incoming.price) >= Number(resting.price)
        : Number(incoming.price) <= Number(resting.price);

    // self-trade prevention: orders of one owner are never matched
    const sameOwner = resting.ownerId === incoming.ownerId;

    if (remainingQty > 0 && priceCrosses && !sameOwner) {
      const tradeQty = Math.min(remainingQty, Number(resting.remainingQuantity));
      trades.push({
        id: randomUUID(),
        instrument: incoming.instrument,
        buyOrderId: incoming.side === 'buy' ? incoming.id : resting.id,
        sellOrderId: incoming.side === 'buy' ? resting.id : incoming.id,
        buyerId: incoming.side === 'buy' ? incoming.ownerId : resting.ownerId,
        sellerId: incoming.side === 'buy' ? resting.ownerId : incoming.ownerId,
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
      if (remainingQty > 0 && priceCrosses && sameOwner) meetsOwnOrder = true;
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

  const same = incoming.side === 'buy' ? book.bids : book.asks;
  const updatedSame = restingOrder ? insertByPriceTimePriority(same, restingOrder) : same;

  return {
    trades,
    restingOrder,
    meetsOwnOrder,
    updatedResting,
    updatedBids: incoming.side === 'buy' ? updatedSame : remainingOpposite,
    updatedAsks: incoming.side === 'buy' ? remainingOpposite : updatedSame,
  };
}

function insertByPriceTimePriority(list: Order[], order: Order): Order[] {
  return sortByPriceTimePriority([...list, order], order.side);
}

export function sortByPriceTimePriority(list: Order[], side: Order['side']): Order[] {
  const result = [...list];
  result.sort((a, b) => {
    const priceDiff =
      side === 'buy'
        ? Number(b.price) - Number(a.price) // bids: highest price first
        : Number(a.price) - Number(b.price); // asks: lowest price first
    if (priceDiff !== 0) return priceDiff;
    return a.createdAt.getTime() - b.createdAt.getTime();
  });
  return result;
}
