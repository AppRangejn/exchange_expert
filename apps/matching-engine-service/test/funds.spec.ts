import { randomUUID } from 'crypto';
import { DataSource, DataSourceOptions } from 'typeorm';
import { databaseOptions } from '../src/database/database.config';
import { Order } from '../src/database/entities/order.entity';
import { connectAndMigrate } from '../src/database/run-migrations';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { InstrumentOwnershipService } from '../src/locks/instrument-ownership.service';
import { RedisLockService } from '../src/locks/redis-lock.service';
import { OrderBookService } from '../src/order-book/order-book.service';
import { FundsService } from '../src/orders/funds.service';
import { OrdersService } from '../src/orders/orders.service';
import { SettledMarkerService } from '../src/trades/settled-marker.service';
import { WalletService } from '../src/wallet/wallet.service';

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

describe('funds', () => {
  let admin: DataSource;
  let db: DataSource;
  let lock: RedisLockService;
  let ownership: InstrumentOwnershipService;
  let orders: OrdersService;
  let funds: FundsService;
  const settlement = { open: jest.fn(async (userId: string) => void (await start(userId))) };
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
    // the tables of settlement, only the columns which the engine reads
    await db.query(`
      create table ${schema}.wallets ("userId" varchar, asset varchar, balance numeric(38,10),
        primary key ("userId", asset));
      create table ${schema}.settled_trades ("tradeId" uuid primary key);
      create table ${schema}.starting_funds ("userId" varchar primary key)`);
    lock = new RedisLockService();
    ownership = new InstrumentOwnershipService(lock, db);
    funds = new FundsService(settlement as unknown as WalletService, db);
    orders = new OrdersService(
      db.getRepository(Order),
      new OrderBookService(),
      { publish: () => undefined, publishTrades: () => undefined } as unknown as BookFeedService,
      ownership,
      funds,
    );
  });
  afterAll(async () => {
    await ownership.onModuleDestroy();
    await lock.onApplicationShutdown();
    await db.destroy();
    await admin.query(`drop schema ${schema} cascade`);
    await admin.destroy();
  });

  // 1000 of money and 10 of each instrument
  async function start(userId: string) {
    await db.query('insert into starting_funds values ($1)', [userId]);
    await db.query(
      `insert into wallets values ($1, '$CASH', 1000), ($1, $2, 10), ($1, $3, 10)`,
      [userId, ABC, XYZ],
    );
  }
  async function user() {
    const id = randomUUID();
    await start(id);
    return id;
  }
  const send = (who: string, side: 'buy' | 'sell', price: number, quantity: number, instrument = ABC) =>
    orders.submitOrder({ instrument, side, price, quantity }, who);
  const cancelAll = async (who: string) => {
    for (const { id, status } of await orders.listOwn(who)) {
      if (status === 'open' || status === 'partially_filled') await orders.cancelOrder(id, who);
    }
  };

  it('reserves money for a waiting order and gives it back after a cancel', async () => {
    const alice = await user();
    await send(alice, 'buy', 9, 100); // 900 of 1000

    await expect(send(alice, 'buy', 9, 12)).rejects.toMatchObject({
      status: 409,
      message: 'Недостатньо коштів: доступно 100',
    });
    expect(await orders.listOwn(alice)).toHaveLength(1);

    await cancelAll(alice);
    await expect(send(alice, 'buy', 10, 100)).resolves.toEqual([]); // exactly everything
    await cancelAll(alice);
  });

  it('does not let anybody sell more than they have', async () => {
    const alice = await user();
    await send(alice, 'sell', 500, 7.5);

    await expect(send(alice, 'sell', 500, 2.50000001)).rejects.toThrow(`Недостатньо ${ABC}: доступно 2.5`);
    await expect(send(alice, 'sell', 500, 2.5)).resolves.toEqual([]);
    await cancelAll(alice);
  });

  it('two orders at the same moment cannot spend the same money', async () => {
    // both instruments are taken already, so neither order loses time on that
    const first = await user();
    await send(first, 'buy', 1, 1, ABC);
    await send(first, 'buy', 1, 1, XYZ);
    await cancelAll(first);

    for (let i = 0; i < 10; i += 1) {
      const alice = await user();
      // two instruments: they have separate queues and are saved in parallel
      const answers = await Promise.allSettled([
        send(alice, 'buy', 1, 900, ABC),
        send(alice, 'buy', 1, 900, XYZ),
      ]);
      await cancelAll(alice);
      expect(answers.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    }
  });

  it('counts a trade once: before it is settled and after', async () => {
    const [alice, bob] = [await user(), await user()];
    await send(bob, 'sell', 80, 10);
    const [trade] = await send(alice, 'buy', 100, 10); // was ready to pay 1000, paid 800

    // the wallet page shows the same numbers as the check below
    const shown = async (who: string) =>
      Object.fromEntries(
        (await funds.list(who)).map((f) => [f.asset, `${f.available}+${f.reserved}=${f.balance}`]),
      );
    await send(alice, 'buy', 2, 50);
    expect(await shown(alice)).toEqual({ $CASH: '100+100=200', [ABC]: '20+0=20', [XYZ]: '10+0=10' });
    await cancelAll(alice);
    await send(bob, 'sell', 900, 3, XYZ);
    expect(await shown(bob)).toEqual({ $CASH: '1800+0=1800', [ABC]: '0+0=0', [XYZ]: '7+3=10' });
    await cancelAll(bob);

    // not settled: the wallets still show 1000, but alice has 200 and 20 pieces
    const check = async () => {
      await expect(send(alice, 'buy', 1, 201)).rejects.toThrow('доступно 200');
      await expect(send(alice, 'sell', 900, 21)).rejects.toThrow('доступно 20');
      await expect(send(bob, 'sell', 900, 1)).rejects.toThrow('доступно 0');
      await expect(send(bob, 'buy', 1, 1801)).rejects.toThrow('доступно 1800');
    };
    await check();

    // settlement moves the money, the mark comes later
    await db.query(
      `update wallets set balance = balance + case
         when asset = '$CASH' then case when "userId" = $1 then -800 else 800 end
         else case when "userId" = $1 then 10 else -10 end end
       where "userId" in ($1, $2) and asset in ('$CASH', $3)`,
      [alice, bob, ABC],
    );
    await db.query('insert into settled_trades values ($1)', [trade.id]);
    await check();

    await new SettledMarkerService(db).markAll();
    const [{ settled }] = await db.query('select settled from trades where id = $1', [trade.id]);
    expect(settled).toBe(true);
    await check();
  });

  it('refuses an order which would meet an own one, and saves nothing', async () => {
    const [alice, bob] = [await user(), await user()];
    await send(bob, 'sell', 50, 1);
    await send(alice, 'sell', 51, 1);

    // bob would sell only 1 of 2, the next order is the own one
    await expect(send(alice, 'buy', 52, 2)).rejects.toMatchObject({
      status: 409,
      message: 'Ця заявка зустрінеться з вашою ж. Спершу скасуйте її',
    });
    expect(await orders.listOwn(alice)).toHaveLength(1);

    await cancelAll(alice);
    await expect(send(alice, 'buy', 52, 2)).resolves.toHaveLength(1);
    await cancelAll(alice);
  });

  it('a refusal does not make the engine give up the instrument', async () => {
    const alice = await user();
    await send(alice, 'buy', 1, 1);
    const epoch = async () =>
      (await db.query('select epoch from instrument_owners where instrument = $1', [ABC]))[0].epoch;
    const before = await epoch();

    await expect(send(alice, 'buy', 1000, 1000)).rejects.toMatchObject({ status: 409 });
    await cancelAll(alice);

    expect(await epoch()).toBe(before);
  });

  it('asks settlement for the starting funds of a new user', async () => {
    const [buyer, visitor] = [randomUUID(), randomUUID()];

    await expect(send(buyer, 'buy', 1, 1000)).resolves.toEqual([]);
    expect(await funds.list(visitor)).toContainEqual({
      asset: '$CASH',
      balance: '1000',
      available: '1000',
      reserved: '0',
    });

    expect(settlement.open.mock.calls).toEqual([[buyer], [visitor]]);
  });

  it('says "try again" when the wallets cannot be read, and saves nothing', async () => {
    const alice = await user();
    await db.query('alter table wallets rename column balance to hidden');
    try {
      await expect(send(alice, 'buy', 1, 1)).rejects.toMatchObject({ status: 503 });
    } finally {
      await db.query('alter table wallets rename column hidden to balance');
    }
    expect(await orders.listOwn(alice)).toEqual([]);
  });
});
