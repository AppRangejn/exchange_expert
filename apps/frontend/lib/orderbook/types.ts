export interface Level {
  price: string;
  quantity: string;
}

export interface BookState {
  seq: number;
  bids: Level[];
  asks: Level[];
}

// only the price levels which changed, quantity 0 = the level is gone
export interface BookDelta {
  prevSeq: number;
  seq: number;
  bids: Level[];
  asks: Level[];
}

export interface Trade {
  id: string;
  seq: number; // grows with every trade of the instrument
  price: string;
  quantity: string;
  executedAt: string;
}
