import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrdersService } from './orders.service';
import { OrdersController } from './orders.controller';
import { OrderBookService } from '../order-book/order-book.service';
import { OrdersGateway } from '../live-book/orders.gateway';
import { Order } from '../database/entities/order.entity';
import { BookFeedService } from '../live-book/book-feed.service';
import { TradePublisherService } from '../trades/trade-publisher.service';
import { OrderRateLimitGuard } from './order-rate-limit.guard';
import { ForwardSecretService } from '../forwarding/forward-secret.service';
import { LocksModule } from '../locks/locks.module';
import { InstrumentOwner } from '../database/entities/instrument-owner.entity';
import { TradeRecord } from '../database/entities/trade.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Order, InstrumentOwner, TradeRecord]), LocksModule],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    OrderBookService,
    OrdersGateway,
    BookFeedService,
    TradePublisherService,
    OrderRateLimitGuard,
    ForwardSecretService,
  ],
  exports: [OrderBookService],
})
export class OrdersModule {}
