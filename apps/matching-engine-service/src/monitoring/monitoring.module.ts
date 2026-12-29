import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TradeRecord } from '../database/entities/trade.entity';
import { LocksModule } from '../locks/locks.module';
import { OrdersModule } from '../orders/orders.module';
import { MonitoringController } from './monitoring.controller';

// /status and /metrics
@Module({
  imports: [TypeOrmModule.forFeature([TradeRecord]), LocksModule, OrdersModule],
  controllers: [MonitoringController],
})
export class MonitoringModule {}
