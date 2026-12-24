import { ConflictException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { InstrumentOwnershipService } from '../src/locks/instrument-ownership.service';
import { BookFeedService } from '../src/orders/book-feed.service';
import { Order } from '../src/orders/entities/order.entity';
import { OrderBookService } from '../src/orders/order-book.service';
import { OrdersService } from '../src/orders/orders.service';

function createService() {
  const rows = new Map<string, Order>();
  const repo = {
    create: (data: Order[]) => data,
    save: async (orders: Order[]) => orders.forEach((o) => rows.set(o.id, o)),
    count: async ({ where }: { where: { ownerId: string } }) =>
      [...rows.values()].filter(
        (o) => o.ownerId === where.ownerId && ['open', 'partially_filled'].includes(o.status),
      ).length,
  };
  const service = new OrdersService(
    repo as unknown as Repository<Order>,
    new OrderBookService(),
    { publish: jest.fn(), publishTrades: jest.fn() } as unknown as BookFeedService,
    {
      claim: async () => undefined,
      write: (_: string, work: (orders: unknown, trades: unknown) => unknown) =>
        work(repo, { insert: jest.fn() }),
    } as unknown as InstrumentOwnershipService,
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
});
