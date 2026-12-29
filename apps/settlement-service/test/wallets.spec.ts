import { ExecutionContext } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { mkdtempSync, writeFileSync } from 'fs';
import Redis from 'ioredis';
import { tmpdir } from 'os';
import { join } from 'path';
import { TRADE_INSTRUMENTS, WALLET_CHANNEL, tradeStream } from '../src/trades/queue-names';
import { TradeConsumerService } from '../src/trades/trade-consumer.service';
import { TradesService } from '../src/trades/trades.service';
import { InternalSecretGuard, SECRET_HEADER } from '../src/wallets/internal-secret.guard';

const request = (secret?: string) =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ headers: { [SECRET_HEADER]: secret } }) }),
  }) as unknown as ExecutionContext;

describe('wallet access', () => {
  const right = 'a'.repeat(64);
  // as if the secret was in the file which Docker gives
  const guardWith = (secret: string) => {
    const file = join(mkdtempSync(join(tmpdir(), 'wallet-')), 'wallet-secret');
    writeFileSync(file, secret);
    process.env.WALLET_SECRET_FILE = file;
    return new InternalSecretGuard();
  };
  afterEach(() => delete process.env.WALLET_SECRET_FILE);

  it('lets in only who knows the secret', () => {
    const guard = guardWith(`${right}\n`);

    expect(guard.canActivate(request(right))).toBe(true);
    expect(() => guard.canActivate(request('b'.repeat(64)))).toThrow();
    expect(() => guard.canActivate(request('change-me-wallet'))).toThrow();
    expect(() => guard.canActivate(request(''))).toThrow();
    expect(() => guard.canActivate(request())).toThrow();
  });

  it('does not start with no secret or with a weak one', () => {
    expect(() => new InternalSecretGuard()).toThrow('WALLET_SECRET_FILE is not set');
    expect(() => guardWith('')).toThrow('at least 32 characters');
    expect(() => guardWith('change-me-wallet')).toThrow('at least 32 characters');
  });
});

// needs a real Redis
describe('balance signal', () => {
  const redis = new Redis({ port: Number(process.env.REDIS_PORT ?? 6379) });
  const listener = redis.duplicate();
  const instrument = `T${randomUUID().slice(0, 8).toUpperCase()}`;
  // false = the trade was settled before
  const consumer = new TradeConsumerService({ settle: async () => false } as unknown as TradesService);

  afterAll(async () => {
    await redis.del(tradeStream(instrument));
    await redis.srem(TRADE_INSTRUMENTS, instrument);
    await consumer.onModuleDestroy();
    redis.disconnect();
    listener.disconnect();
  });

  it('names the buyer and the seller, also for a repeated trade', async () => {
    const [buyerId, sellerId] = [randomUUID(), randomUUID()];
    const messages: string[] = [];
    listener.on('message', (_, message) => messages.push(message));
    await listener.subscribe(WALLET_CHANNEL);

    await redis.sadd(TRADE_INSTRUMENTS, instrument);
    await redis.xadd(
      tradeStream(instrument),
      '*',
      'trade',
      JSON.stringify({
        tradeId: randomUUID(),
        instrument,
        buyOrderId: randomUUID(),
        sellOrderId: randomUUID(),
        buyerId,
        sellerId,
        price: '1.00',
        quantity: '1.00000000',
        executedAt: new Date().toISOString(),
      }),
    );
    await consumer.consume();
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(messages.map((m) => JSON.parse(m))).toContainEqual({ userIds: [buyerId, sellerId] });
  });
});
