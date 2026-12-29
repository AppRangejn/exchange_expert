import { Module } from '@nestjs/common';
import { TradeConsumerService } from './trade-consumer.service';
import { TradesService } from './trades.service';

// trades arrive only through the queue: an open HTTP "settle" endpoint would
// let anybody move money
@Module({
  providers: [TradesService, TradeConsumerService],
  exports: [TradeConsumerService], // monitoring shows the state of the queue
})
export class TradesModule {}
