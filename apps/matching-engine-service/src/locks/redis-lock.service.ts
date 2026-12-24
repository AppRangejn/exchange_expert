import {
  Injectable,
  OnApplicationShutdown,
  ServiceUnavailableException,
} from '@nestjs/common';
import Redis from 'ioredis';
import { logConnection } from '../logging/redis-log';

// Lua scripts run inside Redis as one step: nobody can slip in
// between "is it mine?" and "change it"
const RENEW_SCRIPT = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('pexpire', KEYS[1], ARGV[2])
end
return 0`;

const RELEASE_SCRIPT = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1])
end
return 0`;

/**
 * A distributed "who owns this instrument" lock kept in Redis.
 *
 * Used by InstrumentOwnershipService.
 */
@Injectable()
export class RedisLockService implements OnApplicationShutdown {
  private client: Redis;
  // the connection was lost and is not back yet
  private down = false;

  constructor() {
    this.client = new Redis({
      host: process.env.REDIS_HOST ?? 'localhost',
      port: Number(process.env.REDIS_PORT ?? 6379),
    });
    logConnection(this.client, 'locks');
    this.client.on('close', () => (this.down = true));
    this.client.on('ready', () => (this.down = false));
  }

  // the key expires after ttlMs, so a dead owner cannot hold it forever
  async acquire(key: string, ownerId: string, ttlMs: number): Promise<boolean> {
    // answer at once: a command would wait for the connection for many seconds.
    // No timeout on the client itself: one slow renewal would drop instruments
    if (this.down) {
      throw new ServiceUnavailableException('Біржа зараз недоступна, спробуйте ще');
    }
    const result = await this.client.set(key, ownerId, 'PX', ttlMs, 'NX');
    return result === 'OK';
  }

  async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  // false means the key is not ours anymore
  async renew(key: string, ownerId: string, ttlMs: number): Promise<boolean> {
    const result = await this.client.eval(RENEW_SCRIPT, 1, key, ownerId, ttlMs);
    return result === 1;
  }

  async release(key: string, ownerId: string): Promise<void> {
    await this.client.eval(RELEASE_SCRIPT, 1, key, ownerId);
  }

  /**
   * Renews the key three times per TTL until the returned stop() is called.
   * onLost is called once if the key is taken, Redis fails, or no renewal
   * succeeds for a whole TTL (a request to Redis can hang without an error).
   */
  keepAlive(key: string, ownerId: string, ttlMs: number, onLost: () => void): () => void {
    let stopped = false;
    let deadline: NodeJS.Timeout;

    const stop = () => {
      stopped = true;
      clearInterval(timer);
      clearTimeout(deadline);
    };
    const lost = () => {
      if (stopped) return;
      stop();
      onLost();
    };
    const expectRenewalWithin = (ms: number) => {
      clearTimeout(deadline);
      deadline = setTimeout(lost, ms);
    };

    const timer = setInterval(async () => {
      const sentAt = Date.now();
      try {
        if (!(await this.renew(key, ownerId, ttlMs))) return lost();
        // count from the moment we asked, not from the moment Redis answered
        if (!stopped) expectRenewalWithin(sentAt + ttlMs - Date.now());
      } catch {
        lost();
      }
    }, Math.floor(ttlMs / 3));
    expectRenewalWithin(ttlMs);

    return stop;
  }

  async onApplicationShutdown() {
    // quit() waits for an answer, which never comes if Redis is down
    if (this.client.status === 'ready') {
      await this.client.quit();
    } else {
      this.client.disconnect();
    }
  }
}
