import { randomUUID } from 'crypto';
import { RedisLockService } from '../src/locks/redis-lock.service';

// needs a real Redis: docker compose up -d redis
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('RedisLockService', () => {
  let lock: RedisLockService;
  let key: string;

  beforeAll(() => {
    lock = new RedisLockService();
  });
  afterAll(async () => {
    await lock.onApplicationShutdown();
  });
  beforeEach(() => {
    key = `test-lock:${randomUUID()}`;
  });

  it('gives the key to one owner only', async () => {
    expect(await lock.acquire(key, 'server-1', 1000)).toBe(true);
    expect(await lock.acquire(key, 'server-2', 1000)).toBe(false);
  });

  it('frees the key by itself when the owner dies', async () => {
    await lock.acquire(key, 'server-1', 200);
    await sleep(350);

    expect(await lock.acquire(key, 'server-2', 1000)).toBe(true);
  });

  it('cannot release or renew a key of another owner', async () => {
    await lock.acquire(key, 'server-1', 1000);

    expect(await lock.renew(key, 'server-2', 1000)).toBe(false);
    await lock.release(key, 'server-2');

    expect(await lock.acquire(key, 'server-2', 1000)).toBe(false);
  });

  it('keeps the key while the owner is alive', async () => {
    const onLost = jest.fn();
    await lock.acquire(key, 'server-1', 300);
    const stop = lock.keepAlive(key, 'server-1', 300, onLost);
    await sleep(800);
    stop();

    expect(await lock.acquire(key, 'server-2', 1000)).toBe(false);
    expect(onLost).not.toHaveBeenCalled();
  });

  it('tells the owner when the key is lost', async () => {
    const onLost = jest.fn();
    await lock.acquire(key, 'server-1', 300);
    const stop = lock.keepAlive(key, 'server-1', 300, onLost);
    await lock.release(key, 'server-1');
    await sleep(250);
    stop();

    expect(onLost).toHaveBeenCalledTimes(1);
  });
});
