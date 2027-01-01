import { randomUUID } from 'crypto';
import { DataSource, DataSourceOptions } from 'typeorm';
import { databaseOptions } from '../src/database/database.config';
import { InitialTables1798540000000 } from '../src/database/migrations/1798540000000-initial-tables';
import { TradeSequence1798550000000 } from '../src/database/migrations/1798550000000-trade-sequence';
import { connectAndMigrate } from '../src/database/run-migrations';

// needs real Postgres: docker compose up -d exchange-db
// every test gets its own temporary schema, your data is not touched
const connection = {
  type: 'postgres' as const,
  host: 'localhost',
  port: Number(process.env.TEST_DATABASE_PORT ?? 5433),
  username: 'exchange',
  password: process.env.TEST_DATABASE_PASSWORD ?? 'exchange',
  database: 'exchange',
};

describe('migrations', () => {
  let admin: DataSource;
  let schema: string;
  let options: DataSourceOptions;
  const opened: DataSource[] = [];

  const migrate = async () => {
    const dataSource = await connectAndMigrate(options);
    opened.push(dataSource);
    return dataSource;
  };
  // the SQL which would make the tables equal to the entity classes
  const missing = async (dataSource: DataSource) => {
    const { upQueries } = await dataSource.driver.createSchemaBuilder().log();
    return upQueries.map(({ query }) => query);
  };

  beforeEach(async () => {
    admin = await new DataSource(connection).initialize();
    schema = `test_${randomUUID().slice(0, 8)}`;
    await admin.query(`create schema ${schema}`);
    options = {
      ...databaseOptions(),
      ...connection,
      schema,
      extra: { options: `-c search_path=${schema},public` },
    } as DataSourceOptions;
  });
  afterEach(async () => {
    await Promise.all(opened.splice(0).map((dataSource) => dataSource.destroy()));
    await admin.query(`drop schema ${schema} cascade`);
    await admin.destroy();
  });

  it('make the same tables as the entity classes describe', async () => {
    expect(await missing(await migrate())).toEqual([]);
  });

  it('run once when several instances start together', async () => {
    const started = await Promise.all([migrate(), migrate(), migrate()]);
    const [{ count }] = await started[0].query(
      `select count(*)::int as count from ${started[0].options.migrationsTableName}`,
    );
    expect(count).toBe(started[0].migrations.length);
  });

  it('keep the data of a database made before migrations, and number its trades', async () => {
    const old = await connectAndMigrate({
      ...options,
      migrations: [InitialTables1798540000000],
    } as DataSourceOptions);
    opened.push(old);
    await old.query('drop table engine_migrations'); // nobody kept a list then
    await old.query("insert into users (email, \"passwordHash\") values ('alice@example.com', 'hash')");
    // two trades of AAPL at the same time, one of TSLA in between
    const add = (instrument: string, time: string) =>
      old.query(
        `insert into trades (id, instrument, "buyOrderId", "sellOrderId", "buyerId", "sellerId",
           price, quantity, "executedAt") values ($1, $2, '', '', '', '', 1, 1, $3)`,
        [randomUUID(), instrument, time],
      );
    await add('AAPL', '2026-01-03');
    await add('AAPL', '2026-01-01');
    await add('TSLA', '2026-01-02');
    await add('AAPL', '2026-01-01');

    const dataSource = await migrate();
    expect(await dataSource.query('select email from users')).toEqual([
      { email: 'alice@example.com' },
    ]);
    expect(
      await dataSource.query(
        `select instrument, seq, "executedAt"::date::text as day from trades order by instrument, seq`,
      ),
    ).toEqual([
      { instrument: 'AAPL', seq: 1, day: '2026-01-01' },
      { instrument: 'AAPL', seq: 2, day: '2026-01-01' },
      { instrument: 'AAPL', seq: 3, day: '2026-01-03' },
      { instrument: 'TSLA', seq: 1, day: '2026-01-02' },
    ]);
    expect(
      await dataSource.query('select instrument, "lastTrade" from instrument_owners order by 1'),
    ).toEqual([
      { instrument: 'AAPL', lastTrade: 3 },
      { instrument: 'TSLA', lastTrade: 1 },
    ]);
    expect(await missing(dataSource)).toEqual([]);
  });

  it('keep users logged in when the sessions get their own table', async () => {
    const old = await connectAndMigrate({
      ...options,
      migrations: [InitialTables1798540000000, TradeSequence1798550000000],
    } as DataSourceOptions);
    opened.push(old);
    await old.query(`insert into users (email, "passwordHash", "refreshTokenHash") values
      ('alice@example.com', 'hash', 'token-of-alice'), ('bob@example.com', 'hash', null)`);

    const dataSource = await migrate();
    const sessions = () =>
      dataSource.query(`select email, s."refreshTokenHash" as token, "expiresAt" > now() as active
        from sessions s join users u on u.id = "userId"`);
    expect(await sessions()).toEqual([
      { email: 'alice@example.com', token: 'token-of-alice', active: true },
    ]);

    // and back: first the later migrations, then this one
    for (let left = dataSource.migrations.length; left > 2; left -= 1) {
      await dataSource.undoLastMigration();
    }
    expect(
      await dataSource.query('select email, "refreshTokenHash" as token from users order by 1'),
    ).toEqual([
      { email: 'alice@example.com', token: 'token-of-alice' },
      { email: 'bob@example.com', token: null },
    ]);
  });
});
