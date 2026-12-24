import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from './auth/auth.module';
import { OrdersModule } from './orders/orders.module';
import { WalletModule } from './wallet/wallet.module';
import { User } from './auth/entities/user.entity';
import { Order } from './orders/entities/order.entity';
import { InstrumentOwner } from './orders/entities/instrument-owner.entity';
import { TradeRecord } from './orders/entities/trade.entity';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRoot({
      type: 'postgres',
      host: process.env.DATABASE_HOST,
      port: Number(process.env.DATABASE_PORT ?? 5432),
      username: process.env.DATABASE_USER,
      password: process.env.DATABASE_PASSWORD,
      database: process.env.DATABASE_NAME,
      entities: [User, Order, InstrumentOwner, TradeRecord],
      synchronize: true, // fine for this project, a real one needs migrations
    }),
    AuthModule,
    OrdersModule,
    WalletModule,
  ],
})
export class AppModule {}
