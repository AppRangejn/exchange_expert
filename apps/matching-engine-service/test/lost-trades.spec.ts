import { randomUUID } from 'crypto';
import Redis from 'ioredis';
import { DataSource, DataSourceOptions } from 'typeorm';
import { databaseOptions } from '../src/database/database.config';
import { connectAndMigrate } from '../src/database/run-migrations';
import { LostTradesService } from '../src/trades/lost-trades.service';
import { SETTLEMENT_GROUP, TRADE_INSTRUMENTS, tradeStream } from '../src/trades/queue-names';
import { TradePublisherService } from '../src/trades/trade-publisher.service';

// needs real Postgres and Redis: docker compose up -d exchange-db redis
// everything happens in a temporary db schema, your data is not touched
const schema = `test_${randomUUID().slice(0, 8)}`;
const connection = {
  type: 'postgres' as const,
  host: 'localhost',
  port: Number(process.env.TEST_DATABASE_PORT ?? 5433),
  username: 'exchange',
  password: 'exchange',
  database: 'exchange',
};

describe('lost trades', () => {
  let admin: DataSource;
  let db: DataSource;
  let redis: Redis;
  let publisher: TradePublisherService;
  let lost: LostTradesService;
  let instrument: string;
  let stream: string;

  beforeAll(async () => {
    admin = await new DataSource(connection).initialize();
    await admin.query(`create schema ${schema}`);
    db = await connectAndMigrate({
      ...databaseOptions(),
      ...connection,
      schema,
      extra: { options: `-c search_path=${schema},public` },
    } as DataSourceOptions);
    // a table of settlement, the engine only reads it
    await db.query(`create table ${schema}.settled_trades ("tradeId" uuid primary key)`);
    redis = new Redis({ port: Number(process.env.REDIS_PORT ?? 6379) });
    publisher = new TradePublisherService(db);
    lost = new LostTradesService(db);
    await new Promise((resolve) => setTimeout(resolve, 200)); // connecting
  });
  beforeEach(() => {
    instrument = `L${randomUUID().slice(0, 8).toUpperCase()}`;
    stream = tradeStream(instrument);
  });
  afterEach(async () => {
    await redis.del(stream);
    await redis.srem(TRADE_INSTRUMENTS, instrument);
    await db.query('delete from trades');
  });
  afterAll(async () => {
    await publisher.onModuleDestroy();
    await lost.onModuleDestroy();
    await redis.quit();
    await db.destroy();
    await admin.query(`drop schema ${schema} cascade`);
    await admin.destroy();
  });

  // trades 1, 2, 3..., one for each number of minutes since it was sent
  async function sentTrades(...minutesAgo: number[]): Promise<string[]> {
    const ids = minutesAgo.map(() => randomUUID());
    for (const [i, minutes] of minutesAgo.entries()) {
      await db.query(
        `insert into trades (id, instrument, seq, "buyOrderId", "sellOrderId", "buyerId", "sellerId",
                             price, quantity, "executedAt", "publishedAt")
         values ($1, $2, $3, 'b', 's', 'bob', 'alice', 100, 1.5, now(), $4)`,
        [ids[i], instrument, i + 1, new Date(Date.now() - minutes * 60_000)],
      );
    }
    return ids;
  }
  // one round of both services; returns the trades which are in the queue after it
  async function round(): Promise<string[]> {
    await lost.sendAgain();
    await publisher.publishBacklog();
    const entries = await redis.xrange(stream, '-', '+');
    return entries.map(([, fields]) => JSON.parse(fields[1]).tradeId);
  }
  // what settlement does with the queue
  const createGroup = () => redis.xgroup('CREATE', stream, SETTLEMENT_GROUP, '0');
  const read = async () => {
    const reply = await redis.xreadgroup(
      'GROUP', SETTLEMENT_GROUP, 'test', 'COUNT', 100, 'STREAMS', stream, '>',
    );
    return (reply as [string, [string, string[]][]][])[0][1].map(([id]) => id);
  };

  it('are sent again when Redis lost its data, in the right order and only once', async () => {
    const [first, second, settled] = await sentTrades(6, 7, 8, 1);
    // settled, but not marked yet
    await db.query('insert into settled_trades values ($1)', [settled]);

    // the last one was sent a minute ago, it may still be on its way
    expect(await round()).toEqual([first, second]);
    expect(await round()).toEqual([first, second]);
  });

  it('are not sent again while they wait in the queue', async () => {
    const [id] = await sentTrades(60);
    await redis.xadd(stream, '*', 'trade', JSON.stringify({ tradeId: id }));
    expect(await round()).toEqual([id]); // settlement has never read this queue

    await createGroup();
    expect(await round()).toEqual([id]); // not read yet

    const [message] = await read();
    expect(await round()).toEqual([id]); // read, but not finished

    // finished without settling: the message was broken and put aside
    await redis.xack(stream, SETTLEMENT_GROUP, message);
    expect(await round()).toEqual([id, id]);
    const [, again] = await redis.xrange(stream, '-', '+');
    expect(JSON.parse(again[1][1])).toMatchObject({ price: '100.00', quantity: '1.50000000' });
  });

  it('are sent once when both engines notice them', async () => {
    const [id] = await sentTrades(6);
    const other = new LostTradesService(db);
    await new Promise((resolve) => setTimeout(resolve, 200)); // connecting
    await Promise.all([lost.sendAgain(), other.sendAgain()]);
    await other.onModuleDestroy();
    expect(await round()).toEqual([id]);
  });
});
