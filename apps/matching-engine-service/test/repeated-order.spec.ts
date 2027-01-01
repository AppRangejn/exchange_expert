import { randomUUID } from 'crypto';
import { DataSource, DataSourceOptions } from 'typeorm';
import { databaseOptions } from '../src/database/database.config';
import { Order } from '../src/database/entities/order.entity';
import { connectAndMigrate } from '../src/database/run-migrations';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { InstrumentOwnershipService } from '../src/locks/instrument-ownership.service';
import { RedisLockService } from '../src/locks/redis-lock.service';
import { OrderBookService } from '../src/order-book/order-book.service';
import { OrdersService } from '../src/orders/orders.service';
import { noFundsCheck } from './setup/no-funds-check';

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

describe('an order which is sent again', () => {
  let admin: DataSource;
  let db: DataSource;
  let lock: RedisLockService;
  let ownership: InstrumentOwnershipService;
  let orders: OrdersService;
  // unique: the owner of an instrument is written to the shared Redis
  const [ABC, XYZ] = ['A', 'X'].map((c) => `${c}${randomUUID().slice(0, 8).toUpperCase()}`);

  beforeAll(async () => {
    admin = await new DataSource(connection).initialize();
    await admin.query(`create schema ${schema}`);
    db = await connectAndMigrate({
      ...databaseOptions(),
      ...connection,
      schema,
      extra: { options: `-c search_path=${schema},public` },
    } as DataSourceOptions);
    lock = new RedisLockService();
    ownership = new InstrumentOwnershipService(lock, db);
    orders = new OrdersService(
      db.getRepository(Order),
      new OrderBookService(),
      { publish: () => undefined, publishTrades: () => undefined } as unknown as BookFeedService,
      ownership,
      noFundsCheck,
    );
  });
  afterAll(async () => {
    await ownership.onModuleDestroy();
    await lock.onApplicationShutdown();
    await db.destroy();
    await admin.query(`drop schema ${schema} cascade`);
    await admin.destroy();
  });

  const send = (
    who: string,
    side: 'buy' | 'sell',
    quantity: number,
    clientOrderId?: string,
    instrument = ABC,
  ) => orders.submitOrder({ instrument, side, price: 100, quantity, clientOrderId }, who);
  const countOf = async (who: string) => (await orders.listOwn(who)).length;

  it('is placed once and gets the first answer, also after more trades', async () => {
    const [alice, bob, id] = [randomUUID(), randomUUID(), randomUUID()];
    await send(bob, 'sell', 1);
    const first = await send(alice, 'buy', 3, id); // trades 1, the rest waits
    await send(bob, 'sell', 2); // fills the rest later

    const again = await send(alice, 'buy', 3, id);

    expect(first).toHaveLength(1);
    expect(again).toEqual(first);
    expect(await countOf(alice)).toBe(1);
  });

  it('is placed once when many copies come at the same moment', async () => {
    const [alice, id] = [randomUUID(), randomUUID()];

    const answers = await Promise.all(Array.from({ length: 10 }, () => send(alice, 'buy', 1, id)));

    expect(answers).toEqual(Array(10).fill([]));
    expect(await countOf(alice)).toBe(1);
  });

  it('refuses an id which another order of this user has', async () => {
    const [alice, bob, id] = [randomUUID(), randomUUID(), randomUUID()];
    await send(alice, 'buy', 1, id);

    await expect(send(alice, 'buy', 2, id)).rejects.toMatchObject({ status: 409 });
    expect(await countOf(alice)).toBe(1);
    // the ids of other people do not matter
    await expect(send(bob, 'buy', 1, id)).resolves.toEqual([]);
  });

  it('one id for two instruments at once gives one order, and nobody loses the instrument', async () => {
    const starter = randomUUID();
    await send(starter, 'buy', 1, undefined, XYZ);
    const epochs = () => db.query('select instrument, epoch from instrument_owners order by 1');
    const before = await epochs();

    for (let i = 0; i < 10; i += 1) {
      const [alice, id] = [randomUUID(), randomUUID()];
      const answers = await Promise.allSettled([
        send(alice, 'buy', 1, id, ABC),
        send(alice, 'buy', 1, id, XYZ),
      ]);
      const refused = answers.filter((a) => a.status === 'rejected') as PromiseRejectedResult[];
      expect(refused.map(({ reason }) => reason.status)).toEqual([409]);
      expect(await countOf(alice)).toBe(1);
    }
    expect(ownership.ownedInstruments()).toEqual([ABC, XYZ].sort());
    expect(await epochs()).toEqual(before);
  });

  it('two equal orders without an id, or with different ones, are two orders', async () => {
    const alice = randomUUID();
    await send(alice, 'buy', 1);
    await send(alice, 'buy', 1);
    await send(alice, 'buy', 1, randomUUID());
    await send(alice, 'buy', 1, randomUUID());

    expect(await countOf(alice)).toBe(4);
  });
});
