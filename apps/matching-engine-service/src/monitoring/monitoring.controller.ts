import { Controller, Get, Header } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { InstrumentOwnershipService } from '../locks/instrument-ownership.service';
import { TradeRecord } from '../database/entities/trade.entity';
import { OrderBookService } from '../order-book/order-book.service';
import { renderMetrics } from './metrics';

const COUNTERS = ['orders_accepted_total', 'orders_rejected_total', 'trades_total'];
// /status is open to anybody and reads every book, so it is built this often
const STATUS_MS = 1000;
// with the database down a query hangs, monitoring must not wait for it
const DB_WAIT_MS = 1000;

// totals and public book data only, nothing about users
@ApiTags('monitoring')
@Controller()
export class MonitoringController {
  private cached?: { at: number; value: ReturnType<MonitoringController['buildStatus']> };

  constructor(
    @InjectRepository(TradeRecord) private readonly trades: Repository<TradeRecord>,
    private readonly ownership: InstrumentOwnershipService,
    private readonly orderBook: OrderBookService,
  ) {}

  @ApiOperation({ summary: 'Counters in Prometheus text format' })
  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4')
  async metrics(): Promise<string> {
    const waiting = await this.waiting();
    return renderMetrics(COUNTERS, {
      ...(waiting !== null && { trades_waiting_to_publish: waiting }),
      owned_instruments: this.ownership.ownedInstruments().length,
    });
  }

  @ApiOperation({ summary: 'State for the status page' })
  @Get('status')
  status() {
    // everybody who asks within a second gets the same answer
    if (!this.cached || Date.now() - this.cached.at >= STATUS_MS) {
      this.cached = { at: Date.now(), value: this.buildStatus() };
    }
    return this.cached.value;
  }

  private async buildStatus() {
    return {
      instance: process.env.INSTANCE_ID ?? 'engine',
      tradesWaitingToPublish: await this.waiting(),
      // only the instruments this instance is responsible for
      books: this.ownership.ownedInstruments().map((instrument) => {
        const { bids, asks } = this.orderBook.depth(instrument);
        return {
          instrument,
          bidLevels: bids.length,
          askLevels: asks.length,
          bestBid: bids[0]?.price ?? null,
          bestAsk: asks[0]?.price ?? null,
        };
      }),
    };
  }

  // null = the database does not answer
  private async waiting(): Promise<number | null> {
    let timer: NodeJS.Timeout | undefined;
    const tooLong = new Promise<null>((resolve) => (timer = setTimeout(resolve, DB_WAIT_MS, null)));
    const count = this.trades.count({ where: { publishedAt: IsNull() } }).catch(() => null);
    try {
      return await Promise.race([count, tooLong]);
    } finally {
      clearTimeout(timer);
    }
  }
}
