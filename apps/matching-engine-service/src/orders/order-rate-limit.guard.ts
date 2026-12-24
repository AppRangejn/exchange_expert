import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  OnApplicationShutdown,
  ServiceUnavailableException,
} from '@nestjs/common';
import Redis from 'ioredis';
import { isFromOtherEngine } from './owner-forwarder';
import { logConnection } from '../logging/redis-log';
import { positiveInt } from '../env';

// add 1 and set the lifetime of a new counter as one step
const COUNT_SCRIPT = `
local n = redis.call('incr', KEYS[1])
if n == 1 then redis.call('expire', KEYS[1], 2) end
return n`;

/**
 * At most ORDER_RATE_LIMIT new orders and ORDER_RATE_LIMIT cancels per second
 * for one user, counted apart: whoever has just sent orders can still cancel
 * them. The counters are in Redis, so both engines share them. Must run after
 * JwtAuthGuard.
 */
@Injectable()
export class OrderRateLimitGuard implements CanActivate, OnApplicationShutdown {
  private readonly limit = positiveInt('ORDER_RATE_LIMIT', 10);
  private readonly redis = new Redis({
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6379),
    maxRetriesPerRequest: 1,
  });

  constructor() {
    logConnection(this.redis, 'rate limit');
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    // already counted by the engine which received it from the user
    if (isFromOtherEngine(req.headers)) return true;

    const second = Math.floor(Date.now() / 1000);
    const action = req.method === 'DELETE' ? 'cancels' : 'orders';
    const key = `rate:${action}:${req.user.userId}:${second}`;
    let count: number;
    try {
      count = (await this.redis.eval(COUNT_SCRIPT, 1, key)) as number;
    } catch {
      // without the counter the limit cannot be checked: refuse, "try again"
      throw new ServiceUnavailableException('Біржа зараз недоступна, спробуйте ще');
    }
    if (count > this.limit) {
      context.switchToHttp().getResponse().setHeader('Retry-After', '1');
      throw new HttpException('Забагато запитів, спробуйте за секунду', HttpStatus.TOO_MANY_REQUESTS);
    }
    return true;
  }

  onApplicationShutdown() {
    this.redis.disconnect();
  }
}
