import { matchOrder } from '../src/order-book/matcher';
import { Order } from '../src/database/entities/order.entity';

function makeOrder(overrides: Partial<Order>): Order {
  return {
    id: overrides.id ?? 'order-' + Math.random(),
    ownerId: overrides.ownerId ?? 'owner-1',
    instrument: overrides.instrument ?? 'ABC',
    side: overrides.side ?? 'buy',
    price: overrides.price ?? '100.00',
    quantity: overrides.quantity ?? '1.00000000',
    remainingQuantity: overrides.remainingQuantity ?? overrides.quantity ?? '1.00000000',
    status: overrides.status ?? 'open',
    createdAt: overrides.createdAt ?? new Date(),
  };
}

describe('matchOrder', () => {
  it('matches a crossing buy order against a resting sell order', () => {
    const restingSell = makeOrder({
      id: 'sell-1',
      ownerId: 'owner-A',
      side: 'sell',
      price: '100.00',
      quantity: '1.00000000',
    });
    const incomingBuy = makeOrder({
      id: 'buy-1',
      ownerId: 'owner-B',
      side: 'buy',
      price: '101.00',
      quantity: '1.00000000',
    });

    const result = matchOrder({ bids: [], asks: [restingSell] }, incomingBuy);

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0].quantity).toBe('1.00000000');
    expect(result.trades[0].price).toBe('100.00'); // the price of the order which was waiting
    expect(result.restingOrder).toBeNull();
    expect(result.updatedAsks).toHaveLength(0);
  });

  it('partially fills a larger incoming order and leaves the remainder resting', () => {
    const restingSell = makeOrder({
      id: 'sell-1',
      ownerId: 'owner-A',
      side: 'sell',
      price: '100.00',
      quantity: '0.50000000',
    });
    const incomingBuy = makeOrder({
      id: 'buy-1',
      ownerId: 'owner-B',
      side: 'buy',
      price: '100.00',
      quantity: '1.00000000',
    });

    const result = matchOrder({ bids: [], asks: [restingSell] }, incomingBuy);

    expect(result.trades[0].quantity).toBe('0.50000000');
    expect(result.restingOrder?.remainingQuantity).toBe('0.50000000');
    expect(result.restingOrder?.status).toBe('partially_filled');
  });

  it('respects price-time priority among equal-price resting orders', () => {
    const earlier = makeOrder({
      id: 'sell-early',
      ownerId: 'owner-A',
      price: '100.00',
      side: 'sell',
      quantity: '1.00000000',
      createdAt: new Date('2026-01-01T00:00:00Z'),
    });
    const later = makeOrder({
      id: 'sell-late',
      ownerId: 'owner-A',
      price: '100.00',
      side: 'sell',
      quantity: '1.00000000',
      createdAt: new Date('2026-01-01T00:00:05Z'),
    });
    const incomingBuy = makeOrder({
      ownerId: 'owner-B',
      side: 'buy',
      price: '100.00',
      quantity: '1.00000000',
    });

    const result = matchOrder({ bids: [], asks: [later, earlier] }, incomingBuy);

    expect(result.trades[0].sellOrderId).toBe('sell-early');
  });

  const sell = (id: string, price: string) =>
    makeOrder({ id, ownerId: 'seller', side: 'sell', price });
  const buy = (id: string, price: string) => makeOrder({ id, ownerId: 'buyer', side: 'buy', price });

  it('takes the better price first, even from a later order', () => {
    const asks = [sell('dear', '101.00'), sell('cheap', '100.00')];
    const bids = [buy('low', '99.00'), buy('high', '100.00')];

    const bought = matchOrder({ bids: [], asks }, buy('in', '101.00'));
    const sold = matchOrder({ bids, asks: [] }, sell('in', '99.00'));

    expect(bought.trades[0]).toMatchObject({ sellOrderId: 'cheap', price: '100.00' });
    expect(sold.trades[0]).toMatchObject({ buyOrderId: 'high', price: '100.00' });
  });

  it('fills one order from several sellers and stops at its limit price', () => {
    const asks = [sell('a', '100.00'), sell('b', '101.00'), sell('too-dear', '102.00')];
    const incoming = makeOrder({
      ownerId: 'buyer',
      side: 'buy',
      price: '101.00',
      quantity: '2.50000000',
    });

    const result = matchOrder({ bids: [], asks }, incoming);

    expect(result.trades.map((t) => t.sellOrderId)).toEqual(['a', 'b']);
    expect(result.restingOrder?.remainingQuantity).toBe('0.50000000');
    expect(result.updatedAsks.map((o) => o.id)).toEqual(['too-dear']);
  });
});
