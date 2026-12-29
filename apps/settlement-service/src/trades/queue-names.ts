// the same names as in matching-engine-service (trade-publisher.service.ts)
export const TRADE_INSTRUMENTS = 'trade-instruments';
export const tradeStream = (instrument: string) => `trades:${instrument}`;

export const GROUP = 'settlement';
export const DEAD_STREAM = 'trades-dead'; // messages we cannot understand
// tells the engines whose balance changed (book-feed.service.ts listens)
export const WALLET_CHANNEL = 'wallet-feed';
