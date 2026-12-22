import { Injectable } from '@nestjs/common';
import { Order } from './entities/order.entity';
import { BookDepth, BookSnapshot, DepthLevel } from './order-book.types';

/**
 * In-memory стан order book по інструменту. У межах одного інстанса
 * matching engine кожен інструмент має рівно один набір bids/asks.
 */
@Injectable()
export class OrderBookService {
  private books = new Map<string, BookSnapshot>();
  // change counter per instrument, lets clients notice a missed update
  private seqs = new Map<string, number>();

  private getOrInit(instrument: string): BookSnapshot {
    let book = this.books.get(instrument);
    if (!book) {
      book = { bids: [], asks: [] };
      this.books.set(instrument, book);
    }
    return book;
  }

  snapshot(instrument: string): BookSnapshot {
    const book = this.getOrInit(instrument);
    return {
      bids: book.bids.map((o) => ({ ...o })),
      asks: book.asks.map((o) => ({ ...o })),
    };
  }

  depth(instrument: string): BookDepth {
    const book = this.getOrInit(instrument);
    return {
      seq: this.seqs.get(instrument) ?? 0,
      bids: toLevels(book.bids),
      asks: toLevels(book.asks),
    };
  }

  replace(instrument: string, next: BookSnapshot): void {
    this.books.set(instrument, next);
    this.bumpSeq(instrument);
  }

  // book loaded from the db by a new owner; seqStart is far ahead of the old
  // owner's numbers, so clients see a gap and ask for a fresh snapshot
  restore(instrument: string, book: BookSnapshot, seqStart: number): void {
    this.books.set(instrument, book);
    this.seqs.set(instrument, seqStart);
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

  findOrder(instrument: string, orderId: string): Order | undefined {
    const book = this.getOrInit(instrument);
    return (
      book.bids.find((o) => o.id === orderId) ??
      book.asks.find((o) => o.id === orderId)
    );
  }

  private bumpSeq(instrument: string): void {
    this.seqs.set(instrument, (this.seqs.get(instrument) ?? 0) + 1);
  }
}

// orders are already sorted, so the Map keeps the price order
function toLevels(orders: Order[]): DepthLevel[] {
  const totals = new Map<string, number>();
  for (const o of orders) {
    const price = Number(o.price).toFixed(2);
    totals.set(price, (totals.get(price) ?? 0) + Number(o.remainingQuantity));
  }
  return [...totals].map(([price, quantity]) => ({ price, quantity: quantity.toFixed(8) }));
}
