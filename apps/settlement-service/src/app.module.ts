import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LedgerEntry } from './trades/entities/ledger-entry.entity';
import { SettledTrade } from './trades/entities/settled-trade.entity';
import { Wallet } from './trades/entities/wallet.entity';
import { MonitoringModule } from './monitoring/monitoring.module';
import { ReconciliationModule } from './reconciliation/reconciliation.module';
import { TradesModule } from './trades/trades.module';
import { WalletsModule } from './wallets/wallets.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRoot({
      type: 'postgres',
      host: process.env.LEDGER_DATABASE_HOST,
      port: Number(process.env.LEDGER_DATABASE_PORT ?? 5432),
      username: process.env.LEDGER_DATABASE_USER,
      password: process.env.LEDGER_DATABASE_PASSWORD,
      database: process.env.LEDGER_DATABASE_NAME,
      entities: [Wallet, LedgerEntry, SettledTrade],
      synchronize: true, // fine for this project, a real one needs migrations
    }),
    TradesModule, // takes trades from the queue and moves the money
    WalletsModule, // balances
    ReconciliationModule, // checks that the money adds up
    MonitoringModule, // status and metrics
  ],
})
export class AppModule {}
