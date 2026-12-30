import { NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Order } from '../src/database/entities/order.entity';
import { OrdersService } from '../src/orders/orders.service';
import { OrderBookService } from '../src/order-book/order-book.service';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { InstrumentOwnershipService } from '../src/locks/instrument-ownership.service';
import { noFundsCheck } from './setup/no-funds-check';

// fake db
function createService() {
  const aliceOrder = {
    id: 'order-1',
    ownerId: 'alice',
    status: 'open',
    remainingQuantity: '1.00000000',
  };

  const fakeRepo = {
    // looking for order by id and ownerId
    findOne: jest.fn(async ({ where }: { where: Partial<Order> }) => {
      const idMatches = where.id === aliceOrder.id;
      const ownerMatches = where.ownerId === undefined || where.ownerId === aliceOrder.ownerId;
      return idMatches && ownerMatches ? aliceOrder : null;
    }),
    save: jest.fn(async (order: Partial<Order>) => order),
  };

  const service = new OrdersService(
    fakeRepo as unknown as Repository<Order>,
    new OrderBookService(),
    { publish: jest.fn(), publishTrades: jest.fn() } as unknown as BookFeedService,
    {
      claim: async () => undefined,
      write: (_: string, work: (...args: unknown[]) => unknown) =>
        work(fakeRepo, { insert: jest.fn() }, async () => 1),
    } as unknown as InstrumentOwnershipService,
    noFundsCheck,
  );
  return { service, fakeRepo, aliceOrder };
}

describe('cancelOrder', () => {
  it('bob cannot cancel alice order', async () => {
    // setup
    const { service, fakeRepo, aliceOrder } = createService();

    // bob tries to cancel alice order
    const attempt = service.cancelOrder('order-1', 'bob');

    // should fail and nothing is saved
    await expect(attempt).rejects.toBeInstanceOf(NotFoundException);
    expect(fakeRepo.save).not.toHaveBeenCalled();
    expect(aliceOrder.status).toBe('open');
  });

  it('alice can cancel her own order', async () => {
    const { service, aliceOrder } = createService();

    await service.cancelOrder('order-1', 'alice');

    expect(aliceOrder.status).toBe('cancelled');
  });
});
