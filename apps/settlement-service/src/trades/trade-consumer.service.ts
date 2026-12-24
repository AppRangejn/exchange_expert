import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import Redis from 'ioredis';
import { count } from '../monitoring/metrics';
import { logConnection } from '../logging/redis-log';
import { SettleTradeDto } from './dto/settle-trade.dto';
import { TradesService } from './trades.service';

// the same names as in matching-engine-service (trade-publisher.service.ts)
export const TRADE_INSTRUMENTS = 'trade-instruments';
export const tradeStream = (instrument: string) => `trades:${instrument}`;

export const GROUP = 'settlement';
export const DEAD_STREAM = 'trades-dead'; // messages we cannot understand
// tells the engines whose balance changed (book-feed.service.ts listens)
export const WALLET_CHANNEL = 'wallet-feed';
const CONSUMER = 'settlement-1'; // fixed: after a restart we get our unfinished messages
const EVERY_MS = 500;
const BATCH_SIZE = 100;

type StreamReply = [stream: string, entries: [id: string, fields: string[]][]][] | null;

/**
 * Reads trade events from Redis Streams. A message is acknowledged only after
 * the money is moved, so a crash means "deliver again", never "lose".
 */
@Injectable()
export class TradeConsumerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TradeConsumerService.name);
  private readonly redis = new Redis({
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6379),
    maxRetriesPerRequest: 1,
  });
  private timer?: NodeJS.Timeout;
  private running: Promise<unknown> | null = null;
  private stopping = false;

  constructor(private readonly trades: TradesService) {}

  onModuleInit() {
    logConnection(this.redis, 'trade consumer');
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.consumeBacklog()
        .catch((err: Error) => this.logger.warn(`Cannot read trades: ${err.message}`))
        .finally(() => (this.running = null));
    }, EVERY_MS);
  }

  async onModuleDestroy() {
    this.stopping = true; // a long backlog must not delay the shutdown
    clearInterval(this.timer);
    await this.running;
    this.redis.disconnect();
  }

  // goes on at once while there is more to read, not on the next tick
  async consumeBacklog(): Promise<void> {
    while (!this.stopping && (await this.consume()));
  }

  // One batch of every instrument in turn, so a busy one cannot hold back the
  // others. Returns true if some instrument has more waiting
  async consume(): Promise<boolean> {
    let more = false;
    for (const instrument of await this.redis.smembers(TRADE_INSTRUMENTS)) {
      if (await this.consumeStream(tradeStream(instrument))) more = true;
    }
    return more;
  }

  // for /metrics: what is waiting in the queue and what was put aside
  // null = Redis does not answer; never 0, that would read as "queue empty"
  async queueState(): Promise<{ notProcessed: number; dead: number } | null> {
    // asked at once: a command would wait for the connection for many seconds
    if (this.redis.status !== 'ready') return null;
    return this.readQueue().catch(() => null);
  }

  private async readQueue(): Promise<{ notProcessed: number; dead: number }> {
    let notProcessed = 0;
    for (const instrument of await this.redis.smembers(TRADE_INSTRUMENTS)) {
      // every group comes as a flat list: [name, value, name, value, ...]
      const groups = (await this.redis
        .xinfo('GROUPS', tradeStream(instrument))
        .catch(() => [])) as (string | number)[][];
      for (const group of groups) {
        const value = (key: string) => Number(group[group.indexOf(key) + 1] ?? 0);
        // pending: read but not finished; lag: not read yet
        if (group.includes(GROUP)) notProcessed += value('pending') + value('lag');
      }
      // no group yet means nothing was read from this stream
      if (groups.length === 0) notProcessed += await this.redis.xlen(tradeStream(instrument));
    }
    return { notProcessed, dead: await this.redis.xlen(DEAD_STREAM) };
  }

  private async consumeStream(stream: string): Promise<boolean> {
    await this.createGroup(stream);
    let full = false;
    // "0": read before but not acknowledged (we crashed or failed), ">": new
    for (const from of ['0', '>']) {
      const reply = (await this.redis.xreadgroup(
        'GROUP', GROUP, CONSUMER, 'COUNT', BATCH_SIZE, 'STREAMS', stream, from,
      )) as StreamReply;

      const entries = reply?.[0]?.[1] ?? [];
      for (const [id, fields] of entries) {
        // stop at the first failure to keep the order of this instrument.
        // false: a failed trade is retried on the next tick, not in a loop
        if (!(await this.handle(stream, id, fields?.[1]))) return false;
      }
      if (entries.length === BATCH_SIZE) full = true;
    }
    return full;
  }

  private async handle(stream: string, id: string, payload: string): Promise<boolean> {
    const trade = await this.parse(payload);
    if (!trade) {
      // retrying cannot help; keep a copy so nothing disappears silently
      this.logger.error(`Bad trade message ${id} in ${stream}, moved to ${DEAD_STREAM}`);
      count('trades_bad_total');
      await this.redis.xadd(DEAD_STREAM, '*', 'stream', stream, 'trade', payload ?? '');
    } else {
      try {
        if (await this.trades.settle(trade)) {
          count('trades_settled_total');
          this.logger.log({
            message: 'trade settled',
            traceId: trade.traceId,
            tradeId: trade.tradeId,
          });
        } else {
          count('trades_repeated_total');
          this.logger.log({
            message: 'repeated trade ignored',
            traceId: trade.traceId,
            tradeId: trade.tradeId,
          });
        }
        // also for a repeat: we could have stopped before telling the first time
        await this.announce(trade);
      } catch (err) {
        count('trades_retried_total');
        this.logger.warn({
          message: 'trade will be retried',
          traceId: trade.traceId,
          tradeId: trade.tradeId,
          error: (err as Error).message,
        });
        return false;
      }
    }
    await this.redis.xack(stream, GROUP, id);
    return true;
  }

  // only "look again", no amounts; a lost signal must not repeat the trade
  private async announce({ buyerId, sellerId }: SettleTradeDto): Promise<void> {
    await this.redis
      .publish(WALLET_CHANNEL, JSON.stringify({ userIds: [buyerId, sellerId] }))
      .catch((err: Error) => this.logger.warn(`Cannot announce balances: ${err.message}`));
  }

  private async parse(payload: string): Promise<SettleTradeDto | null> {
    try {
      const trade = plainToInstance(SettleTradeDto, JSON.parse(payload) as object);
      return (await validate(trade)).length === 0 ? trade : null;
    } catch {
      return null;
    }
  }

  private async createGroup(stream: string): Promise<void> {
    try {
      // "0": the group starts from the very first message
      await this.redis.xgroup('CREATE', stream, GROUP, '0', 'MKSTREAM');
    } catch (err) {
      if (!(err as Error).message.startsWith('BUSYGROUP')) throw err;
    }
  }
}
