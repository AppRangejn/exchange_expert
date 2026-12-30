import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  OnApplicationShutdown,
  ServiceUnavailableException,
} from '@nestjs/common';
import type Redis from 'ioredis';
import { isFromOtherEngine } from '../forwarding/owner-forwarder';
import { createRedis } from '../redis/create-redis';
import { positiveInt } from '../config/env';

// add 1 and set the lifetime of a new counter as one step
const COUNT_SCRIPT = `
local n = redis.call('incr', KEYS[1])
if n == 1 then redis.call('expire', KEYS[1], 2) end
return n`;

// how many times the user has done this in the current second, this one included
export async function countThisSecond(redis: Redis, action: string, userId: string) {
  const second = Math.floor(Date.now() / 1000);
  const key = `rate:${action}:${userId}:${second}`;
  return (await redis.eval(COUNT_SCRIPT, 1, key)) as number;
}

export function tooManyRequests(context: ExecutionContext): HttpException {
  context.switchToHttp().getResponse().setHeader('Retry-After', '1');
  return new HttpException('Забагато запитів, спробуйте за секунду', HttpStatus.TOO_MANY_REQUESTS);
}

/**
 * At most ORDER_RATE_LIMIT new orders and ORDER_RATE_LIMIT cancels per second
 * for one user, counted apart: whoever has just sent orders can still cancel
 * them. The counters are in Redis, so both engines share them. Must run after
 * JwtAuthGuard.
 */
@Injectable()
export class OrderRateLimitGuard implements CanActivate, OnApplicationShutdown {
  private readonly limit = positiveInt('ORDER_RATE_LIMIT', 10);
  private readonly redis = createRedis('rate limit', { maxRetriesPerRequest: 1 });

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    // already counted by the engine which received it from the user
    if (isFromOtherEngine(req.headers)) return true;

    const action = req.method === 'DELETE' ? 'cancels' : 'orders';
    let count: number;
    try {
      count = await countThisSecond(this.redis, action, req.user.userId);
    } catch {
      // without the counter the limit cannot be checked: refuse, "try again"
      throw new ServiceUnavailableException('Біржа зараз недоступна, спробуйте ще');
    }
    if (count > this.limit) throw tooManyRequests(context);
    return true;
  }

  onApplicationShutdown() {
    this.redis.disconnect();
  }
}
