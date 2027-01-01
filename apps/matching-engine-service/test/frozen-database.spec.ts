import { randomUUID } from 'crypto';
import { AddressInfo, connect, createServer, Server, Socket } from 'net';
import { DataSource } from 'typeorm';
import { isDatabaseDown } from '../src/database/database-down.filter';
import { DATABASE_LIMITS } from '../src/database/database-limits';

// needs real Postgres: docker compose up -d exchange-db
// one table with a random name, your data is not touched
const table = `test_${randomUUID().slice(0, 8)}`;
const connection = {
  type: 'postgres' as const,
  host: 'localhost',
  port: Number(process.env.TEST_DATABASE_PORT ?? 5433),
  username: 'exchange',
  password: process.env.TEST_DATABASE_PASSWORD ?? 'exchange',
  database: 'exchange',
};

describe('a database which does not answer', () => {
  let admin: DataSource;
  let db: DataSource;
  // stands between us and Postgres. Frozen, it keeps what we send and passes it
  // on later, as a frozen Postgres would read it later
  let proxy: Server;
  const fromUs = new Set<Socket>();
  let frozen = false;
  const freeze = (value: boolean) => {
    frozen = value;
    fromUs.forEach((socket) => (value ? socket.pause() : socket.resume()));
  };

  beforeAll(async () => {
    admin = await new DataSource(connection).initialize();
    await admin.query(`create table ${table} (id int)`);
    proxy = createServer((socket) => {
      const postgres = connect(connection.port, connection.host);
      fromUs.add(socket);
      if (frozen) socket.pause();
      socket.on('data', (data) => postgres.write(data));
      socket.on('end', () => postgres.end());
      postgres.on('data', (data) => socket.write(data));
      for (const side of [socket, postgres]) side.on('error', () => undefined);
      socket.on('close', () => fromUs.delete(socket));
      postgres.on('close', () => socket.destroy());
    });
    await new Promise<void>((resolve) => proxy.listen(0, resolve));
    db = await new DataSource({
      ...connection,
      port: (proxy.address() as AddressInfo).port,
      poolSize: 1, // the next request gets the same connection, if it is kept
      // Postgres behind the proxy is not really frozen and would help us with its
      // own timer. Here our side has to manage alone
      extra: { ...DATABASE_LIMITS, idle_in_transaction_session_timeout: 0 },
    }).initialize();
  });
  afterAll(async () => {
    await db.destroy();
    proxy.close();
    await admin.query(`drop table ${table}`);
    await admin.destroy();
  });

  const save = (id: number, before = async () => undefined as void) =>
    db.transaction(async (manager) => {
      await before();
      await manager.query(`insert into ${table} values ($1)`, [id]);
    });
  const saved = async () => (await admin.query(`select id from ${table}`)).map((row: { id: number }) => row.id);

  it('is given up after a few seconds, and nothing is saved later', async () => {
    const error = await save(1, async () => freeze(true)).catch((err: unknown) => err);
    expect(isDatabaseDown(error)).toBe(true);

    freeze(false);
    await save(2);
    expect(await saved()).toEqual([2]);
  }, 20_000);

  it('stops a query which waits for a lock, the connection stays good', async () => {
    const holder = admin.createQueryRunner();
    await holder.startTransaction();
    await holder.query(`lock table ${table}`);
    const error = await save(3).catch((err: unknown) => err);
    await holder.rollbackTransaction();
    await holder.release();

    expect(isDatabaseDown(error)).toBe(true);
    await save(4);
    expect(await saved()).toEqual([2, 4]);
  }, 20_000);
});
