import { ConflictException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Order } from '../src/database/entities/order.entity';
import { OrdersService } from '../src/orders/orders.service';
import { OrderBookService } from '../src/order-book/order-book.service';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { InstrumentOwnershipService } from '../src/locks/instrument-ownership.service';
import { fakeDb } from './setup/fake-db';
import { noFundsCheck } from './setup/no-funds-check';

// fake db that stores copies, like a real one:
// a change is visible only after save()
function createService() {
  const rows = new Map<string, Order>();

  const fakeRepo = {
    count: async () => 0,
    create: (data: Order | Order[]) => data,
    save: async (data: Order | Order[]) => {
      for (const order of Array.isArray(data) ? data : [data]) {
        rows.set(order.id, { ...order });
      }
      return data;
    },
    findOne: async ({ where }: { where: Partial<Order> }) => {
      const row = rows.get(where.id as string);
      return row && row.ownerId === where.ownerId ? { ...row } : null;
    },
  };

  const db = fakeDb((id) => rows.get(id), (o) => rows.set(o.id, o));
  const service = new OrdersService(
    fakeRepo as unknown as Repository<Order>,
    new OrderBookService(),
    { publish: jest.fn(), publishTrades: jest.fn() } as unknown as BookFeedService,
    {
      claim: async () => undefined,
      write: (_: string, work: (...args: unknown[]) => unknown) =>
        work(fakeRepo, { insert: jest.fn() }, async () => 1, db),
    } as unknown as InstrumentOwnershipService,
    noFundsCheck,
  );
  const orderOf = (ownerId: string) =>
    [...rows.values()].find((o) => o.ownerId === ownerId) as Order;

  return { service, orderOf };
}

const sell = (quantity: number) =>
  ({ instrument: 'ABC', side: 'sell', price: 100, quantity }) as const;
const buy = (quantity: number) =>
  ({ instrument: 'ABC', side: 'buy', price: 100, quantity }) as const;

describe('fills are saved for resting orders', () => {
  it('marks a fully filled resting order as filled', async () => {
    const { service, orderOf } = createService();

    await service.submitOrder(sell(1), 'alice');
    await service.submitOrder(buy(1), 'bob');

    expect(orderOf('alice').status).toBe('filled');
    expect(Number(orderOf('alice').remainingQuantity)).toBe(0);
  });

  it('saves the remainder of a partially filled resting order', async () => {
    const { service, orderOf } = createService();

    await service.submitOrder(sell(3), 'alice');
    await service.submitOrder(buy(1), 'bob');

    expect(orderOf('alice').status).toBe('partially_filled');
    expect(Number(orderOf('alice').remainingQuantity)).toBe(2);
  });

  it('keeps what was already traded when the rest is cancelled', async () => {
    const { service, orderOf } = createService();

    await service.submitOrder(sell(3), 'alice');
    await service.submitOrder(buy(1), 'bob');
    await service.cancelOrder(orderOf('alice').id, 'alice');

    expect(orderOf('alice').status).toBe('cancelled');
    expect(Number(orderOf('alice').remainingQuantity)).toBe(2);
  });

  it('does not allow cancelling a filled order', async () => {
    const { service, orderOf } = createService();

    await service.submitOrder(sell(1), 'alice');
    await service.submitOrder(buy(1), 'bob');
    const attempt = service.cancelOrder(orderOf('alice').id, 'alice');

    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
  });
});
