import Redis from 'ioredis';

// the connection settings of this service in one place
export function createRedis(): Redis {
  return new Redis({
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6379),
    maxRetriesPerRequest: 1, // report a failure soon instead of waiting
  });
}
