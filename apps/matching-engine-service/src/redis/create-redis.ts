import Redis, { RedisOptions } from 'ioredis';
import { secretFromFile } from '../config/secret-file';
import { logConnection } from './redis-log';

// The address and the logging are the same for every connection, each caller
// adds only what is special about its own. Every call opens a new connection:
// a subscribed one cannot run other commands, and locks must not wait behind
// somebody else's requests
export function createRedis(name: string, options: RedisOptions = {}): Redis {
  const client = new Redis({
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6379),
    // not set only for a Redis without a password, for example in the tests
    password: process.env.REDIS_PASSWORD_FILE ? secretFromFile('REDIS_PASSWORD_FILE') : undefined,
    ...options,
  });
  logConnection(client, name);
  return client;
}
