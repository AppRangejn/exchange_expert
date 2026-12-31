import { ConflictException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { InstrumentOwnershipService } from '../src/locks/instrument-ownership.service';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { Order } from '../src/database/entities/order.entity';
import { OrderBookService } from '../src/order-book/order-book.service';
import { OrdersService } from '../src/orders/orders.service';
import { fakeDb } from './setup/fake-db';
import { noFundsCheck } from './setup/no-funds-check';

function createService() {
  const rows = new Map<string, Order>();
  const repo = {
    create: (data: Order[]) => data,
    save: async (order: Order) => rows.set(order.id, order),
    // where.status is In([...]), its list is in "value"
    find: async (options: {
      where: { ownerId: string; status: { value: string[] } };
      take?: number;
    }) =>
      [...rows.values()]
        .filter(
          (o) =>
            o.ownerId === options.where.ownerId && options.where.status.value.includes(o.status),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, options.take),
    count: async ({ where }: { where: { ownerId: string } }) =>
      [...rows.values()].filter(
        (o) => o.ownerId === where.ownerId && ['open', 'partially_filled'].includes(o.status),
      ).length,
  };
  const db = fakeDb((id) => rows.get(id), (o) => rows.set(o.id, o));
  const service = new OrdersService(
    repo as unknown as Repository<Order>,
    new OrderBookService(),
    { publish: jest.fn(), publishTrades: jest.fn() } as unknown as BookFeedService,
    {
      claim: async () => undefined,
      write: (_: string, work: (...args: unknown[]) => unknown) =>
        work(repo, { insert: jest.fn() }, async () => 1, db),
    } as unknown as InstrumentOwnershipService,
    noFundsCheck,
  );
  return { service, rows };
}

describe('limit of waiting orders', () => {
  const order = (side: 'buy' | 'sell', price: number) => ({
    instrument: 'AAPL',
    side,
    price,
    quantity: 1,
  });

  beforeAll(() => (process.env.MAX_OPEN_ORDERS = '2'));
  afterAll(() => delete process.env.MAX_OPEN_ORDERS);

  it('refuses one more waiting order and saves nothing', async () => {
    const { service, rows } = createService();
    await service.submitOrder(order('buy', 10), 'alice');
    await service.submitOrder(order('buy', 11), 'alice');

    await expect(service.submitOrder(order('buy', 12), 'alice')).rejects.toThrow(ConflictException);
    expect(rows.size).toBe(2);
  });

  it('still lets a user at the limit trade at once', async () => {
    const { service } = createService();
    await service.submitOrder(order('buy', 10), 'alice');
    await service.submitOrder(order('buy', 11), 'alice');
    await service.submitOrder(order('sell', 20), 'bob');

    await expect(service.submitOrder(order('buy', 20), 'alice')).resolves.toHaveLength(1);
  });

  it('lists every waiting order and the last 100 finished ones, only of this user', async () => {
    const { service, rows } = createService();
    const add = (id: string, ownerId: string, status: Order['status'], at: number) =>
      rows.set(id, { id, ownerId, status, createdAt: new Date(at) } as Order);
    add('old-waiting', 'alice', 'open', 1);
    for (let i = 0; i < 105; i += 1) add(`done-${i}`, 'alice', 'filled', 10 + i);
    add('new-waiting', 'alice', 'partially_filled', 1000);
    add('not-mine', 'bob', 'open', 2000);

    const ids = (await service.listOwn('alice')).map((o) => o.id);

    expect(ids).toHaveLength(102);
    expect(ids[0]).toBe('new-waiting'); // newest first
    expect(ids[ids.length - 1]).toBe('old-waiting'); // old, but still waiting
    expect(ids).not.toContain('done-4');
    expect(ids).not.toContain('not-mine');
  });
});
