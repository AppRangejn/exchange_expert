import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { LedgerEntry } from '../trades/entities/ledger-entry.entity';
import { SettledTrade } from '../trades/entities/settled-trade.entity';
import { Wallet } from '../trades/entities/wallet.entity';

// a function, not a constant: it must run after ConfigModule has read .env,
// a constant would be filled already when this file is imported
export function databaseOptions(): TypeOrmModuleOptions {
  return {
    type: 'postgres',
    host: process.env.LEDGER_DATABASE_HOST,
    port: Number(process.env.LEDGER_DATABASE_PORT ?? 5432),
    username: process.env.LEDGER_DATABASE_USER,
    password: process.env.LEDGER_DATABASE_PASSWORD,
    database: process.env.LEDGER_DATABASE_NAME,
    entities: [Wallet, LedgerEntry, SettledTrade],
    synchronize: true, // fine for this project, a real one needs migrations
  };
}
