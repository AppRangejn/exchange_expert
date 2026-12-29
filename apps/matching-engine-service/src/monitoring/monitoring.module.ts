import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TradeRecord } from '../database/entities/trade.entity';
import { LocksModule } from '../locks/locks.module';
import { OrderBookModule } from '../order-book/order-book.module';
import { MonitoringController } from './monitoring.controller';

// /status and /metrics
@Module({
  imports: [TypeOrmModule.forFeature([TradeRecord]), LocksModule, OrderBookModule],
  controllers: [MonitoringController],
})
export class MonitoringModule {}
