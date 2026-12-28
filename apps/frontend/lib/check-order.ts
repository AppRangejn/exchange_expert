import { INSTRUMENT_HINT, INSTRUMENT_PATTERN } from '@/lib/instruments';

// the same limits as in the engine (submit-order.dto.ts), which checks them
// again. Here they only give a clear message without a request
const MAX_PRICE = 1_000_000_000;
const MAX_QUANTITY = 10_000_000;

const hasMoreDecimals = (value: number, places: number) => Number(value.toFixed(places)) !== value;

// what is wrong with the order, null = nothing
export function checkOrder(instrument: string, price: number, quantity: number): string | null {
  if (!INSTRUMENT_PATTERN.test(instrument)) return INSTRUMENT_HINT;

  // "not >=" also catches NaN, which is what letters turn into
  if (!(price >= 0.01 && price <= MAX_PRICE)) return 'Ціна: число від 0.01 до 1 000 000 000';
  if (hasMoreDecimals(price, 2)) return 'Ціна: не більше 2 знаків після коми';

  if (!(quantity >= 0.00000001 && quantity <= MAX_QUANTITY)) {
    return 'Кількість: число від 0.00000001 до 10 000 000';
  }
  if (hasMoreDecimals(quantity, 8)) return 'Кількість: не більше 8 знаків після коми';
  return null;
}
