import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TradeRecord } from '../database/entities/trade.entity';
import { OrdersModule } from '../orders/orders.module';
import { BookFeedModule } from './book-feed.module';
import { LiveBookGateway } from './live-book.gateway';

// the websocket which shows the book and the trades in the browser
@Module({
  imports: [TypeOrmModule.forFeature([TradeRecord]), OrdersModule, BookFeedModule],
  providers: [LiveBookGateway],
})
export class LiveBookModule {}
