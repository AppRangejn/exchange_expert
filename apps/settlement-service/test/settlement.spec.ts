import { Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import Redis from 'ioredis';
import { DataSource } from 'typeorm';
import { SettleTradeDto } from '../src/trades/dto/settle-trade.dto';
import { LedgerEntry } from '../src/database/entities/ledger-entry.entity';
import { SettledTrade } from '../src/database/entities/settled-trade.entity';
import { StartingFunds } from '../src/database/entities/starting-funds.entity';
import { Wallet } from '../src/database/entities/wallet.entity';
import { ReconciliationService } from '../src/reconciliation/reconciliation.service';
import { DEAD_STREAM, GROUP, TRADE_INSTRUMENTS, tradeStream } from '../src/trades/queue-names';
import { removeOldTrades } from '../src/trades/remove-old-trades';
import { TradeConsumerService } from '../src/trades/trade-consumer.service';
import { TradesService } from '../src/trades/trades.service';
import { BANK, StartingFundsService } from '../src/wallets/starting-funds.service';
import { WalletsController } from '../src/wallets/wallets.controller';
import { InitialTables1798540000000 } from '../src/database/migrations/1798540000000-initial-tables';
import { StartingFunds1798570000000 } from '../src/database/migrations/1798570000000-starting-funds';
import { connectAndMigrate } from '../src/database/run-migrations';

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

describe('settlement', () => {
  let admin: DataSource;
  let dataSource: DataSource;
  let service: TradesService;
  let startingFunds: StartingFundsService;
  let reconciliation: ReconciliationService;

  beforeAll(async () => {
    admin = await new DataSource(connection).initialize();
    await admin.query(`create schema ${schema}`);
    dataSource = await connectAndMigrate({
      ...connection,
      schema,
      extra: { options: `-c search_path=${schema},public` },
      entities: [Wallet, LedgerEntry, SettledTrade, StartingFunds],
      migrations: [InitialTables1798540000000, StartingFunds1798570000000],
      installExtensions: false,
    });
    // the table of the engine, only the columns which reconciliation reads
    await dataSource.query(
      `create table ${schema}.trades (
         id uuid primary key, instrument varchar, "buyerId" varchar, "sellerId" varchar,
         price numeric(18,2), quantity numeric(18,8), "executedAt" timestamptz not null)`,
    );
    startingFunds = new StartingFundsService(dataSource);
    service = new TradesService(dataSource, startingFunds);
    reconciliation = new ReconciliationService(dataSource);
  });
  afterAll(async () => {
    await dataSource.destroy();
    await admin.query(`drop schema ${schema} cascade`);
    await admin.destroy();
  });

  const trade = (buyerId: string, sellerId: string): SettleTradeDto => ({
    tradeId: randomUUID(),
    instrument: 'ABC',
    buyOrderId: randomUUID(),
    sellOrderId: randomUUID(),
    buyerId,
    sellerId,
    price: '100.10',
    quantity: '0.30000000',
    executedAt: new Date().toISOString(),
  });
  const balances = async (userId: string) => {
    const rows = await dataSource.getRepository(Wallet).findBy({ userId });
    return Object.fromEntries(rows.map((w) => [w.asset, Number(w.balance)]));
  };
  const START = { $CASH: 1_000_000, AAPL: 1000, TSLA: 1000, BTC: 10 };

  it('moves money and instrument exactly once, even if the event repeats', async () => {
    const [bob, alice] = [randomUUID(), randomUUID()];
    const event = trade(bob, alice);

    // two copies at the same time, then one more later
    const first = await Promise.all([service.settle(event), service.settle(event)]);
    const later = await service.settle(event);

    expect(first.filter(Boolean)).toHaveLength(1);
    expect(later).toBe(false);
    expect(await balances(bob)).toEqual({ ...START, $CASH: 999_969.97, ABC: 0.3 });
    expect(await balances(alice)).toEqual({ ...START, $CASH: 1_000_030.03, ABC: -0.3 });
  });

  it('adds up many parallel trades without losing any', async () => {
    const [bob, alice] = [randomUUID(), randomUUID()];
    // both directions at once: the case which could deadlock
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        service.settle(i % 2 ? trade(bob, alice) : trade(alice, bob)),
      ),
    );
    await service.settle(trade(bob, alice));

    expect(await balances(bob)).toEqual({ ...START, $CASH: 999_969.97, ABC: 0.3 });
  });

  it('shows a wallet only its own balances', async () => {
    const [buyer, seller] = [randomUUID(), randomUUID()];
    await service.settle(trade(buyer, seller));
    const wallets = new WalletsController(dataSource.getRepository(Wallet), startingFunds);

    const mine = await wallets.balances(buyer);

    expect(Object.fromEntries(mine.map((b) => [b.asset, Number(b.balance)]))).toEqual({
      ...START,
      $CASH: 999_969.97,
      ABC: 0.3,
    });
  });

  it('gives the starting funds once, also when asked many times at once', async () => {
    const [bob, alice] = [randomUUID(), randomUUID()];
    const wallets = new WalletsController(dataSource.getRepository(Wallet), startingFunds);
    // bob traded before there were starting funds
    const noFunds = { giveOnce: async () => undefined } as unknown as StartingFundsService;
    await new TradesService(dataSource, noFunds).settle(trade(bob, randomUUID()));

    await Promise.all([
      ...Array.from({ length: 10 }, () => wallets.balances(alice)),
      service.settle({ ...trade(alice, randomUUID()), quantity: '1.00000000', price: '100.00' }),
      startingFunds.giveOnce(bob, alice, bob),
    ]);

    expect(await balances(alice)).toEqual({ ...START, $CASH: 999_900, ABC: 1 });
    expect(await balances(bob)).toEqual({ ...START, $CASH: 999_969.97, ABC: 0.3 });
    // what the users have got is missing in the bank
    const [{ given }] = await dataSource.query('select count(*)::int as given from starting_funds');
    expect((await balances(BANK)).AAPL).toBe(-1000 * given);
  });

  // what the engine would have: a row for every trade which is settled already
  const fillEngineTable = () =>
    dataSource.query(
      `insert into trades (id, instrument, "buyerId", "sellerId", price, quantity, "executedAt")
       select "tradeId", instrument, "buyerId", "sellerId", price, quantity, "executedAt"
       from settled_trades
       on conflict (id) do nothing`,
    );

  it('notices money moved for a trade which the engine never made', async () => {
    const check = () => reconciliation.check(new Date(0), new Date(Date.now() + 60_000));
    await fillEngineTable();
    expect(await check()).toMatchObject({ ok: true, unmatchedTrades: 0 });

    // invented: it is in the queue, but not in the table of the engine
    const invented = trade(randomUUID(), randomUUID());
    await service.settle(invented);
    expect(await check()).toMatchObject({ ok: false, unmatchedTrades: 1 });

    // the engine has this id, but with another price than the one which was paid
    await fillEngineTable();
    await dataSource.query('update trades set price = 1 where id = $1', [invented.tradeId]);
    expect(await check()).toMatchObject({ ok: false, unmatchedTrades: 1 });

    await dataSource.query('delete from trades');
  });

  it('notices a trade of the engine which was never settled', async () => {
    const check = () => reconciliation.check(new Date(0), new Date(Date.now() + 60_000));
    await fillEngineTable();
    const engineTrade = (ageMs: number) =>
      dataSource.query('insert into trades (id, "executedAt") values ($1, $2)', [
        randomUUID(),
        new Date(Date.now() - ageMs),
      ]);

    // a fresh one may still be on its way through the queue
    await engineTrade(0);
    expect(await check()).toMatchObject({ ok: true, missingTrades: 0 });

    await engineTrade(5 * 60_000);
    expect(await check()).toMatchObject({ ok: false, missingTrades: 1 });

    await dataSource.query('delete from trades');
  });

  it('reconciles, and notices a wallet changed by hand', async () => {
    const all = () => reconciliation.check(new Date(0), new Date(Date.now() + 60_000));
    await fillEngineTable();
    const before = await all();

    await dataSource.query('update wallets set balance = balance + 1');

    expect(before).toMatchObject({ ok: true, unbalancedAssets: [], wrongWallets: 0 });
    expect(before.tradedValue).toBe(before.cashMoved);
    expect((await all()).ok).toBe(false);
  });

  describe('queue consumer', () => {
    let redis: Redis;
    let consumer: TradeConsumerService;
    const instrument = `T${randomUUID().slice(0, 8).toUpperCase()}`;
    const stream = tradeStream(instrument);
    beforeAll(() => {
      redis = new Redis({ port: Number(process.env.REDIS_PORT ?? 6379) });
    });
    // runs also when the test fails, an open connection would hang jest
    afterAll(async () => {
      await consumer.onModuleDestroy();
      await redis.del(stream);
      await redis.srem(TRADE_INSTRUMENTS, instrument);
      await redis.quit();
    });

    it('retries a failed trade and puts a broken message aside', async () => {
      const event = { ...trade(randomUUID(), randomUUID()), instrument };
      await redis.sadd(TRADE_INSTRUMENTS, instrument);
      await redis.xadd(stream, '*', 'trade', 'not json');
      await redis.xadd(stream, '*', 'trade', JSON.stringify(event));
      const settle = jest.fn().mockRejectedValueOnce(new Error('db is down')).mockResolvedValue(true);
      consumer = new TradeConsumerService({ settle } as unknown as TradesService);
      const deadBefore = await redis.xlen(DEAD_STREAM);
      await new Promise((resolve) => setTimeout(resolve, 200)); // connecting

      await consumer.consume(); // fails on the good message
      await consumer.consume(); // gets it again
      await consumer.consume(); // nothing left

      expect(settle).toHaveBeenCalledTimes(2);
      expect(await redis.xlen(DEAD_STREAM)).toBe(deadBefore + 1);
      const [unfinished] = (await redis.xpending(stream, 'settlement')) as [number];
      expect(unfinished).toBe(0);
    });

    it('notices trades which come in a wrong order, but settles them', async () => {
      await consumer.onModuleDestroy();
      const name = `N${randomUUID().slice(0, 8).toUpperCase()}`;
      await redis.sadd(TRADE_INSTRUMENTS, name);
      // 2 comes twice (a repeat is normal), 4 is missing
      const seen = new Set<number>();
      for (const seq of [1, 2, 2, 3, 5, 6]) {
        const event = { ...trade(randomUUID(), randomUUID()), instrument: name, seq };
        await redis.xadd(tradeStream(name), '*', 'trade', JSON.stringify(event));
      }
      const settle = jest.fn(async ({ seq }: SettleTradeDto) => {
        const isNew = !seen.has(seq as number);
        seen.add(seq as number);
        return isNew;
      });
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      consumer = new TradeConsumerService({ settle } as unknown as TradesService);
      await new Promise((resolve) => setTimeout(resolve, 200)); // connecting

      await consumer.consumeBacklog();
      const reports = warn.mock.calls.map(([message]) => message);
      warn.mockRestore();
      await redis.del(tradeStream(name));
      await redis.srem(TRADE_INSTRUMENTS, name);

      expect(settle).toHaveBeenCalledTimes(6);
      expect(reports).toEqual([
        expect.objectContaining({ message: 'trade out of order', seq: 5, last: 3 }),
      ]);
    });

    it('removes finished trades after an hour, but never an unfinished one', async () => {
      const name = `R${randomUUID().slice(0, 8).toUpperCase()}`;
      const queue = tradeStream(name);
      const now = Date.now();
      const hours = (count: number) => `${now - count * 60 * 60_000}-0`;
      const left = async () => (await redis.xrange(queue, '-', '+')).map(([id]) => id);
      await redis.sadd(TRADE_INSTRUMENTS, name);
      for (const id of [hours(5), hours(4), hours(3), hours(2), `${now}-0`]) {
        await redis.xadd(queue, id, 'trade', '{}');
      }

      await removeOldTrades(redis); // nobody has read it yet
      expect(await left()).toHaveLength(5);

      await redis.xgroup('CREATE', queue, GROUP, '0');
      await redis.xreadgroup('GROUP', GROUP, 'test', 'COUNT', 3, 'STREAMS', queue, '>');
      await redis.xack(queue, GROUP, hours(5), hours(3));
      await removeOldTrades(redis); // read, but the one from 4 hours ago is not finished
      expect(await left()).toEqual([hours(4), hours(3), hours(2), `${now}-0`]);

      await redis.xack(queue, GROUP, hours(4));
      await removeOldTrades(redis); // the one from 2 hours ago is not read yet
      expect(await left()).toEqual([hours(3), hours(2), `${now}-0`]);

      await redis.xreadgroup('GROUP', GROUP, 'test', 'COUNT', 3, 'STREAMS', queue, '>');
      await redis.xack(queue, GROUP, hours(2), `${now}-0`);
      await removeOldTrades(redis);
      const kept = await left();
      await redis.del(queue);
      await redis.srem(TRADE_INSTRUMENTS, name);
      expect(kept).toEqual([`${now}-0`]);
    });

    // here and not in its own file: two files would read the same queues at once
    it('empties a long queue at once and does not make other instruments wait', async () => {
      await consumer.onModuleDestroy();
      const busy = `B${randomUUID().slice(0, 8).toUpperCase()}`;
      const quiet = `Q${randomUUID().slice(0, 8).toUpperCase()}`;
      const add = (name: string) =>
        redis.xadd(
          tradeStream(name),
          '*',
          'trade',
          JSON.stringify({ ...trade(randomUUID(), randomUUID()), instrument: name }),
        );
      await redis.sadd(TRADE_INSTRUMENTS, busy, quiet);
      for (let i = 0; i < 250; i += 1) await add(busy);
      await add(quiet);

      const settled: string[] = [];
      const settle = async ({ instrument: name }: SettleTradeDto) => {
        settled.push(name);
        return true;
      };
      consumer = new TradeConsumerService({ settle } as unknown as TradesService);
      await new Promise((resolve) => setTimeout(resolve, 200)); // connecting

      await consumer.consumeBacklog();
      await redis.del(tradeStream(busy), tradeStream(quiet));
      await redis.srem(TRADE_INSTRUMENTS, busy, quiet);

      expect(settled.filter((name) => name === busy)).toHaveLength(250);
      // after at most one batch of the busy one, not after all 250
      expect(settled.indexOf(quiet)).toBeLessThanOrEqual(100);
    });
  });
});
