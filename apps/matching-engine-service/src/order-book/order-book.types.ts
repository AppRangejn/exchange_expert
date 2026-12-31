import { Order } from '../database/entities/order.entity';

export interface Trade {
  id: string;
  instrument: string;
  buyOrderId: string;
  sellOrderId: string;
  buyerId: string; // whose money leaves
  sellerId: string; // whose money arrives
  price: string;
  quantity: string;
  executedAt: Date;
}

// a trade without the people: for the sender of the order and for everybody
// who watches the book
export type PublicTrade = Pick<
  Trade,
  'id' | 'instrument' | 'price' | 'quantity' | 'executedAt'
> & {
  seq: number; // 1, 2, 3... inside one instrument, given when the trade is saved
};

export interface BookSnapshot {
  // "readonly": the matcher gets the real book, not a copy, and must not change it
  bids: readonly Readonly<Order>[]; // sorted: price goes down, with the same price the older first
  asks: readonly Readonly<Order>[]; // sorted: price goes up, with the same price the older first
}

export interface MatchResult {
  trades: Trade[];
  restingOrder: Order | null; // what is left of the order and waits in the book, if anything
  // it would trade with an order of the same user, so it must be refused
  meetsOwnOrder: boolean;
  updatedBids: BookSnapshot['bids'];
  updatedAsks: BookSnapshot['asks'];
  updatedResting: Order[]; // resting orders changed by this match, incl. fully filled
}

// what the public sees: one row per price, no orders and no owners
export interface DepthLevel {
  price: string;
  quantity: string;
}

// what changed between two books; levels carry their new quantity, not a difference
export interface BookDelta {
  prevSeq: number; // applies only to the book with this number
  seq: number;
  bids: DepthLevel[];
  asks: DepthLevel[];
}

export interface BookDepth {
  seq: number; // grows by 1 on every change of this instrument's book
  bids: DepthLevel[];
  asks: DepthLevel[];
}
