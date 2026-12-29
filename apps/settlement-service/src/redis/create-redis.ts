import Redis from 'ioredis';
import { logConnection } from './redis-log';

// the connection settings of this service in one place, with its log lines
export function createRedis(name: string): Redis {
  const client = new Redis({
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6379),
    maxRetriesPerRequest: 1, // report a failure soon instead of waiting
  });
  logConnection(client, name);
  return client;
}
