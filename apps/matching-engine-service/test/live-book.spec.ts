import { Repository } from 'typeorm';
import { Order } from '../src/database/entities/order.entity';
import { InstrumentOwnershipService } from '../src/locks/instrument-ownership.service';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { OrderBookService } from '../src/order-book/order-book.service';
import { BookDepth } from '../src/order-book/order-book.types';
import { OrdersService } from '../src/orders/orders.service';
import { fakeDb } from './setup/fake-db';
import { noFundsCheck } from './setup/no-funds-check';

// fake db and fake feed: the feed remembers every published book
function createService() {
  const rows = new Map<string, Order>();
  const fakeRepo = {
    count: async () => 0,
    exists: async () => true,
    create: (data: Order[]) => data,
    save: async (data: Order | Order[]) => {
      for (const order of Array.isArray(data) ? data : [data]) {
        rows.set(order.id, { ...order });
      }
      return data;
    },
    findOne: async ({ where }: { where: Partial<Order> }) => rows.get(where.id as string) ?? null,
  };

  const db = fakeDb((id) => rows.get(id), (o) => rows.set(o.id, o));
  const orderBook = new OrderBookService();
  const sent: BookDepth[] = [];
  const fakeFeed = {
    publish: (_: string, depth: BookDepth) => sent.push(depth),
    publishTrades: jest.fn(),
  };
  const service = new OrdersService(
    fakeRepo as unknown as Repository<Order>,
    orderBook,
    fakeFeed as unknown as BookFeedService,
    {
      claim: async () => undefined,
      write: (_: string, work: (...args: unknown[]) => unknown) =>
        work(fakeRepo, { insert: jest.fn() }, async () => 1, db),
    } as unknown as InstrumentOwnershipService,
    noFundsCheck,
  );
  return { service, orderBook, sent, rows };
}

const order = (side: 'buy' | 'sell', quantity: number) => ({
  instrument: 'ABC',
  side,
  price: 100,
  quantity,
});

describe('live order book', () => {
  it('sends the book after every change with the next number', async () => {
    const { service, sent, rows } = createService();

    await service.submitOrder(order('sell', 1), 'alice');
    await service.cancelOrder([...rows.keys()][0], 'alice');
    service.onModuleDestroy(); // sends what still waits for its 50 ms

    expect(sent.map((book) => book.seq)).toEqual([1, 2]);
    expect(sent[1].asks).toEqual([]);
  });

  // a full book ahead of the last update would not fit the next one, and the page
  // would ask for the full book again and again
  it('never gives out a full book which is ahead of the watchers', async () => {
    const { service, sent } = createService();
    await service.submitOrder(order('sell', 1), 'alice');
    await service.submitOrder(order('sell', 1), 'alice'); // waits for its 50 ms
    expect(sent).toHaveLength(1);

    const full = await service.getDepth('ABC');

    expect(full.seq).toBe(2);
    expect(sent.map((book) => book.seq)).toEqual([1, 2]);
    service.onModuleDestroy();
  });

  it('counts the levels again only after a change', async () => {
    const { service, orderBook, rows } = createService();
    await service.submitOrder(order('sell', 3), 'alice');
    const before = orderBook.depth('ABC');
    expect(orderBook.depth('ABC')).toBe(before);

    await service.submitOrder(order('buy', 1), 'bob');
    expect(orderBook.depth('ABC').asks).toEqual([{ price: '100.00', quantity: '2.00000000' }]);
    await service.cancelOrder([...rows.keys()][0], 'alice');
    expect(orderBook.depth('ABC').asks).toEqual([]);
    service.onModuleDestroy();
  });

  it('sums quantity per price and hides order owners', async () => {
    const { service, orderBook } = createService();

    await service.submitOrder(order('sell', 3), 'alice');
    await service.submitOrder(order('sell', 2), 'bob');
    await service.submitOrder(order('buy', 1), 'carol');

    expect(orderBook.depth('ABC').asks).toEqual([{ price: '100.00', quantity: '4.00000000' }]);
  });
});
