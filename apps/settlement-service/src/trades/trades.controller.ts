import {
  BadRequestException,
  Controller,
  Get,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Reconciliation, TradesService } from './trades.service';

// JavaScript knows much older dates than Postgres, which fails on them (500)
const OLDEST_DATE = new Date('0001-01-01');

// trades arrive only through the queue: an open HTTP "settle" endpoint would
// let anybody move money
@ApiTags('trades')
@Controller('trades')
export class TradesController {
  // the check is heavy and open to anybody: only one may run at a time, or
  // settlement and the wallets have to wait for the database
  private running: { range: string; result: Promise<Reconciliation> } | null = null;

  constructor(private readonly trades: TradesService) {}

  // totals only, no personal data
  @ApiOperation({ summary: 'Check that trades and money agree' })
  @ApiQuery({ name: 'from', required: false, example: '2026-01-01' })
  @ApiQuery({ name: 'to', required: false, description: 'Now if empty' })
  @ApiResponse({ status: 200, description: 'ok is true when everything agrees' })
  @ApiResponse({ status: 400, description: 'from or to is not a date' })
  @ApiResponse({ status: 503, description: 'Another range is being checked, try again' })
  @Get('reconciliation')
  reconcile(@Query('from') from?: string, @Query('to') to?: string) {
    const start = new Date(from ?? 0);
    const end = new Date(to ?? Date.now());
    // "not >=" and not "<": a wrong date is NaN, and every comparison with it is false
    if (!(start >= OLDEST_DATE) || !(end >= OLDEST_DATE)) {
      throw new BadRequestException('from and to must be dates, year 1 or later');
    }
    // by the text of the request: an empty "to" is the same question each time
    return this.oneAtATime(`${from ?? ''}|${to ?? ''}`, () => this.trades.reconcile(start, end));
  }

  private oneAtATime(range: string, check: () => Promise<Reconciliation>): Promise<Reconciliation> {
    if (this.running) {
      if (this.running.range === range) return this.running.result;
      throw new ServiceUnavailableException('Another check is running, try again');
    }
    const result = check().finally(() => (this.running = null));
    this.running = { range, result };
    return result;
  }
}
