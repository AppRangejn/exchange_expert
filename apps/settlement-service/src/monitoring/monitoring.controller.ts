import { Controller, Get, Header } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { TradeConsumerService } from '../trades/trade-consumer.service';
import { TradesService } from '../trades/trades.service';
import { renderMetrics } from './metrics';

const COUNTERS = [
  'trades_settled_total',
  'trades_repeated_total',
  'trades_retried_total',
  'trades_bad_total',
];

// totals only, nothing about users
@ApiTags('monitoring')
@Controller()
export class MonitoringController {
  constructor(
    private readonly consumer: TradeConsumerService,
    private readonly trades: TradesService,
  ) {}

  @ApiOperation({ summary: 'Counters in Prometheus text format' })
  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4')
  async metrics(): Promise<string> {
    const queue = await this.consumer.queueState();
    return renderMetrics(COUNTERS, {
      trades_in_queue: queue.notProcessed,
      trades_dead: queue.dead,
    });
  }

  @ApiOperation({ summary: 'State for the status page' })
  @Get('status')
  async status() {
    const { ok, trades } = await this.trades.reconcile(new Date(0), new Date());
    return { queue: await this.consumer.queueState(), reconciliation: { ok, trades } };
  }
}
