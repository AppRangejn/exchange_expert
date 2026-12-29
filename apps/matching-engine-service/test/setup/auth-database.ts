import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import { DataSource, DataSourceOptions } from 'typeorm';
import { AuthService } from '../../src/auth/auth.service';
import { SessionsService } from '../../src/auth/sessions.service';
import { databaseOptions } from '../../src/database/database.config';
import { Session } from '../../src/database/entities/session.entity';
import { User } from '../../src/database/entities/user.entity';
import { connectAndMigrate } from '../../src/database/run-migrations';

const connection = {
  type: 'postgres' as const,
  host: 'localhost',
  port: Number(process.env.TEST_DATABASE_PORT ?? 5433),
  username: 'exchange',
  password: 'exchange',
  database: 'exchange',
};

// Login on real tables, needs docker compose up -d exchange-db. They are in a
// temporary schema, which close() deletes. Your data is not touched
export async function authDatabase() {
  process.env.JWT_ACCESS_SECRET = 'test-access';
  process.env.JWT_REFRESH_SECRET = 'test-refresh';
  const schema = `test_${randomUUID().slice(0, 8)}`;
  const admin = await new DataSource(connection).initialize();
  await admin.query(`create schema ${schema}`);
  const db = await connectAndMigrate({
    ...databaseOptions(),
    ...connection,
    schema,
    extra: { options: `-c search_path=${schema},public` },
  } as DataSourceOptions);

  const jwt = new JwtService();
  const sessions = new SessionsService(db.getRepository(Session));
  const auth = new AuthService(db.getRepository(User), jwt, sessions);
  const close = async () => {
    await db.destroy();
    await admin.query(`drop schema ${schema} cascade`);
    await admin.destroy();
  };
  return { db, jwt, sessions, auth, close };
}

export type AuthDatabase = Awaited<ReturnType<typeof authDatabase>>;
