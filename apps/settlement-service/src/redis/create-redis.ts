import Redis from 'ioredis';
import { secretFromFile } from '../config/secret-file';
import { logConnection } from './redis-log';

// the connection settings of this service in one place, with its log lines
export function createRedis(name: string): Redis {
  const client = new Redis({
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6379),
    // not set only for a Redis without a password, for example in the tests
    password: process.env.REDIS_PASSWORD_FILE ? secretFromFile('REDIS_PASSWORD_FILE') : undefined,
    maxRetriesPerRequest: 1, // report a failure soon instead of waiting
  });
  logConnection(client, name);
  return client;
}
