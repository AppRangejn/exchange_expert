import { ConflictException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Order } from '../src/orders/entities/order.entity';
import { OrdersService } from '../src/orders/orders.service';
import { OrderBookService } from '../src/orders/order-book.service';
import { OrdersGateway } from '../src/orders/gateway/orders.gateway';

// fake db that stores copies, like a real one:
// a change is visible only after save()
function createService() {
  const rows = new Map<string, Order>();

  const fakeRepo = {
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

  const service = new OrdersService(
    fakeRepo as unknown as Repository<Order>,
    new OrderBookService(),
    { broadcastDepth: jest.fn() } as unknown as OrdersGateway,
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

  it('does not allow cancelling a filled order', async () => {
    const { service, orderOf } = createService();

    await service.submitOrder(sell(1), 'alice');
    await service.submitOrder(buy(1), 'bob');
    const attempt = service.cancelOrder(orderOf('alice').id, 'alice');

    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
  });
});
