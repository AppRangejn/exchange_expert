// null = the service did not answer; a null field inside means the service runs
// but cannot read it now

export interface EngineBook {
  instrument: string;
  bidLevels: number;
  askLevels: number;
  bestBid: string | null;
  bestAsk: string | null;
}

export interface EngineStatus {
  instance: string;
  tradesWaitingToPublish: number | null;
  books: EngineBook[];
}

export interface SettlementStatus {
  queue: { notProcessed: number; dead: number } | null;
  reconciliation: { ok: boolean; trades: number; checkedAt: string } | null;
}

export interface Status {
  engines: (EngineStatus | null)[];
  settlement: SettlementStatus | null;
}
