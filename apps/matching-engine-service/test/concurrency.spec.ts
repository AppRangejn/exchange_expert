import { Repository } from 'typeorm';
import { Order } from '../src/orders/entities/order.entity';
import { OrdersService } from '../src/orders/orders.service';
import { OrderBookService } from '../src/orders/order-book.service';
import { BookFeedService } from '../src/orders/book-feed.service';
import { InstrumentOwnershipService } from '../src/locks/instrument-ownership.service';

// fake db, save is slow on purpose so two requests can overlap
function createService() {
  const fakeRepo = {
    create: (order: Partial<Order>) => order,
    save: jest.fn(async (order: Partial<Order>) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return order;
    }),
  };

  const orderBook = new OrderBookService();
  const service = new OrdersService(
    fakeRepo as unknown as Repository<Order>,
    orderBook,
    { publish: jest.fn(), publishTrades: jest.fn() } as unknown as BookFeedService,
    {
      claim: async () => undefined,
      write: (_: string, work: (orders: unknown, trades: unknown) => unknown) =>
        work(fakeRepo, { insert: jest.fn() }),
    } as unknown as InstrumentOwnershipService,
  );
  return { service, orderBook };
}

describe('submitOrder concurrency', () => {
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
});
