// instruments which take new orders, the same list as INSTRUMENTS in the engine
export const TICKERS = ['AAPL', 'TSLA', 'BTC'];

// the same rule as in the engine
export const INSTRUMENT_PATTERN = /^[A-Z0-9]{1,12}$/;
export const INSTRUMENT_HINT = 'Інструмент: лише латинські літери й цифри, до 12 символів';
