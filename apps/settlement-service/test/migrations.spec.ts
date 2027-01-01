import { randomUUID } from 'crypto';
import { DataSource, DataSourceOptions } from 'typeorm';
import { databaseOptions } from '../src/database/database.config';
import { InitialTables1798540000000 } from '../src/database/migrations/1798540000000-initial-tables';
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

  it('keep the data of a database made before migrations', async () => {
    const old = await connectAndMigrate({
      ...options,
      migrations: [InitialTables1798540000000],
    } as DataSourceOptions);
    opened.push(old);
    await old.query('drop table settlement_migrations'); // nobody kept a list then
    await old.query(`insert into wallets values ('alice', '$CASH', 100.5)`);

    const dataSource = await migrate();
    expect(await dataSource.query('select asset, balance from wallets')).toEqual([
      { asset: '$CASH', balance: '100.5000000000' },
    ]);
    expect(await missing(dataSource)).toEqual([]);
  });
});
