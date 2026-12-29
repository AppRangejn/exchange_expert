import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';
import { DataSource, In, IsNull } from 'typeorm';
import { TradeRecord } from '../database/entities/trade.entity';
import { logConnection } from '../logging/redis-log';

// one stream per instrument keeps the order of its trades
export const tradeStream = (instrument: string) => `trades:${instrument}`;
// the consumer reads this set to know which streams exist
export const TRADE_INSTRUMENTS = 'trade-instruments';

const PUBLISH_EVERY_MS = 500;
const BATCH_SIZE = 100;
const PUBLISHER_LOCK_ID = 7001; // any number, the same on every instance

/**
 * Sends saved trades to Redis Streams in the background (an "outbox").
 * A trade is marked only after Redis accepted it, so it can be sent twice
 * after a crash but never lost: the consumer must ignore repeated trade ids.
 */
@Injectable()
export class TradePublisherService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TradePublisherService.name);
  private readonly redis = new Redis({
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6379),
    maxRetriesPerRequest: 1, // fail fast, the next tick tries again
  });
  private timer?: NodeJS.Timeout;
  private running: Promise<unknown> | null = null;
  private stopping = false;

  constructor(private readonly dataSource: DataSource) {}

  onModuleInit() {
    logConnection(this.redis, 'trade publisher');
    this.timer = setInterval(() => {
      if (this.running) return; // the previous round is still working
      this.running = this.publishBacklog()
        .catch((err: Error) => this.logger.warn(`Cannot publish trades: ${err.message}`))
        .finally(() => (this.running = null));
    }, PUBLISH_EVERY_MS);
  }

  async onModuleDestroy() {
    this.stopping = true; // a long backlog must not delay the shutdown
    clearInterval(this.timer);
    await this.running;
    this.redis.disconnect();
  }

  // a full batch means more is waiting: go on at once, not on the next tick
  async publishBacklog(): Promise<void> {
    while (!this.stopping && (await this.publishPending()) === BATCH_SIZE);
  }

  // one batch; returns how many trades were sent
  publishPending(): Promise<number> {
    return this.dataSource.transaction(async (manager) => {
      // only one instance publishes at a time; the lock ends with the transaction
      const [{ locked }] = await manager.query('select pg_try_advisory_xact_lock($1) as locked', [
        PUBLISHER_LOCK_ID,
      ]);
      if (!locked) return 0;

      const trades = manager.getRepository(TradeRecord);
      const pending = await trades.find({
        where: { publishedAt: IsNull() },
        order: { executedAt: 'ASC' },
        take: BATCH_SIZE,
      });

      const sent: string[] = [];
      for (const trade of pending) {
        try {
          await this.send(trade);
        } catch (err) {
          // stop here to keep the order, what was sent stays marked
          this.logger.warn(`Cannot publish trade ${trade.id}: ${(err as Error).message}`);
          break;
        }
        this.logger.log({ message: 'trade published', traceId: trade.traceId, tradeId: trade.id });
        sent.push(trade.id);
      }
      // one query for the whole batch; a crash before the commit sends it again
      if (sent.length > 0) await trades.update({ id: In(sent) }, { publishedAt: new Date() });
      return sent.length;
    });
  }

  private async send(trade: TradeRecord): Promise<void> {
    const event = {
      tradeId: trade.id,
      instrument: trade.instrument,
      buyOrderId: trade.buyOrderId,
      sellOrderId: trade.sellOrderId,
      buyerId: trade.buyerId,
      sellerId: trade.sellerId,
      price: trade.price,
      quantity: trade.quantity,
      executedAt: trade.executedAt,
      traceId: trade.traceId ?? undefined,
    };
    await this.redis.sadd(TRADE_INSTRUMENTS, trade.instrument);
    await this.redis.xadd(tradeStream(trade.instrument), '*', 'trade', JSON.stringify(event));
  }
}
