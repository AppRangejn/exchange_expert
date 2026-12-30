import Redis from 'ioredis';
import { GROUP, TRADE_INSTRUMENTS, tradeStream } from './queue-names';

const KEEP_MS = 60 * 60_000; // finished trades stay for an hour, to look into a problem

/**
 * Redis keeps a message also after it is finished, so the queues would grow until
 * the memory is full. Every trade is in PostgreSQL, the copy here is not needed.
 * A trade which is not settled yet stays, however old it is.
 */
export async function removeOldTrades(redis: Redis): Promise<void> {
  const oldest = Date.now() - KEEP_MS;
  for (const instrument of await redis.smembers(TRADE_INSTRUMENTS)) {
    const stream = tradeStream(instrument);
    const unfinished = await firstUnfinished(redis, stream);
    if (!unfinished) continue;
    // an id starts with the time when the message was added: "1798634624312-0"
    const addedAt = Number(unfinished.split('-')[0]);
    // removes everything before this id
    await redis.xtrim(stream, 'MINID', addedAt < oldest ? unfinished : String(oldest));
  }
}

// Everything before this id is settled. null = nothing was read from the stream
async function firstUnfinished(redis: Redis, stream: string): Promise<string | null> {
  // every group comes as a flat list: [name, value, name, value, ...]
  const groups = (await redis.xinfo('GROUPS', stream).catch(() => [])) as (string | number)[][];
  const group = groups.find((fields) => fields.includes(GROUP));
  if (!group) return null;
  const lastRead = String(group[group.indexOf('last-delivered-id') + 1]);
  // asked second: a trade read in between is newer than lastRead, so it stays
  const [, oldestPending] = (await redis.xpending(stream, GROUP)) as [number, string | null];
  return oldestPending ?? lastRead;
}
