import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { databaseOptions } from './database/database.config';
import { connectAndMigrate } from './database/run-migrations';
import { MonitoringModule } from './monitoring/monitoring.module';
import { ReconciliationModule } from './reconciliation/reconciliation.module';
import { TradesModule } from './trades/trades.module';
import { WalletsModule } from './wallets/wallets.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      useFactory: databaseOptions,
      dataSourceFactory: connectAndMigrate, // the tables are ready before anything else
    }),
    TradesModule, // takes trades from the queue and moves the money
    WalletsModule, // balances
    ReconciliationModule, // checks that the money adds up
    MonitoringModule, // status and metrics
  ],
})
export class AppModule {}
