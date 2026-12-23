import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { TradesService } from './trades.service';

// trades arrive only through the queue: an open HTTP "settle" endpoint would
// let anybody move money
@ApiTags('trades')
@Controller('trades')
export class TradesController {
  constructor(private readonly trades: TradesService) {}

  // totals only, no personal data
  @ApiOperation({ summary: 'Check that trades and money agree' })
  @ApiQuery({ name: 'from', required: false, example: '2026-01-01' })
  @ApiQuery({ name: 'to', required: false, description: 'Now if empty' })
  @ApiResponse({ status: 200, description: 'ok is true when everything agrees' })
  @ApiResponse({ status: 400, description: 'from or to is not a date' })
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
