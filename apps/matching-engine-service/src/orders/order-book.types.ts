import { Order } from './entities/order.entity';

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

// what the person who sent the order gets back
export type PublicTrade = Pick<Trade, 'id' | 'instrument' | 'price' | 'quantity' | 'executedAt'>;

export interface BookSnapshot {
  bids: Order[]; // сортовані: ціна спадає, за рівної ціни — час зростає
  asks: Order[]; // сортовані: ціна зростає, за рівної ціни — час зростає
}

export interface MatchResult {
  trades: Trade[];
  restingOrder: Order | null; // залишок заявки, що лягає в книгу (якщо є)
  updatedBids: Order[];
  updatedAsks: Order[];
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
