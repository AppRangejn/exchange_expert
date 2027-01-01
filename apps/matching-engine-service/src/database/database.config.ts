import { DataSourceOptions } from 'typeorm';
import { secretFromFile } from '../config/secret-file';
import { DATABASE_LIMITS } from './database-limits';
import { InstrumentOwner } from './entities/instrument-owner.entity';
import { Order } from './entities/order.entity';
import { Session } from './entities/session.entity';
import { TradeRecord } from './entities/trade.entity';
import { User } from './entities/user.entity';
import { InitialTables1798540000000 } from './migrations/1798540000000-initial-tables';
import { TradeSequence1798550000000 } from './migrations/1798550000000-trade-sequence';
import { Sessions1798560000000 } from './migrations/1798560000000-sessions';
import { SettledMark1798580000000 } from './migrations/1798580000000-settled-mark';
import { ClientOrderId1798590000000 } from './migrations/1798590000000-client-order-id';

// a function, not a constant: it must run after ConfigModule has read .env,
// a constant would be filled already when this file is imported
export function databaseOptions(): DataSourceOptions {
  return {
    type: 'postgres',
    host: process.env.DATABASE_HOST,
    port: Number(process.env.DATABASE_PORT ?? 5432),
    username: process.env.DATABASE_USER,
    // the file is used in Docker, its password is random
    password: process.env.DATABASE_PASSWORD_FILE
      ? secretFromFile('DATABASE_PASSWORD_FILE')
      : process.env.DATABASE_PASSWORD,
    database: process.env.DATABASE_NAME,
    entities: [User, Session, Order, InstrumentOwner, TradeRecord],
    // Tables are changed only by migrations, run at startup (run-migrations.ts).
    // Not by "synchronize": it changes them to fit the code, and may delete data
    migrations: [
      InitialTables1798540000000,
      TradeSequence1798550000000,
      Sessions1798560000000,
      SettledMark1798580000000,
      ClientOrderId1798590000000,
    ],
    // the engine and settlement share the database, each has its own list
    migrationsTableName: 'engine_migrations',
    // the migration does it: here two instances would do it at the same time
    installExtensions: false,
    extra: DATABASE_LIMITS,
  };
}
