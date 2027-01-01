import { randomUUID } from 'crypto';
import Redis from 'ioredis';
import { BookFeedService } from '../src/live-book/book-feed.service';

// needs a real Redis: docker compose up -d redis
it('an older book never replaces a newer one', async () => {
  const instrument = `T${randomUUID().slice(0, 8).toUpperCase()}`;
  const book = (seq: number) => ({ seq, bids: [], asks: [] });
  const feed = new BookFeedService();
  const redis = new Redis({ port: Number(process.env.REDIS_PORT ?? 6379) });

  expect(await feed.latestSeq(instrument)).toBeNull();
  // numbers as big as after many changes of the owner
  for (const seq of [7_000_000_002, 7_000_000_001, 7_000_000_010, 7_000_000_009]) {
    feed.publish(instrument, book(seq));
  }

  // one connection, so this is answered after all of them
  expect(await feed.latestSeq(instrument)).toBe(7_000_000_010);
  expect(await feed.latest(instrument)).toEqual(book(7_000_000_010));

  await redis.del(`book:${instrument}`, `book-seq:${instrument}`);
  await redis.quit();
  feed.onApplicationShutdown();
});
