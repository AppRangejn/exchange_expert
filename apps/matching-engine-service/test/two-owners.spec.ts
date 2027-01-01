import { randomUUID } from 'crypto';
import Redis from 'ioredis';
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

// Two engines, each with its own memory and connections, on real Postgres and
// Redis: docker compose up -d exchange-db redis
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
const SWITCHING = 'Біржа перемикається на інший сервер, спробуйте ще';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// the private connection of the lock service
const redisOf = (lock: RedisLockService) => (lock as unknown as { client: Redis }).client;

// a promise which the test finishes when it wants to
function gate() {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

describe('two engines and one instrument', () => {
  let admin: DataSource;
  let redis: Redis;
  let instrument: string;
  let started: { stop: () => Promise<void> }[] = [];

  beforeAll(async () => {
    admin = await new DataSource(connection).initialize();
    await admin.query(`create schema ${schema}`);
    redis = new Redis({ port: Number(process.env.REDIS_PORT ?? 6379) });
  });
  beforeEach(() => {
    instrument = `T${randomUUID().slice(0, 8).toUpperCase()}`;
  });
  afterEach(async () => {
    await Promise.all(started.map(({ stop }) => stop()));
    started = [];
    delete process.env.INSTANCE_URL;
    delete process.env.OWNER_TTL_MS;
  });
  afterAll(async () => {
    await redis.quit();
    await admin.query(`drop schema ${schema} cascade`);
    await admin.destroy();
  });

  async function engine(name: string) {
    const options = databaseOptions();
    const dataSource = await connectAndMigrate({
      ...options,
      ...connection,
      schema,
      // with the real timeouts of the engine
      extra: { ...options.extra, options: `-c search_path=${schema},public` },
    } as DataSourceOptions);
    process.env.INSTANCE_URL = `http://${name}`;
    const lock = new RedisLockService();
    const ownership = new InstrumentOwnershipService(lock, dataSource);
    const orders = new OrdersService(
      dataSource.getRepository(Order),
      new OrderBookService(),
      { publish: () => undefined, publishTrades: () => undefined } as unknown as BookFeedService,
      ownership,
      noFundsCheck,
    );
    const stop = async () => {
      await ownership.onModuleDestroy();
      // the "dead" engine is already disconnected
      if (redisOf(lock).status !== 'end') await lock.onApplicationShutdown();
      await dataSource.destroy();
    };
    started.push({ stop });
    return { orders, ownership, lock };
  }

  const order = (side: 'buy' | 'sell', quantity = 1) => ({ instrument, side, price: 100, quantity });
  const key = () => `owner:${instrument}`;
  // A frozen process does not renew its key and does not know that time has
  // passed. When it wakes up, it still believes that it is the owner
  const keyExpires = () => redis.del(key());
  const inDb = async (table: 'orders' | 'trades') => {
    const [{ count }] = await admin.query(
      `select count(*)::int as count from ${schema}.${table} where instrument = $1`,
      [instrument],
    );
    return count as number;
  };

  it('only one gets it when both ask at the same moment', async () => {
    const engines = [await engine('one'), await engine('two')];

    const answers = await Promise.allSettled(
      engines.map(({ orders }) => orders.submitOrder(order('sell'), 'alice')),
    );

    const winner = answers.findIndex(({ status }) => status === 'fulfilled');
    const loser = answers.find(({ status }) => status === 'rejected') as PromiseRejectedResult;
    // the loser knows where to send the order
    expect(loser.reason).toMatchObject({ ownerUrl: ['http://one', 'http://two'][winner] });
    expect(await inDb('orders')).toBe(1);
  });

  it('an old owner which wakes up cannot sell the same thing twice', async () => {
    const [old, next] = [await engine('old'), await engine('next')];
    await old.orders.submitOrder(order('sell'), 'alice');
    await keyExpires();
    expect(await next.orders.submitOrder(order('buy'), 'bob')).toHaveLength(1);

    // in the memory of the old owner the order of alice still waits
    expect((await old.ownership.ownedInstruments()).includes(instrument)).toBe(true);
    await expect(old.orders.submitOrder(order('buy'), 'carol')).rejects.toThrow(SWITCHING);

    expect(await inDb('trades')).toBe(1);
    expect(await inDb('orders')).toBe(2);
    // it gave up its own claim, not the key of the new owner
    expect(await redis.get(key())).toContain('http://next|');
    await expect(old.orders.submitOrder(order('buy'), 'carol')).rejects.toMatchObject({
      ownerUrl: 'http://next',
    });
  });

  it('an old owner cannot cancel an order either', async () => {
    const [old, next] = [await engine('old'), await engine('next')];
    await old.orders.submitOrder(order('sell'), 'alice');
    const [{ id }] = await old.orders.listOwn('alice');
    await keyExpires();
    await next.orders.submitOrder(order('buy', 0.5), 'bob');

    await expect(old.orders.cancelOrder(id, 'alice')).rejects.toThrow(SWITCHING);

    expect((await next.orders.listOwn('alice'))[0].status).toBe('partially_filled');
  });

  it('the new owner waits for a write in progress and sees its order', async () => {
    const [old, next] = [await engine('old'), await engine('next')];
    await old.orders.submitOrder(order('sell'), 'alice');
    const [saved, commit] = [gate(), gate()];
    const writing = old.ownership.write(instrument, async (orders) => {
      const [alice] = await orders.find({ where: { instrument } });
      await orders.insert({ ...alice, id: randomUUID(), createdAt: new Date() });
      saved.open();
      await commit.opened;
    });
    await saved.opened;

    // the key is free, but the transaction of the old owner is still open
    await keyExpires();
    let tookOver = false;
    const depth = next.orders.getDepth(instrument).finally(() => (tookOver = true));
    await sleep(500);
    expect(tookOver).toBe(false);

    commit.open();
    await writing;
    expect((await depth).asks).toEqual([{ price: '100.00', quantity: '2.00000000' }]);
  });

  it('an owner frozen inside a write holds the others for a limited time', async () => {
    const [old, next] = [await engine('old'), await engine('next')];
    await old.orders.submitOrder(order('sell'), 'alice');
    const [saved, wakeUp] = [gate(), gate()];
    const writing = old.ownership.write(instrument, async (orders) => {
      const [alice] = await orders.find({ where: { instrument } });
      await orders.insert({ ...alice, id: randomUUID(), createdAt: new Date() });
      saved.open();
      await wakeUp.opened;
    });
    writing.catch(() => undefined);
    await saved.opened;
    await keyExpires();

    // Postgres closes the silent transaction after 3 s
    expect((await next.orders.getDepth(instrument)).asks).toEqual([
      { price: '100.00', quantity: '1.00000000' },
    ]);
    wakeUp.open();
    // the user is told to check, and the order was not saved
    await expect(writing).rejects.toThrow('Сервер не відповів, перевірте свої заявки');
    expect(await inDb('orders')).toBe(1);
  }, 15_000);

  it('a dead owner is replaced after the time of its key, not earlier', async () => {
    process.env.OWNER_TTL_MS = '1000';
    const [dead, next] = [await engine('dead'), await engine('next')];
    await dead.orders.submitOrder(order('sell'), 'alice');
    // no renewal and no goodbye any more
    redisOf(dead.lock).disconnect();

    await expect(next.orders.submitOrder(order('buy'), 'bob')).rejects.toMatchObject({
      ownerUrl: 'http://dead',
    });
    await sleep(1100);
    // the order of alice is there and is filled once
    expect(await next.orders.submitOrder(order('buy'), 'bob')).toHaveLength(1);
    expect(await inDb('trades')).toBe(1);
  });
});
