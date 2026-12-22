import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import Redis from 'ioredis';
import { BookDepth } from './order-book.types';

const CHANNEL = 'book-feed';

// store and announce as one step, and never let an older book replace a newer one
const PUBLISH_SCRIPT = `
local old = redis.call('get', KEYS[1])
if old and cjson.decode(old).seq >= tonumber(ARGV[1]) then return 0 end
redis.call('set', KEYS[1], ARGV[2])
redis.call('publish', ARGV[3], ARGV[4])
return 1`;

/**
 * The owner publishes its book here, every instance relays it to its own
 * websocket clients, so it does not matter which server a browser is on.
 */
@Injectable()
export class BookFeedService implements OnApplicationShutdown {
  private readonly logger = new Logger(BookFeedService.name);
  private readonly client = createClient();
  // a subscribed Redis connection cannot run other commands
  private readonly subscriber = createClient();

  // not awaited: the order is already saved, a feed problem must not fail it
  publish(instrument: string, depth: BookDepth): void {
    this.client
      .eval(
        PUBLISH_SCRIPT,
        1,
        `book:${instrument}`,
        depth.seq,
        JSON.stringify(depth),
        CHANNEL,
        JSON.stringify({ instrument, depth }),
      )
      .catch((err: Error) => this.logger.warn(`Cannot publish ${instrument}: ${err.message}`));
  }

  async latest(instrument: string): Promise<BookDepth | null> {
    const value = await this.client.get(`book:${instrument}`);
    return value ? (JSON.parse(value) as BookDepth) : null;
  }

  async onBook(listener: (instrument: string, depth: BookDepth) => void): Promise<void> {
    this.subscriber.on('message', (_channel, message) => {
      const { instrument, depth } = JSON.parse(message);
      listener(instrument, depth);
    });
    await this.subscriber.subscribe(CHANNEL);
  }

  onApplicationShutdown() {
    this.client.disconnect();
    this.subscriber.disconnect();
  }
}

function createClient() {
  return new Redis({
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6379),
  });
}
