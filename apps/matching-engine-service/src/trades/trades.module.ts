import { Module } from '@nestjs/common';
import { TradePublisherService } from './trade-publisher.service';

// sends saved trades to settlement in the background
@Module({
  providers: [TradePublisherService],
})
export class TradesModule {}
