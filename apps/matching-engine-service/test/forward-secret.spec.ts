import { readFileSync } from 'fs';
import { join } from 'path';
import Redis from 'ioredis';
import { ForwardSecretService } from '../src/forwarding/forward-secret.service';
import { isFromOtherEngine } from '../src/forwarding/owner-forwarder';

// needs real Redis: docker compose up -d redis
describe('the secret between engines', () => {
  const redis = new Redis({ port: Number(process.env.REDIS_PORT ?? 6379) });
  const forwarded = (value: string) => isFromOtherEngine({ 'x-engine-forwarded': value });

  beforeEach(async () => {
    delete process.env.FORWARD_SECRET;
    await redis.del('forward-secret');
  });
  afterAll(async () => {
    await redis.del('forward-secret');
    redis.disconnect();
  });

  // a secret written in a public file lets any user skip the rate limit
  it('has no value in .env.example', () => {
    const example = readFileSync(join(__dirname, '..', '.env.example'), 'utf8');
    expect(example).not.toMatch(/^FORWARD_SECRET=/m);
  });

  it('is random and the same for both engines', async () => {
    await new ForwardSecretService().onModuleInit();
    const first = process.env.FORWARD_SECRET as string;

    delete process.env.FORWARD_SECRET; // the second engine starts
    await new ForwardSecretService().onModuleInit();

    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(process.env.FORWARD_SECRET).toBe(first);
    expect(forwarded(first)).toBe(true);
    expect(forwarded('change-me-forward')).toBe(false);
  });

  it('is taken from the settings if it is there', async () => {
    process.env.FORWARD_SECRET = 'my-own-secret';

    await new ForwardSecretService().onModuleInit();

    expect(process.env.FORWARD_SECRET).toBe('my-own-secret');
    expect(await redis.get('forward-secret')).toBeNull();
  });
});
