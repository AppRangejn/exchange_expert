import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource, In, IsNull } from 'typeorm';
import { TradeRecord } from '../database/entities/trade.entity';
import { createRedis } from '../redis/create-redis';
import { TRADE_INSTRUMENTS, tradeStream } from './queue-names';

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
  private readonly redis = createRedis('trade publisher', {
    maxRetriesPerRequest: 1, // fail fast, the next tick tries again
  });
  private timer?: NodeJS.Timeout;
  private running: Promise<unknown> | null = null;
  private stopping = false;

  constructor(private readonly dataSource: DataSource) {}

  onModuleInit() {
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
        // not by time: many trades have the same one, and clocks can differ
        order: { seq: 'ASC' },
        take: BATCH_SIZE,
      });

      if (pending.length === 0) return 0;
      const sent = await this.send(pending);
      // one query for the whole batch; a crash before the commit sends it again
      if (sent.length > 0) await trades.update({ id: In(sent) }, { publishedAt: new Date() });
      return sent.length;
    });
  }

  // The whole batch goes to Redis as one step and in the same order. One trade
  // after another could take longer than Postgres lets a transaction be silent
  // (3 s): nothing was marked then, and the same trades were sent again and again.
  // Returns the ids of the trades which Redis took
  private async send(batch: TradeRecord[]): Promise<string[]> {
    const step = this.redis.multi();
    step.sadd(TRADE_INSTRUMENTS, ...new Set(batch.map((trade) => trade.instrument)));
    for (const trade of batch) {
      step.xadd(tradeStream(trade.instrument), '*', 'trade', JSON.stringify(toEvent(trade)));
    }
    const [, ...answers] = (await step.exec()) ?? [];

    const sent: string[] = [];
    batch.forEach((trade, i) => {
      const { traceId, id: tradeId } = trade;
      const error = answers[i] ? answers[i][0] : new Error('no answer');
      if (error) {
        this.logger.warn(`Cannot publish trade ${tradeId}: ${error.message}`);
        return;
      }
      this.logger.log({ message: 'trade published', traceId, tradeId });
      sent.push(tradeId);
    });
    return sent;
  }
}

// what settlement gets, see SettleTradeDto there
function toEvent(trade: TradeRecord) {
  return {
    tradeId: trade.id,
    instrument: trade.instrument,
    seq: trade.seq,
    buyOrderId: trade.buyOrderId,
    sellOrderId: trade.sellOrderId,
    buyerId: trade.buyerId,
    sellerId: trade.sellerId,
    price: trade.price,
    quantity: trade.quantity,
    executedAt: trade.executedAt,
    traceId: trade.traceId ?? undefined,
  };
}
