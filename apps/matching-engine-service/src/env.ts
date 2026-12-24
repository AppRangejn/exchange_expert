// A number from the settings. A wrong value stops the service at startup:
// Number('10/s') is NaN, and "count > NaN" is never true, so the limit would
// be off without any sign
export function positiveInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive whole number, got "${raw}"`);
  }
  return value;
}
