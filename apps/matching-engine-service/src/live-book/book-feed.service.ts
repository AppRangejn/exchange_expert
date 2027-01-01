import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { BookDepth, PublicTrade } from '../order-book/order-book.types';
import { createRedis } from '../redis/create-redis';

const CHANNEL = 'book-feed';
const TRADES_CHANNEL = 'trade-feed';
const RETRY_MS = 1000;
// also published by settlement-service (trade-consumer.service.ts)
const WALLET_CHANNEL = 'wallet-feed';

// Store and announce as one step, and never let an older book replace a newer one.
// The number has its own key: a book can be large, and nobody has to read all of
// it only to compare the numbers
const PUBLISH_SCRIPT = `
local old = redis.call('get', KEYS[2])
if old and tonumber(old) >= tonumber(ARGV[1]) then return 0 end
redis.call('set', KEYS[1], ARGV[2])
redis.call('set', KEYS[2], ARGV[1])
redis.call('publish', ARGV[3], ARGV[4])
return 1`;

/**
 * The owner publishes its book here, every instance relays it to its own
 * websocket clients, so it does not matter which server a browser is on.
 */
@Injectable()
export class BookFeedService implements OnApplicationShutdown {
  private readonly logger = new Logger(BookFeedService.name);
  private readonly client = createRedis('feed');
  // a subscribed Redis connection cannot run other commands
  private readonly subscriber = createRedis('feed subscriber');

  // books which could not be published yet, only the newest one per instrument
  private readonly unsent = new Map<string, BookDepth>();

  // not awaited: the order is already saved, a feed problem must not fail it
  publish(instrument: string, depth: BookDepth): void {
    this.client
      .eval(
        PUBLISH_SCRIPT,
        2,
        `book:${instrument}`,
        `book-seq:${instrument}`,
        depth.seq,
        JSON.stringify(depth),
        CHANNEL,
        JSON.stringify({ instrument, depth }),
      )
      .catch((err: Error) => {
        this.logger.warn(`Cannot publish ${instrument}: ${err.message}`);
        this.publishLater(instrument, depth);
      });
  }

  // otherwise the last change would stay unseen until somebody trades again
  private publishLater(instrument: string, depth: BookDepth): void {
    const waiting = this.unsent.get(instrument);
    if (waiting && waiting.seq >= depth.seq) return;
    this.unsent.set(instrument, depth);
    if (waiting) return; // a retry is planned already
    setTimeout(() => {
      const newest = this.unsent.get(instrument);
      this.unsent.delete(instrument);
      // an older book is refused by the script, so a late retry does no harm
      if (newest && this.client.status !== 'end') this.publish(instrument, newest);
    }, RETRY_MS).unref();
  }

  // new deals for the live list; nothing is stored, the db has the history
  publishTrades(instrument: string, trades: PublicTrade[]): void {
    this.client
      .publish(TRADES_CHANNEL, JSON.stringify({ instrument, trades }))
      .catch((err: Error) => this.logger.warn(`Cannot publish trades: ${err.message}`));
  }

  // the open wallet pages of this user load it again
  walletChanged(userId: string): void {
    this.client
      .publish(WALLET_CHANNEL, JSON.stringify({ userIds: [userId] }))
      .catch((err: Error) => this.logger.warn(`Cannot announce a wallet: ${err.message}`));
  }

  async latest(instrument: string): Promise<BookDepth | null> {
    const value = await this.client.get(`book:${instrument}`);
    return value ? (JSON.parse(value) as BookDepth) : null;
  }

  // the number of the latest book, without the book
  async latestSeq(instrument: string): Promise<number | null> {
    const value = await this.client.get(`book-seq:${instrument}`);
    return value === null ? null : Number(value);
  }

  async onBook(listener: (instrument: string, depth: BookDepth) => void): Promise<void> {
    await this.listen(CHANNEL, ({ instrument, depth }) => listener(instrument, depth));
  }

  async onTrades(listener: (instrument: string, trades: PublicTrade[]) => void): Promise<void> {
    await this.listen(TRADES_CHANNEL, ({ instrument, trades }) => listener(instrument, trades));
  }

  async onWallets(listener: (userIds: string[]) => void): Promise<void> {
    await this.listen(WALLET_CHANNEL, ({ userIds }) => listener(userIds));
  }

  private async listen(
    channel: string,
    handle: (message: {
      instrument: string;
      depth: BookDepth;
      trades: PublicTrade[];
      userIds: string[];
    }) => void,
  ): Promise<void> {
    this.subscriber.on('message', (from, message) => {
      if (from === channel) handle(JSON.parse(message));
    });
    await this.subscriber.subscribe(channel);
  }

  onApplicationShutdown() {
    this.client.disconnect();
    this.subscriber.disconnect();
  }
}
