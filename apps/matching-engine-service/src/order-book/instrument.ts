// What an instrument may be called: AAPL, BTC... Every instrument creates a
// lock and a db row, so random strings are refused
export const INSTRUMENT_PATTERN = /^[A-Z0-9]{1,12}$/;

const DEFAULT_INSTRUMENTS = 'AAPL,TSLA,BTC';

/**
 * Instruments which take new orders, from the setting INSTRUMENTS. "*" = any
 * name, only for tests. A wrong list stops the service at startup.
 */
export function instrumentRule(): (name: string) => boolean {
  const setting = process.env.INSTRUMENTS ?? DEFAULT_INSTRUMENTS;
  if (setting.trim() === '*') return () => true;
  const names = setting.split(',').map((name) => name.trim());
  const wrong = names.find((name) => !INSTRUMENT_PATTERN.test(name));
  if (wrong !== undefined) {
    throw new Error(`INSTRUMENTS must be names like "AAPL,BTC", got "${wrong}"`);
  }
  return (name) => names.includes(name);
}
