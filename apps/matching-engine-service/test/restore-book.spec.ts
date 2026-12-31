import { Repository } from 'typeorm';
import { InstrumentOwnershipService } from '../src/locks/instrument-ownership.service';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { Order } from '../src/database/entities/order.entity';
import { OrderBookService } from '../src/order-book/order-book.service';
import { OrdersService } from '../src/orders/orders.service';
import { fakeDb } from './setup/fake-db';
import { noFundsCheck } from './setup/no-funds-check';

// what a new owner does after a failover: the book comes from the database
function newOwner(open: Order[], epoch: number) {
  const saved = new Map<string, Order>();
  const repo = {
    find: async () => open,
    create: (data: Order[]) => data,
    save: async (order: Order) => saved.set(order.id, order),
    count: async () => 0,
  };
  const db = fakeDb(
    (id) => saved.get(id) ?? open.find((o) => o.id === id),
    (o) => saved.set(o.id, o),
  );
  const book = new OrderBookService();
  let taken = false;
  const service = new OrdersService(
    repo as unknown as Repository<Order>,
    book,
    { publish: jest.fn(), publishTrades: jest.fn() } as unknown as BookFeedService,
    {
      claim: async (_: string, takeover: (epoch: number) => Promise<void>) => {
        if (taken) return;
        taken = true;
        await takeover(epoch);
      },
      write: (_: string, work: (...args: unknown[]) => unknown) =>
        work(repo, { insert: jest.fn() }, async () => 1, db),
    } as unknown as InstrumentOwnershipService,
    noFundsCheck,
  );
  return { service, book, saved };
}

const waiting = (
  id: string,
  price: string,
  second: number,
  remaining = '1.00000000',
): Order => ({
  id,
  ownerId: 'alice',
  instrument: 'AAPL',
  side: 'sell',
  price,
  quantity: '1.00000000',
  remainingQuantity: remaining,
  status: remaining === '1.00000000' ? 'open' : 'partially_filled',
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, second)),
});

describe('book of a new owner', () => {
  // as the database returns them: in no particular order
  const open = [
    waiting('dear', '102.00', 1),
    waiting('late', '100.00', 3),
    waiting('early', '100.00', 2, '0.40000000'),
  ];

  it('keeps price-time priority and what was left of each order', async () => {
    const { service, saved } = newOwner(open, 5);

    const trades = await service.submitOrder(
      { instrument: 'AAPL', side: 'buy', price: 100, quantity: 1 },
      'bob',
    );

    expect(trades.map((t) => t.quantity)).toEqual(['0.40000000', '0.60000000']);
    expect(saved.get('early')).toMatchObject({ status: 'filled' });
    expect(saved.get('late')).toMatchObject({ remainingQuantity: '0.40000000' });
    expect(saved.has('dear')).toBe(false);
  });

  it('numbers its updates above everything the old owner sent', async () => {
    const { service, book } = newOwner(open, 5);

    await service.submitOrder({ instrument: 'AAPL', side: 'buy', price: 1, quantity: 1 }, 'bob');

    expect(book.depth('AAPL').seq).toBe(5_000_000_001);
  });

  it('stays above the old owner even after millions of its updates', async () => {
    const order = { instrument: 'AAPL', side: 'buy', price: 1, quantity: 1 } as const;
    const old = newOwner(open, 5);
    const next = newOwner(open, 6);

    await old.service.submitOrder(order, 'bob');
    await next.service.submitOrder(order, 'bob');

    // Redis refuses a book whose number is not higher than the stored one
    const afterLongLife = old.book.depth('AAPL').seq + 5_000_000;
    expect(next.book.depth('AAPL').seq).toBeGreaterThan(afterLongLife);
  });

  it('loads a very large book and puts a new order after all of it', async () => {
    const large = Array.from({ length: 200_000 }, (_, i) => waiting(`order-${i}`, '100.00', i));
    // the clock of the old owner was ahead, and its order is not the last one
    const newest = new Date(Date.UTC(2100, 0, 1));
    large[1000].createdAt = newest;
    const { service, book } = newOwner(large, 5);

    await service.submitOrder({ instrument: 'AAPL', side: 'buy', price: 1, quantity: 1 }, 'bob');

    const { bids, asks } = book.snapshot('AAPL');
    expect(asks).toHaveLength(200_000);
    expect(bids[0].createdAt.getTime()).toBe(newest.getTime() + 1);
  });
});
