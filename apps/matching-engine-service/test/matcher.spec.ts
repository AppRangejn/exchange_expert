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

  // a new order is put into its place without sorting the whole book again, so the
  // book must stay sorted by itself. Compared with a simple list, sorted every time
  it('keeps the book sorted and loses nothing in 2,000 random orders', () => {
    // the same "random" numbers in every run
    let seed = 7;
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
    const priority = (list: readonly Order[], direction: 1 | -1) =>
      [...list].sort(
        (a, b) =>
          direction * (Number(a.price) - Number(b.price)) ||
          a.createdAt.getTime() - b.createdAt.getTime(),
      );
    const units = (orders: readonly Order[]) =>
      orders.reduce((sum, o) => sum + Number(o.remainingQuantity), 0);
    let book: { bids: readonly Order[]; asks: readonly Order[] } = { bids: [], asks: [] };

    for (let i = 0; i < 2000; i += 1) {
      const side = random(2) ? 'buy' : 'sell';
      const incoming = makeOrder({
        id: `order-${i}`,
        ownerId: side, // buyers and sellers are different people
        side,
        price: `${95 + random(11)}.00`,
        quantity: `${1 + random(5)}.00000000`,
        createdAt: new Date(i),
      });
      const before = units([...book.bids, ...book.asks, incoming]);
      const result = matchOrder(book, incoming);
      book = { bids: result.updatedBids, asks: result.updatedAsks };

      expect(book.bids).toEqual(priority(book.bids, -1));
      expect(book.asks).toEqual(priority(book.asks, 1));
      const traded = result.trades.reduce((sum, t) => sum + Number(t.quantity), 0);
      expect(units([...book.bids, ...book.asks])).toBe(before - 2 * traded);
      expect(Number(book.bids[0]?.price ?? 0)).toBeLessThan(Number(book.asks[0]?.price ?? 1e9));
    }
  });
});
