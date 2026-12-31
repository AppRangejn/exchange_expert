import { Repository } from 'typeorm';
import { Order } from '../src/database/entities/order.entity';
import { OrdersService } from '../src/orders/orders.service';
import { OrderBookService } from '../src/order-book/order-book.service';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { InstrumentOwnershipService } from '../src/locks/instrument-ownership.service';
import { fakeDb } from './setup/fake-db';
import { noFundsCheck } from './setup/no-funds-check';

// fake db, save is slow on purpose so requests can overlap. Each next save is
// faster than the previous one: without the queue later orders would finish first
function createService() {
  let delay = 40;
  const rows = new Map<string, Order>();
  const fakeRepo = {
    count: async () => 0,
    create: (order: Partial<Order>) => order,
    save: jest.fn(async (order: Partial<Order>) => {
      delay = Math.max(1, delay - 5);
      await new Promise((resolve) => setTimeout(resolve, delay));
      for (const saved of ([] as Partial<Order>[]).concat(order)) {
        rows.set(saved.id as string, { ...saved } as Order);
      }
      return order;
    }),
    findOne: async ({ where }: { where: { id: string } }) => {
      // reading takes time too: a later request must not get in front meanwhile
      await new Promise((resolve) => setTimeout(resolve, 5));
      const found = rows.get(where.id);
      return found ? { ...found } : null;
    },
  };

  const db = fakeDb((id) => rows.get(id), (o) => rows.set(o.id, o));
  const orderBook = new OrderBookService();
  const service = new OrdersService(
    fakeRepo as unknown as Repository<Order>,
    orderBook,
    { publish: jest.fn(), publishTrades: jest.fn() } as unknown as BookFeedService,
    {
      claim: async () => undefined,
      write: (_: string, work: (...args: unknown[]) => unknown) =>
        work(fakeRepo, { insert: jest.fn() }, async () => 1, db),
    } as unknown as InstrumentOwnershipService,
    noFundsCheck,
  );
  return { service, orderBook, rows };
}

type NewOrder = [owner: string, side: 'buy' | 'sell', price: number, quantity: number];

// who is left in the book, best first, without ids and times
function bookOf(orderBook: OrderBookService) {
  const { bids, asks } = orderBook.snapshot('ABC');
  const short = (o: Order) => `${o.ownerId} ${o.price} x ${Number(o.remainingQuantity)}`;
  return { bids: bids.map(short), asks: asks.map(short) };
}

// sends all orders, either at once or each after the previous one is done
async function run(orders: NewOrder[], parallel: boolean) {
  const { service, orderBook } = createService();
  const send = ([owner, side, price, quantity]: NewOrder) =>
    service.submitOrder({ instrument: 'ABC', side, price, quantity }, owner);

  const results = [];
  if (parallel) {
    results.push(...(await Promise.all(orders.map(send))));
  } else {
    for (const order of orders) results.push(await send(order));
  }
  return {
    // trades of every order: what price and how much
    trades: results.map((list) => list.map((t) => `${t.price} x ${Number(t.quantity)}`)),
    book: bookOf(orderBook),
  };
}

describe('submitOrder concurrency', () => {
  it('serves sellers with the same price in the order they came', async () => {
    const { trades, book } = await run(
      [
        ['alice', 'sell', 100, 1],
        ['bob', 'sell', 100, 1],
        ['carol', 'sell', 100, 1],
        ['dave', 'buy', 100, 2],
      ],
      true,
    );

    expect(trades[3]).toEqual(['100.00 x 1', '100.00 x 1']); // alice and bob
    expect(book).toEqual({ bids: [], asks: ['carol 100.00 x 1'] });
  });

  it('gives the same result at once as one by one', async () => {
    const orders: NewOrder[] = [
      ['alice', 'sell', 101, 2],
      ['bob', 'sell', 100, 1],
      ['carol', 'buy', 99, 5],
      ['dave', 'buy', 101, 2], // takes bob (cheaper), then 1 of alice
      ['erin', 'sell', 99, 3], // hits carol
      ['frank', 'buy', 102, 4], // takes the rest of alice, then waits
      ['grace', 'sell', 98, 10], // takes frank, then the rest of carol
    ];

    const atOnce = await run(orders, true);

    expect(atOnce).toEqual(await run(orders, false));
    expect(atOnce.book).toEqual({ bids: [], asks: ['grace 98.00 x 5'] });
    expect(atOnce.trades).toEqual([
      [],
      [],
      [],
      ['100.00 x 1', '101.00 x 1'], // dave
      ['99.00 x 3'], // erin
      ['101.00 x 1'], // frank
      ['102.00 x 3', '99.00 x 2'], // grace
    ]);
  });

  it('neither loses nor doubles anything under 50 orders', async () => {
    // 25 sellers and 25 buyers of 1 piece, mixed: everybody must find a pair
    const orders: NewOrder[] = Array.from({ length: 50 }, (_, i) => [
      `user-${i}`,
      i % 2 === 0 ? 'sell' : 'buy',
      100,
      1,
    ]);

    const { trades, book } = await run(orders, true);

    expect(trades.flat()).toHaveLength(25);
    expect(book).toEqual({ bids: [], asks: [] });
  });

  it('only one buyer gets the order when two buy at the same time', async () => {
    // setup
    const { service, orderBook } = createService();

    // alice sells 1 for 100
    await service.submitOrder(
      { instrument: 'ABC', side: 'sell', price: 100, quantity: 1 },
      'alice',
    );

    // bob and carol both try to buy it at the same time
    const bobBuy = service.submitOrder(
      { instrument: 'ABC', side: 'buy', price: 100, quantity: 1 },
      'bob',
    );
    const carolBuy = service.submitOrder(
      { instrument: 'ABC', side: 'buy', price: 100, quantity: 1 },
      'carol',
    );
    const [bobTrades, carolTrades] = await Promise.all([bobBuy, carolBuy]);

    // alice had only 1 to sell, so only 1 trade is allowed
    const allTrades = [...bobTrades, ...carolTrades];
    expect(allTrades).toHaveLength(1);

    // the buyer who lost stays in the book
    const snapshot = orderBook.snapshot('ABC');
    expect(snapshot.asks).toHaveLength(0);
    expect(snapshot.bids).toHaveLength(1);
  });

  it('cancels before a buy which came after the cancel', async () => {
    const { service, orderBook, rows } = createService();
    await service.submitOrder({ instrument: 'ABC', side: 'sell', price: 100, quantity: 1 }, 'alice');
    const [orderId] = rows.keys();

    const cancel = service.cancelOrder(orderId, 'alice');
    const buy = service.submitOrder(
      { instrument: 'ABC', side: 'buy', price: 100, quantity: 1 },
      'bob',
    );

    await expect(cancel).resolves.toBeUndefined();
    await expect(buy).resolves.toEqual([]);
    expect(bookOf(orderBook)).toEqual({ bids: ['bob 100.00 x 1'], asks: [] });
  });

  it('goes on after a cancel of an order which does not exist', async () => {
    const { service } = createService();

    const cancel = service.cancelOrder('no-such-order', 'alice');
    const sell = service.submitOrder(
      { instrument: 'ABC', side: 'sell', price: 100, quantity: 1 },
      'bob',
    );

    await expect(cancel).rejects.toThrow('Заявку не знайдено');
    await expect(sell).resolves.toEqual([]);
  });
});
