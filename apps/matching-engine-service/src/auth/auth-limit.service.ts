import {
  HttpException,
  HttpStatus,
  Injectable,
  OnApplicationShutdown,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { positiveInt } from '../config/env';
import { createRedis, REFUSE_SOON } from '../redis/create-redis';

const MINUTE = 60;
const HOUR = 60 * MINUTE;

interface Counter {
  key: string;
  limit: number;
  seconds: number; // it starts over this long after the first attempt
}

// Lua runs as one step, so a hundred requests at once cannot all see "4 of 5".
// If one counter is full, returns the seconds left and adds to none of them
const TAKE_SCRIPT = `
local wait = 0
for i, key in ipairs(KEYS) do
  if tonumber(redis.call('get', key) or '0') >= tonumber(ARGV[i * 2 - 1]) then
    wait = math.max(wait, redis.call('ttl', key), 1)
  end
end
if wait > 0 then return wait end
for i, key in ipairs(KEYS) do
  if redis.call('incr', key) == 1 then redis.call('expire', key, ARGV[i * 2]) end
end
return 0`;

// an expired counter must not come back as -1 without a lifetime
const GIVE_BACK_SCRIPT = `
for _, key in ipairs(KEYS) do
  if tonumber(redis.call('get', key) or '0') > 0 then redis.call('decr', key) end
end`;

/**
 * How many wrong passwords, logins and new accounts are allowed. The counters are in
 * Redis, so both engines share them. An attempt is counted before the password
 * is checked and given back if it was not a wrong one.
 */
@Injectable()
export class AuthLimitService implements OnApplicationShutdown {
  private readonly perAccountAndAddress = positiveInt('LOGIN_ATTEMPTS', 5);
  private readonly perAccount = positiveInt('LOGIN_ATTEMPTS_PER_ACCOUNT', 30);
  private readonly perAddress = positiveInt('LOGIN_ATTEMPTS_PER_ADDRESS', 30);
  private readonly logins = positiveInt('LOGINS_PER_ACCOUNT', 30);
  private readonly newAccounts = positiveInt('REGISTRATIONS_PER_ADDRESS', 20);
  private readonly redis = createRedis('auth limit', REFUSE_SOON);

  async login<T>(email: string, address: string, check: () => Promise<T>): Promise<T> {
    // Redis does not need to know who logs in. An unknown email is counted too:
    // otherwise the answer would show who is registered
    const account = createHash('sha256').update(email).digest('hex');
    const own = {
      key: `attempts:login:${account}:${address}`,
      limit: this.perAccountAndAddress,
      seconds: 15 * MINUTE,
    };
    const shared = [
      // guessing from many computers
      { key: `attempts:account:${account}`, limit: this.perAccount, seconds: HOUR },
      // one common password tried on many accounts
      { key: `attempts:address:${address}`, limit: this.perAddress, seconds: 15 * MINUTE },
    ];

    // The right password too: every login costs 60 ms of the processor and a row
    // in "sessions", so one account could keep an engine busy
    const opened = {
      key: `attempts:opened:${account}:${address}`,
      limit: this.logins,
      seconds: 15 * MINUTE,
    };

    await this.take([own, opened, ...shared]);
    let result: T;
    try {
      result = await check();
    } catch (err) {
      // the database is down: not a wrong password
      await this.giveBack(isWrongPassword(err) ? [opened] : [own, opened, ...shared]);
      throw err;
    }
    // Whoever knows the password may forget the earlier mistakes, but only in
    // the own counter: an attacker must not reset the shared ones
    await this.giveBack(shared);
    await this.redis.del(own.key).catch(() => undefined);
    return result;
  }

  // every attempt counts, also with a taken email: the answer 409 shows who is
  // registered
  async register<T>(address: string, create: () => Promise<T>): Promise<T> {
    await this.take([
      { key: `attempts:register:${address}`, limit: this.newAccounts, seconds: HOUR },
    ]);
    return create();
  }

  private async take(counters: Counter[]): Promise<void> {
    let wait: number;
    try {
      wait = (await this.redis.eval(
        TAKE_SCRIPT,
        counters.length,
        ...counters.map(({ key }) => key),
        ...counters.flatMap(({ limit, seconds }) => [limit, seconds]),
      )) as number;
    } catch {
      // without the counters anybody could guess passwords: refuse, "try again"
      throw new ServiceUnavailableException('Біржа зараз недоступна, спробуйте ще');
    }
    if (wait > 0) throw new TooManyAttemptsException(wait);
  }

  // a failure here only means that the attempt stays counted until it expires
  private async giveBack(counters: Counter[]): Promise<void> {
    await this.redis
      .eval(GIVE_BACK_SCRIPT, counters.length, ...counters.map(({ key }) => key))
      .catch(() => undefined);
  }

  onApplicationShutdown() {
    this.redis.disconnect();
  }
}

const isWrongPassword = (err: unknown) =>
  err instanceof HttpException && err.getStatus() === HttpStatus.UNAUTHORIZED;

export class TooManyAttemptsException extends HttpException {
  constructor(readonly seconds: number) {
    super(
      `Забагато спроб, спробуйте за ${Math.ceil(seconds / MINUTE)} хв`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
