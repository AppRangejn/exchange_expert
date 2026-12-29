import Redis from 'ioredis';
import { DEAD_STREAM, GROUP, TRADE_INSTRUMENTS, tradeStream } from './queue-names';

// how many trades wait to be settled and how many were put aside as bad
export async function readQueue(redis: Redis): Promise<{ notProcessed: number; dead: number }> {
  let notProcessed = 0;
  for (const instrument of await redis.smembers(TRADE_INSTRUMENTS)) {
    // every group comes as a flat list: [name, value, name, value, ...]
    const groups = (await redis
      .xinfo('GROUPS', tradeStream(instrument))
      .catch(() => [])) as (string | number)[][];
    for (const group of groups) {
      const value = (key: string) => Number(group[group.indexOf(key) + 1] ?? 0);
      // pending: read but not finished; lag: not read yet
      if (group.includes(GROUP)) notProcessed += value('pending') + value('lag');
    }
    // no group yet means nothing was read from this stream
    if (groups.length === 0) notProcessed += await redis.xlen(tradeStream(instrument));
  }
  return { notProcessed, dead: await redis.xlen(DEAD_STREAM) };
}
