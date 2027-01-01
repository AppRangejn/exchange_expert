import { Injectable } from '@nestjs/common';
import { BookDepth, BookSnapshot, DepthLevel } from './order-book.types';

/**
 * The order books kept in memory: one set of bids and asks per instrument in
 * this instance of the matching engine.
 */
@Injectable()
export class OrderBookService {
  private books = new Map<string, BookSnapshot>();
  // change counter per instrument, lets clients notice a missed update
  private seqs = new Map<string, number>();
  // the levels of a book which has not changed since they were counted
  private depths = new Map<string, BookDepth>();

  private getOrInit(instrument: string): BookSnapshot {
    let book = this.books.get(instrument);
    if (!book) {
      book = { bids: [], asks: [] };
      this.books.set(instrument, book);
    }
    return book;
  }

  // Not a copy, a book can have thousands of orders. Nobody changes these lists or
  // the orders in them: the matcher makes new ones, see replace() and removeOrder()
  snapshot(instrument: string): Readonly<BookSnapshot> {
    return { ...this.getOrInit(instrument) };
  }

  depth(instrument: string): BookDepth {
    const known = this.depths.get(instrument);
    if (known) return known;
    const book = this.getOrInit(instrument);
    const depth = {
      seq: this.seqs.get(instrument) ?? 0,
      bids: toLevels(book.bids),
      asks: toLevels(book.asks),
    };
    this.depths.set(instrument, depth);
    return depth;
  }

  replace(instrument: string, next: BookSnapshot): void {
    this.books.set(instrument, next);
    this.bumpSeq(instrument);
  }

  // book loaded from the db by a new owner; seqStart is far ahead of the old
  // owner's numbers, so an older book can never replace this one
  restore(instrument: string, book: BookSnapshot, seqStart: number): void {
    this.books.set(instrument, book);
    this.seqs.set(instrument, seqStart);
    this.depths.delete(instrument);
  }

  removeOrder(instrument: string, orderId: string): boolean {
    const book = this.getOrInit(instrument);
    const bidsLen = book.bids.length;
    const asksLen = book.asks.length;
    book.bids = book.bids.filter((o) => o.id !== orderId);
    book.asks = book.asks.filter((o) => o.id !== orderId);
    const removed = book.bids.length !== bidsLen || book.asks.length !== asksLen;
    if (removed) {
      this.bumpSeq(instrument);
    }
    return removed;
  }

  // after every change of a book
  private bumpSeq(instrument: string): void {
    this.depths.delete(instrument);
    this.seqs.set(instrument, (this.seqs.get(instrument) ?? 0) + 1);
  }
}

// orders are already sorted, so the Map keeps the price order
function toLevels(orders: BookSnapshot['bids']): DepthLevel[] {
  const totals = new Map<string, number>();
  for (const o of orders) {
    const price = Number(o.price).toFixed(2);
    totals.set(price, (totals.get(price) ?? 0) + Number(o.remainingQuantity));
  }
  return [...totals].map(([price, quantity]) => ({ price, quantity: quantity.toFixed(8) }));
}
