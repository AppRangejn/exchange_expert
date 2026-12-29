import { randomUUID } from 'crypto';
import Redis from 'ioredis';
import { DataSource } from 'typeorm';
import { TradeRecord } from '../src/database/entities/trade.entity';
import { TRADE_INSTRUMENTS, tradeStream } from '../src/trades/queue-names';
import { TradePublisherService } from '../src/trades/trade-publisher.service';

// needs a real Redis: docker compose up -d redis
describe('TradePublisherService', () => {
  const instrument = `T${randomUUID().slice(0, 8)}`;
  const stream = tradeStream(instrument);
  let redis: Redis;
  let publisher: TradePublisherService;

  // fake db with one unpublished trade
  function createPublisher(lockIsFree = true) {
    const trade = { id: 'trade-1', instrument, buyerId: 'bob', sellerId: 'alice' } as TradeRecord;
    const repo = {
      find: async () => (trade.publishedAt ? [] : [trade]),
      update: async (_: unknown, change: Partial<TradeRecord>) => Object.assign(trade, change),
    };
    const manager = { query: async () => [{ locked: lockIsFree }], getRepository: () => repo };
    const dataSource = { transaction: (work: (m: unknown) => unknown) => work(manager) };

    publisher = new TradePublisherService(dataSource as unknown as DataSource);
    return { publisher, trade };
  }

  beforeAll(() => {
    redis = new Redis({ port: Number(process.env.REDIS_PORT ?? 6379) });
  });
  afterEach(async () => {
    await publisher.onModuleDestroy();
    await redis.del(stream);
    await redis.srem(TRADE_INSTRUMENTS, instrument);
  });
  afterAll(() => redis.quit());

  // the publisher connects in the background
  const connected = () => new Promise((resolve) => setTimeout(resolve, 200));

  it('sends a trade once and marks it', async () => {
    const { publisher, trade } = createPublisher();
    await connected();

    await publisher.publishPending();
    await publisher.publishPending();

    const entries = await redis.xrange(stream, '-', '+');
    expect(entries).toHaveLength(1);
    expect(JSON.parse(entries[0][1][1])).toMatchObject({ tradeId: 'trade-1', buyerId: 'bob' });
    expect(trade.publishedAt).toBeInstanceOf(Date);
  });

  it('keeps the trade for later if Redis does not accept it', async () => {
    const { publisher, trade } = createPublisher();
    await connected();
    await redis.set(stream, 'not a stream'); // makes XADD fail

    expect(await publisher.publishPending()).toBe(0);
    expect(trade.publishedAt).toBeUndefined();

    await redis.del(stream);
    expect(await publisher.publishPending()).toBe(1);
  });

  it('sends a long backlog at once, not one batch per tick', async () => {
    const waiting = Array.from(
      { length: 250 },
      (_, i) => ({ id: `trade-${i}`, instrument }) as TradeRecord,
    );
    const repo = {
      find: async () => waiting.filter((t) => !t.publishedAt).slice(0, 100),
      update: async (where: { id: { value: string[] } }, change: Partial<TradeRecord>) =>
        waiting
          .filter((t) => where.id.value.includes(t.id))
          .forEach((t) => Object.assign(t, change)),
    };
    const manager = { query: async () => [{ locked: true }], getRepository: () => repo };
    const dataSource = { transaction: (work: (m: unknown) => unknown) => work(manager) };
    publisher = new TradePublisherService(dataSource as unknown as DataSource);
    await connected();

    await publisher.publishBacklog();

    expect(await redis.xlen(stream)).toBe(250);
    expect(waiting.every((t) => t.publishedAt)).toBe(true);
  });

  it('does nothing while another instance is publishing', async () => {
    const { publisher } = createPublisher(false);

    expect(await publisher.publishPending()).toBe(0);
  });
});
