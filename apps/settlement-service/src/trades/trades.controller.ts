import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { TradesService } from './trades.service';

// trades arrive only through the queue: an open HTTP "settle" endpoint would
// let anybody move money
@Controller('trades')
export class TradesController {
  constructor(private readonly trades: TradesService) {}

  // totals only, no personal data
  @Get('reconciliation')
  reconcile(@Query('from') from?: string, @Query('to') to?: string) {
    const start = new Date(from ?? 0);
    const end = new Date(to ?? Date.now());
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('from and to must be dates');
    }
    return this.trades.reconcile(start, end);
  }
}
