import { randomUUID } from 'crypto';
import Redis from 'ioredis';
import { DataSource, DataSourceOptions } from 'typeorm';
import { databaseOptions } from '../src/database/database.config';
import { Order } from '../src/database/entities/order.entity';
import { TradeRecord } from '../src/database/entities/trade.entity';
import { connectAndMigrate } from '../src/database/run-migrations';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { InstrumentOwnershipService } from '../src/locks/instrument-ownership.service';
import { RedisLockService } from '../src/locks/redis-lock.service';
import { OrderBookService } from '../src/order-book/order-book.service';
import { OrdersService } from '../src/orders/orders.service';
import { TRADE_INSTRUMENTS, tradeStream } from '../src/trades/queue-names';
import { TradePublisherService } from '../src/trades/trade-publisher.service';
import { noFundsCheck } from './setup/no-funds-check';
import { publishAll } from './setup/publish-all';

// needs real Postgres and Redis: docker compose up -d exchange-db redis
// everything happens in a temporary db schema, your data is not touched
const schema = `test_${randomUUID().slice(0, 8)}`;
const connection = {
  type: 'postgres' as const,
  host: 'localhost',
  port: Number(process.env.TEST_DATABASE_PORT ?? 5433),
  username: 'exchange',
  password: process.env.TEST_DATABASE_PASSWORD ?? 'exchange',
  database: 'exchange',
};

describe('order of trades', () => {
  const instrument = `T${randomUUID().slice(0, 8).toUpperCase()}`;
  let admin: DataSource;
  let dataSource: DataSource;
  let redis: Redis;
  let publisher: TradePublisherService;

  beforeAll(async () => {
    admin = await new DataSource(connection).initialize();
    await admin.query(`create schema ${schema}`);
    dataSource = await connectAndMigrate({
      ...databaseOptions(),
      ...connection,
      schema,
      extra: { options: `-c search_path=${schema},public` },
    } as DataSourceOptions);
    redis = new Redis({ port: Number(process.env.REDIS_PORT ?? 6379) });
    publisher = new TradePublisherService(dataSource);
    await new Promise((resolve) => setTimeout(resolve, 200)); // connecting
  });
  afterAll(async () => {
    jest.useRealTimers();
    await publisher.onModuleDestroy();
    await redis.del(tradeStream(instrument));
    await redis.srem(TRADE_INSTRUMENTS, instrument);
    await redis.quit();
    await dataSource.destroy();
    await admin.query(`drop schema ${schema} cascade`);
    await admin.destroy();
  });

  // an engine with its own memory; every new one takes the instrument over
  const engine = () => {
    const lock = {
      acquire: async () => true,
      release: async () => undefined,
      keepAlive: () => () => undefined,
    } as unknown as RedisLockService;
    return new OrdersService(
      dataSource.getRepository(Order),
      new OrderBookService(),
      { publish: () => undefined, publishTrades: () => undefined } as unknown as BookFeedService,
      new InstrumentOwnershipService(lock, dataSource),
      noFundsCheck,
    );
  };
  const order = (side: 'buy' | 'sell', price: number, quantity: number) => ({
    instrument,
    side,
    price,
    quantity,
  });

  it('stays the same in the queue, after a failed save and with a slow clock', async () => {
    // only the clock is fake: all trades of one engine get the same time
    jest.useFakeTimers({
      now: new Date('2026-01-01T12:00:00Z'),
      doNotFake: [
        'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate',
        'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
      ],
    });
    const made: { id: string; seq: number }[] = [];

    const first = engine();
    for (let i = 0; i < 40; i += 1) await first.submitOrder(order('sell', 100 + (i % 7), 1), 'alice');
    made.push(...(await first.submitOrder(order('buy', 200, 25), 'bob')));

    // the numbers of a save which failed are not lost
    const insert = jest
      .spyOn(dataSource.manager.constructor.prototype, 'insert')
      .mockRejectedValueOnce(new Error('db is down'));
    await expect(first.submitOrder(order('buy', 200, 5), 'bob')).rejects.toThrow();
    insert.mockRestore();

    // the clock of the next owner is an hour behind
    jest.setSystemTime(new Date('2026-01-01T11:00:00Z'));
    made.push(...(await engine().submitOrder(order('buy', 200, 15), 'bob')));

    expect(made.map((trade) => trade.seq)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));

    await publishAll(publisher, dataSource);
    const entries = await redis.xrange(tradeStream(instrument), '-', '+');
    const queued = entries.map(([, fields]) => JSON.parse(fields[1]) as { tradeId: string });
    expect(queued.map((event) => event.tradeId)).toEqual(made.map((trade) => trade.id));
  });

  it('saves every order which was met, or nothing if the database has lost one', async () => {
    const met = `T${randomUUID().slice(0, 8).toUpperCase()}`;
    const rows = dataSource.getRepository(Order);
    const saved = async () =>
      (await rows.find({ where: { instrument: met }, order: { createdAt: 'ASC' } })).map(
        (o) => `${o.ownerId} ${o.status} ${Number(o.remainingQuantity)}`,
      );
    const one = engine();
    for (const owner of ['ann', 'ben', 'cat', 'dan']) {
      await one.submitOrder({ ...order('sell', 100, 2), instrument: met }, owner);
    }

    await one.submitOrder({ ...order('buy', 100, 5), instrument: met }, 'bob');
    const after = ['ann filled 0', 'ben filled 0', 'cat partially_filled 1', 'dan open 2', 'bob filled 0'];
    expect(await saved()).toEqual(after);

    await rows.delete({ instrument: met, ownerId: 'dan' });
    await expect(
      one.submitOrder({ ...order('buy', 100, 3), instrument: met }, 'bob'),
    ).rejects.toThrow();
    expect(await saved()).toEqual(after.filter((line) => !line.startsWith('dan')));
  });

  it('is protected by the database: one number cannot be used twice', async () => {
    const [trade] = await dataSource.getRepository(TradeRecord).find({ take: 1 });

    await expect(
      dataSource.getRepository(TradeRecord).insert({ ...trade, id: randomUUID() }),
    ).rejects.toThrow('UQ_trades_instrument_seq');
  });
});
