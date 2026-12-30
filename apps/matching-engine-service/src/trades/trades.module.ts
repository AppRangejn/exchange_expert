import { Module } from '@nestjs/common';
import { LostTradesService } from './lost-trades.service';
import { SettledMarkerService } from './settled-marker.service';
import { TradePublisherService } from './trade-publisher.service';

// sends saved trades to settlement in the background, marks the finished ones and
// sends the lost ones again
@Module({
  providers: [TradePublisherService, SettledMarkerService, LostTradesService],
})
export class TradesModule {}
