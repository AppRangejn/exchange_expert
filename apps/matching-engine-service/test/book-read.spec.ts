import { Repository } from 'typeorm';
import { InstrumentOwnershipService } from '../src/locks/instrument-ownership.service';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { Order } from '../src/database/entities/order.entity';
import { OrderBookService } from '../src/order-book/order-book.service';
import { OrdersService } from '../src/orders/orders.service';
import { noFundsCheck } from './setup/no-funds-check';

function createService(instrumentExists: boolean) {
  const claim = jest.fn(async () => undefined);
  const service = new OrdersService(
    { exists: async () => instrumentExists } as unknown as Repository<Order>,
    new OrderBookService(),
    {} as BookFeedService,
    { claim } as unknown as InstrumentOwnershipService,
    noFundsCheck,
  );
  return { service, claim };
}

describe('reading a book', () => {
  it('does not take ownership of an instrument which nobody has traded', async () => {
    const { service, claim } = createService(false);
    await expect(service.getDepth('NOBODY')).resolves.toEqual({ seq: 0, bids: [], asks: [] });
    expect(claim).not.toHaveBeenCalled();
  });

  it('takes ownership of an instrument which has orders', async () => {
    const { service, claim } = createService(true);
    await service.getDepth('AAPL');
    expect(claim).toHaveBeenCalledTimes(1);
  });
});
