import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Order } from '../database/entities/order.entity';
import { BookFeedModule } from '../live-book/book-feed.module';
import { LocksModule } from '../locks/locks.module';
import { OrderBookModule } from '../order-book/order-book.module';
import { WalletService } from '../wallet/wallet.service';
import { FundsService } from './funds.service';
import { OrderRateLimitGuard } from './order-rate-limit.guard';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { ReadRateLimitGuard } from './read-rate-limit.guard';

@Module({
  imports: [TypeOrmModule.forFeature([Order]), OrderBookModule, BookFeedModule, LocksModule],
  controllers: [OrdersController],
  providers: [OrdersService, FundsService, WalletService, OrderRateLimitGuard, ReadRateLimitGuard],
  exports: [OrdersService], // the websocket gateway reads the book through it
})
export class OrdersModule {}
