import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { InstrumentOwner } from './entities/instrument-owner.entity';
import { Order } from './entities/order.entity';
import { TradeRecord } from './entities/trade.entity';
import { User } from './entities/user.entity';

// a function, not a constant: it must run after ConfigModule has read .env,
// a constant would be filled already when this file is imported
export function databaseOptions(): TypeOrmModuleOptions {
  return {
    type: 'postgres',
    host: process.env.DATABASE_HOST,
    port: Number(process.env.DATABASE_PORT ?? 5432),
    username: process.env.DATABASE_USER,
    password: process.env.DATABASE_PASSWORD,
    database: process.env.DATABASE_NAME,
    entities: [User, Order, InstrumentOwner, TradeRecord],
    synchronize: true, // fine for this project, a real one needs migrations
    // An engine which hangs (not crashes) inside a transaction keeps its row
    // lock, and the new owner would wait for it forever. After 5 s of silence
    // Postgres closes such a transaction itself. Keep it below OWNER_TTL_MS
    extra: { idle_in_transaction_session_timeout: 5000 },
  };
}
