// What an instrument may be called: AAPL, BTC... Every instrument creates a
// lock and a db row, so random strings are refused
export const INSTRUMENT_PATTERN = /^[A-Z0-9]{1,12}$/;
