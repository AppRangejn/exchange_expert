import { Order } from '../src/database/entities/order.entity';
import { matchOrder } from '../src/order-book/matcher';

function makeOrder(overrides: Partial<Order>): Order {
  return {
    id: overrides.id ?? 'order-' + Math.random(),
    ownerId: overrides.ownerId ?? 'owner-1',
    instrument: overrides.instrument ?? 'ABC',
    side: overrides.side ?? 'buy',
    price: overrides.price ?? '100.00',
    quantity: overrides.quantity ?? '1.00000000',
    remainingQuantity:
      overrides.remainingQuantity ?? overrides.quantity ?? '1.00000000',
    status: overrides.status ?? 'open',
    createdAt: overrides.createdAt ?? new Date(),
  };
}

describe('self-trade prevention', () => {
  it('does not match two orders from the same owner', () => {
    const restingSell = makeOrder({
      id: 'sell-1',
      ownerId: 'same-owner',
      side: 'sell',
      price: '100.00',
      quantity: '1.00000000',
    });
    const incomingBuy = makeOrder({
      id: 'buy-1',
      ownerId: 'same-owner',
      side: 'buy',
      price: '100.00',
      quantity: '1.00000000',
    });

    const result = matchOrder({ bids: [], asks: [restingSell] }, incomingBuy);

    expect(result.trades).toHaveLength(0);
    expect(result.restingOrder?.id).toBe('buy-1');
    expect(result.updatedBids.map((o) => o.id)).toEqual(['buy-1']);
    expect(result.updatedAsks.map((o) => o.id)).toEqual(['sell-1']);
  });

  const sell = (ownerId: string, price: string, quantity = '1.00000000') =>
    makeOrder({ ownerId, side: 'sell', price, quantity });
  const buy = (quantity: string) =>
    makeOrder({ ownerId: 'alice', side: 'buy', price: '105.00', quantity });

  it.each([
    ['only the own order waits', [sell('alice', '100.00')], '1.00000000', true],
    ['the own one is cheaper', [sell('alice', '100.00'), sell('bob', '103.00')], '1.00000000', true],
    ['others fill only a part', [sell('bob', '99.00'), sell('alice', '100.00')], '2.00000000', true],
    ['others fill it first', [sell('bob', '99.00'), sell('alice', '100.00')], '1.00000000', false],
    ['the own one is too expensive', [sell('alice', '106.00')], '1.00000000', false],
  ])('tells whether an order meets an own one: %s', (_, asks, quantity, meets) => {
    expect(matchOrder({ bids: [], asks }, buy(quantity)).meetsOwnOrder).toBe(meets);
  });
});
