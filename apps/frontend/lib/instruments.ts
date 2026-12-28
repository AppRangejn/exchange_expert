// made-up demo tickers; any other name (A-Z, 0-9, up to 12) works too
export const TICKERS = ['AAPL', 'TSLA', 'BTC'];

// the same rule as in the engine
export const INSTRUMENT_PATTERN = /^[A-Z0-9]{1,12}$/;
export const INSTRUMENT_HINT = 'Інструмент: лише латинські літери й цифри, до 12 символів';
