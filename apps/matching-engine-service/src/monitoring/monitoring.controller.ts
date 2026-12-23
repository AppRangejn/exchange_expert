import { Controller, Get, Header } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { InstrumentOwnershipService } from '../locks/instrument-ownership.service';
import { TradeRecord } from '../orders/entities/trade.entity';
import { OrderBookService } from '../orders/order-book.service';
import { renderMetrics } from './metrics';

const COUNTERS = ['orders_accepted_total', 'orders_rejected_total', 'trades_total'];

// totals and public book data only, nothing about users
@ApiTags('monitoring')
@Controller()
export class MonitoringController {
  constructor(
    @InjectRepository(TradeRecord) private readonly trades: Repository<TradeRecord>,
    private readonly ownership: InstrumentOwnershipService,
    private readonly orderBook: OrderBookService,
  ) {}

  @ApiOperation({ summary: 'Counters in Prometheus text format' })
  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4')
  async metrics(): Promise<string> {
    return renderMetrics(COUNTERS, {
      trades_waiting_to_publish: await this.waiting(),
      owned_instruments: this.ownership.ownedInstruments().length,
    });
  }

  @ApiOperation({ summary: 'State for the status page' })
  @Get('status')
  async status() {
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

  private waiting(): Promise<number> {
    return this.trades.count({ where: { publishedAt: IsNull() } });
  }
}
