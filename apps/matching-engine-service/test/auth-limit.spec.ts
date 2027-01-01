import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomInt, randomUUID } from 'crypto';
import Redis from 'ioredis';
import { AddressInfo } from 'net';
import { AuthController } from '../src/auth/auth.controller';
import { AuthLimitService } from '../src/auth/auth-limit.service';
import { AuthService } from '../src/auth/auth.service';
import { TRUSTED_PROXIES } from '../src/config/trusted-proxies';

// Two engines with real HTTP and a real Redis: docker compose up -d redis
const RIGHT = 'password123';
const newAddress = () => `203.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}`;
const newEmail = () => `${randomUUID()}@test.local`;

describe('limit of login attempts and new accounts', () => {
  const engines: NestExpressApplication[] = [];
  let redis: Redis;
  let checked: number; // passwords which reached the slow check
  let databaseDown: boolean;

  beforeAll(async () => {
    redis = new Redis({ port: Number(process.env.REDIS_PORT ?? 6379) });
    const auth = {
      login: async ({ password }: { password: string }) => {
        checked += 1;
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (databaseDown) throw new ServiceUnavailableException();
        if (password !== RIGHT) throw new UnauthorizedException('Невірний email або пароль');
        return { accessToken: 'a', refreshToken: 'r' };
      },
      register: async () => ({ accessToken: 'a', refreshToken: 'r' }),
    };
    for (let i = 0; i < 2; i += 1) {
      const module = await Test.createTestingModule({
        controllers: [AuthController],
        providers: [AuthLimitService, { provide: AuthService, useValue: auth }],
      }).compile();
      const app = module.createNestApplication<NestExpressApplication>({ logger: false });
      app.set('trust proxy', TRUSTED_PROXIES);
      await app.listen(0, '127.0.0.1');
      engines.push(app);
    }
  });
  beforeEach(() => {
    checked = 0;
    databaseDown = false;
  });
  afterAll(async () => {
    for (const app of engines) await app.close();
    await redis.quit();
  });

  function send(path: string, address: string, body: object, engine = 0) {
    const { port } = engines[engine].getHttpServer().address() as AddressInfo;
    return fetch(`http://127.0.0.1:${port}/auth/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': address },
      body: JSON.stringify(body),
    });
  }
  const login = (email: string, password: string, address: string, engine = 0) =>
    send('login', address, { email, password }, engine);
  // one after another, returns the statuses
  async function wrong(times: number, email: () => string, address: () => string) {
    const statuses: number[] = [];
    for (let i = 0; i < times; i += 1) {
      statuses.push((await login(email(), `wrong-${i}`, address(), i % 2)).status);
    }
    return statuses;
  }

  it('checks 5 wrong passwords, on both engines together', async () => {
    const [email, address] = [newEmail(), newAddress()];

    expect(await wrong(6, () => email, () => address)).toEqual([401, 401, 401, 401, 401, 429]);
    expect(checked).toBe(5);

    // the right one does not pass either, or the limit would not stop anybody
    const res = await login(email, RIGHT, address);
    expect(res.status).toBe(429);
    expect((await res.json()).message).toBe('Забагато спроб, спробуйте за 15 хв');
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(890);
    expect(Number(res.headers.get('retry-after'))).toBeLessThanOrEqual(900);

    // the same person from another place, and somebody else from this place
    expect((await login(email, RIGHT, newAddress())).status).toBe(201);
    expect((await login(newEmail(), RIGHT, address)).status).toBe(201);
  });

  it('checks only 5 of 100 sent at the same moment', async () => {
    const [email, address] = [newEmail(), newAddress()];
    const answers = await Promise.all(
      Array.from({ length: 100 }, (_, i) => login(email, `wrong-${i}`, address, i % 2)),
    );
    expect(answers.filter(({ status }) => status === 401)).toHaveLength(5);
    expect(answers.filter(({ status }) => status === 429)).toHaveLength(95);
    expect(checked).toBe(5);
  });

  it('forgets the mistakes after the right password', async () => {
    const [email, address] = [newEmail(), newAddress()];
    for (let round = 0; round < 3; round += 1) {
      expect(await wrong(4, () => email, () => address)).toEqual([401, 401, 401, 401]);
      expect((await login(email, RIGHT, address)).status).toBe(201);
    }
  });

  it('allows 30 logins with the right password, others are not affected', async () => {
    const [email, address] = [newEmail(), newAddress()];
    for (let i = 0; i < 30; i += 1) {
      // a wrong one in between is not a login
      if (i % 10 === 0) expect((await login(email, 'wrong', address)).status).toBe(401);
      expect((await login(email, RIGHT, address, i % 2)).status).toBe(201);
    }
    checked = 0;
    expect((await login(email, RIGHT, address)).status).toBe(429);
    expect(checked).toBe(0); // the slow check did not run
    expect((await login(email, RIGHT, newAddress())).status).toBe(201);
    expect((await login(newEmail(), RIGHT, address)).status).toBe(201);
  });

  it('stops guessing one account from many addresses', async () => {
    const email = newEmail();
    const statuses = await wrong(31, () => email, newAddress);
    expect(statuses.slice(0, 30).every((status) => status === 401)).toBe(true);
    expect(statuses[30]).toBe(429);
  });

  it('stops trying many accounts from one address, an own login does not help', async () => {
    const address = newAddress();
    await wrong(29, newEmail, () => address);
    expect((await login(newEmail(), RIGHT, address)).status).toBe(201);
    expect(await wrong(2, newEmail, () => address)).toEqual([401, 429]);
  });

  it('does not count an attempt when the database is down', async () => {
    const [email, address] = [newEmail(), newAddress()];
    databaseDown = true;
    for (let i = 0; i < 7; i += 1) expect((await login(email, RIGHT, address)).status).toBe(503);
    databaseDown = false;
    expect((await login(email, RIGHT, address)).status).toBe(201);
  });

  it('allows again when the time is over', async () => {
    const [email, address] = [newEmail(), newAddress()];
    await wrong(6, () => email, () => address);
    const [key] = await redis.keys(`attempts:login:*:${address}`);
    expect(key).not.toContain(email); // no emails in Redis
    await redis.pexpire(key, 1);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(await wrong(1, () => email, () => address)).toEqual([401]);
  });

  it('every counter disappears by itself', async () => {
    const [email, address] = [newEmail(), newAddress()];
    await wrong(1, () => email, () => address);
    await login(email, RIGHT, address);
    await send('register', address, { email, password: RIGHT });
    for (const key of await redis.keys(`attempts:*${address}`)) {
      expect(await redis.ttl(key)).toBeGreaterThan(0);
    }
  });

  it('allows 20 new accounts from one address in an hour', async () => {
    const address = newAddress();
    const register = async (from: string) =>
      (await send('register', from, { email: newEmail(), password: RIGHT })).status;
    const statuses: number[] = [];
    for (let i = 0; i < 21; i += 1) statuses.push(await register(address));

    expect(statuses.slice(0, 20).every((status) => status === 201)).toBe(true);
    expect(statuses[20]).toBe(429);
    expect(await register(newAddress())).toBe(201);
  });
});

describe('Redis is down', () => {
  it('refuses with 503 and does not check the password', async () => {
    const limit = new AuthLimitService();
    limit.onApplicationShutdown();
    const check = jest.fn();
    await expect(limit.login(newEmail(), newAddress(), check)).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(check).not.toHaveBeenCalled();
  });
});
