import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from './auth/auth.module';
import { databaseOptions } from './database/database.config';
import { connectAndMigrate } from './database/run-migrations';
import { ForwardingModule } from './forwarding/forwarding.module';
import { LiveBookModule } from './live-book/live-book.module';
import { MonitoringModule } from './monitoring/monitoring.module';
import { OrdersModule } from './orders/orders.module';
import { TradesModule } from './trades/trades.module';
import { WalletModule } from './wallet/wallet.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      useFactory: databaseOptions,
      dataSourceFactory: connectAndMigrate, // the tables are ready before anything else
    }),
    AuthModule,
    OrdersModule,
    LiveBookModule,
    TradesModule,
    ForwardingModule,
    WalletModule,
    MonitoringModule,
  ],
})
export class AppModule {}
