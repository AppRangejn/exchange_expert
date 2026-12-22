import { Module } from '@nestjs/common';
import { TradeConsumerService } from './trade-consumer.service';
import { TradesController } from './trades.controller';
import { TradesService } from './trades.service';

@Module({
  controllers: [TradesController],
  providers: [TradesService, TradeConsumerService],
})
export class TradesModule {}
