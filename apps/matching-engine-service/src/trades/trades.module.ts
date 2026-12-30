import { Module } from '@nestjs/common';
import { SettledMarkerService } from './settled-marker.service';
import { TradePublisherService } from './trade-publisher.service';

// sends saved trades to settlement in the background and marks the finished ones
@Module({
  providers: [TradePublisherService, SettledMarkerService],
})
export class TradesModule {}
