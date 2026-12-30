// the same names as in settlement-service (trades/queue-names.ts)

// one stream per instrument keeps the order of its trades
export const tradeStream = (instrument: string) => `trades:${instrument}`;
// the consumer reads this set to know which streams exist
export const TRADE_INSTRUMENTS = 'trade-instruments';
// settlement reads the streams under this name
export const SETTLEMENT_GROUP = 'settlement';
