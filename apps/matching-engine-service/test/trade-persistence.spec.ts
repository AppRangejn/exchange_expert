import { Repository } from 'typeorm';
import { runWithTrace } from '../src/logging/trace-context';
import { InstrumentOwnershipService } from '../src/locks/instrument-ownership.service';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { Order } from '../src/database/entities/order.entity';
import { TradeRecord } from '../src/database/entities/trade.entity';
import { OrderBookService } from '../src/order-book/order-book.service';
import { OrdersService } from '../src/orders/orders.service';
import { fakeDb } from './setup/fake-db';
import { noFundsCheck } from './setup/no-funds-check';

function createService() {
  const saved: TradeRecord[] = [];
  const rows = new Map<string, Order>();
  const db = fakeDb((id) => rows.get(id), (o) => rows.set(o.id, o));
  const orders = {
    create: (data: Order) => data,
    save: async (order: Order) => rows.set(order.id, order),
    count: async () => 0,
  };
  const trades = { insert: jest.fn(async (rows: TradeRecord[]) => saved.push(...rows)) };

  const orderBook = new OrderBookService();
  const service = new OrdersService(
    orders as unknown as Repository<Order>,
    orderBook,
    { publish: jest.fn(), publishTrades: jest.fn() } as unknown as BookFeedService,
    {
      claim: async () => undefined,
      write: (_: string, work: (...args: unknown[]) => unknown) =>
        work(orders, trades, async () => 1, db),
    } as unknown as InstrumentOwnershipService,
    noFundsCheck,
  );
  return { service, saved, trades, orderBook, rows };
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
      'seq',
    ]);
  });

  it('remembers the trace id of the request which caused the trade', async () => {
    const { service, saved } = createService();

    await service.submitOrder(order('sell', 1), 'alice');
    await runWithTrace('bob-request', () => service.submitOrder(order('buy', 1), 'bob'));

    expect(saved[0].traceId).toBe('bob-request');
  });

  it('saves an order which fills thousands of small ones', async () => {
    const { service, saved, trades, orderBook, rows } = createService();
    const asks = Array.from({ length: 7000 }, (_, i) => ({
      id: `small-${i}`,
      ownerId: 'alice',
      instrument: 'ABC',
      side: 'sell' as const,
      price: '100.00',
      quantity: '1.00000000',
      remainingQuantity: '1.00000000',
      status: 'open' as const,
      createdAt: new Date(i),
    }));
    orderBook.restore('ABC', { bids: [], asks }, 0);
    asks.forEach((ask) => rows.set(ask.id, ask));
    // like Postgres: one statement cannot carry more than 65 535 values
    trades.insert.mockImplementation(async (rows: TradeRecord[]) => {
      if (rows.length * Object.keys(rows[0]).length > 65_535) throw new Error('too many values');
      return saved.push(...rows);
    });

    await expect(service.submitOrder(order('buy', 7000), 'bob')).resolves.toHaveLength(7000);
    expect(saved).toHaveLength(7000);
  });

  it('writes nothing when there is no match', async () => {
    const { service, trades } = createService();

    await service.submitOrder(order('sell', 1), 'alice');

    expect(trades.insert).not.toHaveBeenCalled();
  });
});
