import { NotFoundException } from '@nestjs/common';
import { OrdersService } from '../src/orders/orders.service';
import { OrderBookService } from '../src/orders/order-book.service';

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
    findOne: jest.fn(async ({ where }: any) => {
      const idMatches = where.id === aliceOrder.id;
      const ownerMatches = where.ownerId === undefined || where.ownerId === aliceOrder.ownerId;
      return idMatches && ownerMatches ? aliceOrder : null;
    }),
    save: jest.fn(async (order: any) => order),
  };

  const service = new OrdersService(fakeRepo as any, new OrderBookService());
  return { service, fakeRepo, aliceOrder };
}

describe('cancelOrder', () => {
  it('bob cannot cancel alice order', async () => {
    // setup
    const { service, fakeRepo, aliceOrder } = createService();

    // bob tries to cancel alice order
    const attempt = service.cancelOrder('order-1', 'ABC', 'bob');

    // should fail and nothing is saved
    await expect(attempt).rejects.toBeInstanceOf(NotFoundException);
    expect(fakeRepo.save).not.toHaveBeenCalled();
    expect(aliceOrder.status).toBe('open');
  });

  it('alice can cancel her own order', async () => {
    const { service, aliceOrder } = createService();

    await service.cancelOrder('order-1', 'ABC', 'alice');

    expect(aliceOrder.status).toBe('cancelled');
  });
});
