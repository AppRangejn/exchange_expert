import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SubmitOrderDto } from '../src/orders/dto/submit-order.dto';

async function accepts(price: unknown, quantity: unknown): Promise<boolean> {
  const dto = plainToInstance(SubmitOrderDto, { instrument: 'ABC', side: 'buy', price, quantity });
  return (await validate(dto)).length === 0;
}

describe('order price and quantity limits', () => {
  it.each([
    [100, 1],
    [0.01, 0.00000001],
    [100.1, 0.3],
    [1_000_000_000, 10_000_000],
  ])('accepts price %p, quantity %p', async (price, quantity) => {
    expect(await accepts(price, quantity)).toBe(true);
  });

  it.each([
    [0.001, 1], // would be stored as 0.00
    [100.005, 1], // would be silently rounded
    [100, 0.000000001], // would be stored as 0
    [100, 0.123456789],
    [20_000_000_000, 1], // too big for settlement
    [100, 20_000_000_000],
    [-1, 1],
    [100, 0],
    ['100', 1],
    [Number.NaN, 1],
  ])('rejects price %p, quantity %p', async (price, quantity) => {
    expect(await accepts(price, quantity)).toBe(false);
  });

  it('allows only quantities which can be counted exactly', async () => {
    expect(await accepts(100, 9999999.99999999)).toBe(true);
    expect(await accepts(100, 10000000)).toBe(true);
    expect(await accepts(100, 10000000.00000001)).toBe(false);
    // the largest one: the smallest possible trade is still subtracted
    expect((10000000 - 0.00000001).toFixed(8)).toBe('9999999.99999999');
  });
});
