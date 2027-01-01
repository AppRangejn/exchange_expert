import { DataSourceOptions } from 'typeorm';
import { secretFromFile } from '../config/secret-file';
import { DATABASE_LIMITS } from './database-limits';
import { LedgerEntry } from './entities/ledger-entry.entity';
import { SettledTrade } from './entities/settled-trade.entity';
import { StartingFunds } from './entities/starting-funds.entity';
import { Wallet } from './entities/wallet.entity';
import { InitialTables1798540000000 } from './migrations/1798540000000-initial-tables';
import { StartingFunds1798570000000 } from './migrations/1798570000000-starting-funds';

// a function, not a constant: it must run after ConfigModule has read .env,
// a constant would be filled already when this file is imported
export function databaseOptions(): DataSourceOptions {
  return {
    type: 'postgres',
    host: process.env.LEDGER_DATABASE_HOST,
    port: Number(process.env.LEDGER_DATABASE_PORT ?? 5432),
    username: process.env.LEDGER_DATABASE_USER,
    // the file is used in Docker, its password is random
    password: process.env.LEDGER_DATABASE_PASSWORD_FILE
      ? secretFromFile('LEDGER_DATABASE_PASSWORD_FILE')
      : process.env.LEDGER_DATABASE_PASSWORD,
    database: process.env.LEDGER_DATABASE_NAME,
    entities: [Wallet, LedgerEntry, SettledTrade, StartingFunds],
    // Tables are changed only by migrations, run at startup (run-migrations.ts).
    // Not by "synchronize": it changes them to fit the code, and may delete data
    migrations: [InitialTables1798540000000, StartingFunds1798570000000],
    // the engine and settlement share the database, each has its own list
    migrationsTableName: 'settlement_migrations',
    // the migration does it: here two instances would do it at the same time
    installExtensions: false,
    extra: DATABASE_LIMITS,
  };
}
