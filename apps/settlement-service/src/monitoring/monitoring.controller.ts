import { Controller, Get, Header, Logger, OnModuleInit } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Reconciliation, ReconciliationService } from '../reconciliation/reconciliation.service';
import { TradeConsumerService } from '../trades/trade-consumer.service';
import { renderMetrics } from './metrics';

const COUNTERS = [
  'trades_settled_total',
  'trades_repeated_total',
  'trades_retried_total',
  'trades_bad_total',
  'trades_out_of_order_total',
];

// the check reads the whole history, so it must not run for every request
const CHECK_EVERY_MS = 30_000;

interface Check {
  result: Reconciliation;
  checkedAt: Date;
}

// totals only, nothing about users
@ApiTags('monitoring')
@Controller()
export class MonitoringController implements OnModuleInit {
  private readonly logger = new Logger(MonitoringController.name);
  private last?: Check;

  constructor(
    private readonly consumer: TradeConsumerService,
    private readonly reconciliation: ReconciliationService,
  ) {}

  onModuleInit() {
    // ready before the first visitor; a failure is tried again on a request
    this.check().catch(() => undefined);
  }

  @ApiOperation({ summary: 'Counters in Prometheus text format' })
  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4')
  async metrics(): Promise<string> {
    const queue = await this.consumer.queueState();
    // the counters are in memory, they are shown even when Redis is down
    const gauges: Record<string, number> = queue
      ? { trades_in_queue: queue.notProcessed, trades_dead: queue.dead }
      : {};
    return renderMetrics(COUNTERS, gauges);
  }

  @ApiOperation({ summary: 'State for the status page' })
  @Get('status')
  async status() {
    // a part which cannot be read is null, the rest is still shown
    const check = await this.latestCheck().catch(() => null);
    return {
      queue: await this.consumer.queueState(),
      reconciliation: check && {
        ok: check.result.ok,
        trades: check.result.trades,
        checkedAt: check.checkedAt,
      },
    };
  }

  // answers with the last check at once and renews an old one in the background
  private latestCheck(): Promise<Check> {
    if (!this.last) return this.check();
    if (Date.now() - this.last.checkedAt.getTime() >= CHECK_EVERY_MS) {
      this.check().catch(() => undefined);
    }
    return Promise.resolve(this.last);
  }

  // the service runs one check at a time, parallel calls share its result
  private async check(): Promise<Check> {
    try {
      const result = await this.reconciliation.check();
      return (this.last = { result, checkedAt: new Date() });
    } catch (err) {
      this.logger.warn(`Cannot check the money: ${(err as Error).message}`);
      throw err;
    }
  }
}
