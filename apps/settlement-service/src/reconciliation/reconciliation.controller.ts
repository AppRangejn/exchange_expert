import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ReconciliationService } from './reconciliation.service';

// JavaScript knows much older dates than Postgres, which fails on them (500)
const OLDEST_DATE = new Date('0001-01-01');

function parseDate(text?: string): Date | undefined {
  if (text === undefined) return undefined;
  const date = new Date(text);
  // "not >=" and not "<": a wrong date is NaN, and every comparison with it is false
  if (!(date >= OLDEST_DATE)) {
    throw new BadRequestException('from and to must be dates, year 1 or later');
  }
  return date;
}

@ApiTags('trades')
@Controller('trades')
export class ReconciliationController {
  constructor(private readonly reconciliation: ReconciliationService) {}

  // totals only, no personal data
  @ApiOperation({ summary: 'Check that trades and money agree' })
  @ApiQuery({ name: 'from', required: false, example: '2026-01-01' })
  @ApiQuery({ name: 'to', required: false, description: 'Now if empty' })
  @ApiResponse({ status: 200, description: 'ok is true when everything agrees' })
  @ApiResponse({ status: 400, description: 'from or to is not a date' })
  @ApiResponse({ status: 503, description: 'Another range is being checked, try again' })
  @Get('reconciliation')
  reconcile(@Query('from') from?: string, @Query('to') to?: string) {
    return this.reconciliation.check(parseDate(from), parseDate(to));
  }
}
