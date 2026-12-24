import { Repository } from 'typeorm';
import { runWithTrace } from '../src/logging/trace';
import { InstrumentOwnershipService } from '../src/locks/instrument-ownership.service';
import { BookFeedService } from '../src/orders/book-feed.service';
import { Order } from '../src/orders/entities/order.entity';
import { TradeRecord } from '../src/orders/entities/trade.entity';
import { OrderBookService } from '../src/orders/order-book.service';
import { OrdersService } from '../src/orders/orders.service';

function createService() {
  const saved: TradeRecord[] = [];
  const orders = {
    create: (data: Order[]) => data,
    save: async (data: Order[]) => data,
    count: async () => 0,
  };
  const trades = { insert: jest.fn(async (rows: TradeRecord[]) => saved.push(...rows)) };

  const service = new OrdersService(
    orders as unknown as Repository<Order>,
    new OrderBookService(),
    { publish: jest.fn(), publishTrades: jest.fn() } as unknown as BookFeedService,
    {
      claim: async () => undefined,
      write: (_: string, work: (o: unknown, t: unknown) => unknown) => work(orders, trades),
    } as unknown as InstrumentOwnershipService,
  );
  return { service, saved, trades };
}

const order = (side: 'buy' | 'sell', quantity: number) => ({
  instrument: 'ABC',
  side,
  price: 100,
  quantity,
});

describe('trades are saved', () => {
  it('saves who bought from whom, how much and for what price', async () => {
    const { service, saved } = createService();

    await service.submitOrder(order('sell', 3), 'alice');
    await service.submitOrder(order('buy', 1), 'bob');

    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      buyerId: 'bob',
      sellerId: 'alice',
      price: '100.00',
      quantity: '1.00000000',
    });
  });

  it('does not tell the client who the other side is', async () => {
    const { service } = createService();

    await service.submitOrder(order('sell', 1), 'alice');
    const [answer] = await service.submitOrder(order('buy', 1), 'bob');

    expect(Object.keys(answer).sort()).toEqual([
      'executedAt',
      'id',
      'instrument',
      'price',
      'quantity',
    ]);
  });

  it('remembers the trace id of the request which caused the trade', async () => {
    const { service, saved } = createService();

    await service.submitOrder(order('sell', 1), 'alice');
    await runWithTrace('bob-request', () => service.submitOrder(order('buy', 1), 'bob'));

    expect(saved[0].traceId).toBe('bob-request');
  });

  it('writes nothing when there is no match', async () => {
    const { service, trades } = createService();

    await service.submitOrder(order('sell', 1), 'alice');

    expect(trades.insert).not.toHaveBeenCalled();
  });
});
