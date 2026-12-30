import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { createRedis } from '../redis/create-redis';
import { SETTLEMENT_GROUP, tradeStream } from './queue-names';

const EVERY_MS = 60_000;
const LOST_AFTER_MS = 5 * 60_000; // settlement usually needs less than a second
const BATCH_SIZE = 1000;

interface LostTrade {
  id: string;
  traceId: string | null;
}

// not settled long after it was sent; $1 = the latest time of sending
const LOST = `not t.settled and t."publishedAt" < $1
  and not exists (select 1 from settled_trades s where s."tradeId" = t.id)`;

/**
 * A trade can disappear on its way to settlement: Redis lost its data, or the
 * message was broken and settlement put it aside. Such a trade is marked as not
 * sent, and TradePublisherService sends it again with the data of the database.
 * If settlement got it after all, nothing happens: it settles a trade only once.
 */
@Injectable()
export class LostTradesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LostTradesService.name);
  private readonly redis = createRedis('lost trades', {
    maxRetriesPerRequest: 1, // fail fast, the next round tries again
  });
  private timer?: NodeJS.Timeout;
  private running: Promise<unknown> | null = null;
  private stopping = false;

  constructor(private readonly dataSource: DataSource) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      if (this.running) return; // the previous round is still working
      this.running = this.sendAgain()
        .catch((err: Error) => this.logger.warn(`Cannot look for lost trades: ${err.message}`))
        .finally(() => (this.running = null));
    }, EVERY_MS);
  }

  async onModuleDestroy() {
    this.stopping = true;
    clearInterval(this.timer);
    await this.running;
    this.redis.disconnect();
  }

  async sendAgain(): Promise<void> {
    const sentBefore = new Date(Date.now() - LOST_AFTER_MS);
    const rows: { instrument: string }[] = await this.dataSource.query(
      `select distinct t.instrument from trades t where ${LOST}`,
      [sentBefore],
    );
    for (const { instrument } of rows) {
      // settlement is stopped or slow: the trades are not lost, they wait
      if (await this.isWaiting(instrument)) continue;
      while (!this.stopping && (await this.markBatch(instrument, sentBefore)) === BATCH_SIZE);
    }
  }

  // Both engines do it. The condition is repeated outside: Postgres checks it again
  // for a row which the other engine has just changed
  private async markBatch(instrument: string, sentBefore: Date): Promise<number> {
    const [lost]: [LostTrade[], number] = await this.dataSource.query(
      `update trades t set "publishedAt" = null
       where ${LOST} and t.id in (
         select t.id from trades t where ${LOST} and t.instrument = $2 order by t.seq limit $3)
       returning t.id, t."traceId"`,
      [sentBefore, instrument, BATCH_SIZE],
    );
    for (const { id, traceId } of lost) {
      this.logger.warn({ message: 'lost trade, sending again', traceId, tradeId: id, instrument });
    }
    return lost.length;
  }

  // Is anything in the queue of this instrument which settlement has not finished?
  private async isWaiting(instrument: string): Promise<boolean> {
    const stream = tradeStream(instrument);
    if (!(await this.redis.exists(stream))) return false; // Redis lost it
    // Redis answers with flat lists: [name, value, name, value, ...]
    const groups = (await this.redis.xinfo('GROUPS', stream)) as unknown[][];
    const group = groups.find((fields) => valueOf(fields, 'name') === SETTLEMENT_GROUP);
    if (!group) return true; // settlement has not started to read it yet
    const info = (await this.redis.xinfo('STREAM', stream)) as unknown[];
    return (
      valueOf(group, 'pending') !== 0 ||
      valueOf(group, 'last-delivered-id') !== valueOf(info, 'last-generated-id')
    );
  }
}

function valueOf(fields: unknown[], name: string): unknown {
  return fields[fields.indexOf(name) + 1];
}
