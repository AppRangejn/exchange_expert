import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { count } from '../monitoring/metrics';
import { createRedis } from '../redis/create-redis';
import { SettleTradeDto } from './dto/settle-trade.dto';
import {
  DEAD_STREAM,
  GROUP,
  TRADE_INSTRUMENTS,
  WALLET_CHANNEL,
  tradeStream,
} from './queue-names';
import { readQueue } from './read-queue';
import { removeOldTrades } from './remove-old-trades';
import { TradesService } from './trades.service';

const CONSUMER = 'settlement-1'; // fixed: after a restart we get our unfinished messages
const EVERY_MS = 500;
const BATCH_SIZE = 100;
const CLEAN_EVERY_MS = 60_000;

type StreamReply = [stream: string, entries: [id: string, fields: string[]][]][] | null;

/**
 * Reads trade events from Redis Streams. A message is acknowledged only after
 * the money is moved, so a crash means "deliver again", never "lose".
 */
@Injectable()
export class TradeConsumerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TradeConsumerService.name);
  private readonly redis = createRedis('trade consumer');
  private timer?: NodeJS.Timeout;
  private cleaner?: NodeJS.Timeout;
  private running: Promise<unknown> | null = null;
  private stopping = false;
  // number of the last trade per instrument, unknown after a restart
  private readonly lastSeqs = new Map<string, number>();

  constructor(private readonly trades: TradesService) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.consumeBacklog()
        .catch((err: Error) => this.logger.warn(`Cannot read trades: ${err.message}`))
        .finally(() => (this.running = null));
    }, EVERY_MS);
    this.cleaner = setInterval(() => {
      removeOldTrades(this.redis).catch((err: Error) =>
        this.logger.warn(`Cannot remove old trades from the queue: ${err.message}`),
      );
    }, CLEAN_EVERY_MS);
  }

  async onModuleDestroy() {
    this.stopping = true; // a long backlog must not delay the shutdown
    clearInterval(this.timer);
    clearInterval(this.cleaner);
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

  // for /metrics and /status: what is waiting in the queue and what was put aside.
  // null = Redis does not answer; never 0, that would read as "queue empty"
  async queueState(): Promise<{ notProcessed: number; dead: number } | null> {
    // asked at once: a command would wait for the connection for many seconds
    if (this.redis.status !== 'ready') return null;
    return readQueue(this.redis).catch(() => null);
  }

  private async consumeStream(stream: string): Promise<boolean> {
    let full = false;
    // "0": read before but not acknowledged (we crashed or failed), ">": new
    for (const from of ['0', '>']) {
      const reply = await this.read(stream, from);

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

  // The group is created only when it is missing. A full Redis refuses to create
  // one, even if it is there already, but reading still works: a full queue can
  // always be emptied
  private async read(stream: string, from: string): Promise<StreamReply> {
    const read = () =>
      this.redis.xreadgroup(
        'GROUP', GROUP, CONSUMER, 'COUNT', BATCH_SIZE, 'STREAMS', stream, from,
      ) as Promise<StreamReply>;
    try {
      return await read();
    } catch (err) {
      if (!(err as Error).message.startsWith('NOGROUP')) throw err;
      await this.createGroup(stream);
      return read();
    }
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
        const isNew = await this.trades.settle(trade);
        this.checkOrder(trade, isNew);
        if (isNew) {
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

  // The numbers must go 1, 2, 3... A gap means that a trade was lost on the way
  // or overtaken. Only reported: the balances do not depend on the order, and
  // reconciliation finds a lost trade
  private checkOrder({ instrument, seq, traceId, tradeId }: SettleTradeDto, isNew: boolean): void {
    if (seq === undefined) return;
    const last = this.lastSeqs.get(instrument);
    this.lastSeqs.set(instrument, Math.max(seq, last ?? 0));
    if (!isNew || last === undefined || seq === last + 1) return;
    count('trades_out_of_order_total');
    this.logger.warn({ message: 'trade out of order', instrument, seq, last, traceId, tradeId });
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
