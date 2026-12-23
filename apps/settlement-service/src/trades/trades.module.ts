import { Module } from '@nestjs/common';
import { MonitoringController } from '../monitoring/monitoring.controller';
import { TradeConsumerService } from './trade-consumer.service';
import { TradesController } from './trades.controller';
import { TradesService } from './trades.service';

@Module({
  controllers: [TradesController, MonitoringController],
  providers: [TradesService, TradeConsumerService],
})
export class TradesModule {}
