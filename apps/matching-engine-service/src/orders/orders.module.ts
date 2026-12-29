import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrdersService } from './orders.service';
import { OrdersController } from './orders.controller';
import { OrderBookService } from './order-book.service';
import { OrdersGateway } from './gateway/orders.gateway';
import { Order } from '../database/entities/order.entity';
import { BookFeedService } from './book-feed.service';
import { TradePublisherService } from './trade-publisher.service';
import { OrderRateLimitGuard } from './order-rate-limit.guard';
import { ForwardSecretService } from './forward-secret.service';
import { MonitoringController } from '../monitoring/monitoring.controller';
import { RedisLockService } from '../locks/redis-lock.service';
import { InstrumentOwnershipService } from '../locks/instrument-ownership.service';
import { InstrumentOwner } from '../database/entities/instrument-owner.entity';
import { TradeRecord } from '../database/entities/trade.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Order, InstrumentOwner, TradeRecord])],
  controllers: [OrdersController, MonitoringController],
  providers: [
    OrdersService,
    OrderBookService,
    OrdersGateway,
    RedisLockService,
    InstrumentOwnershipService,
    BookFeedService,
    TradePublisherService,
    OrderRateLimitGuard,
    ForwardSecretService,
  ],
  exports: [OrderBookService],
})
export class OrdersModule {}
