// Tests use their own Redis database. The running stack keeps its queues in
// database 0, and a test consumer would acknowledge real trades there
import type { RedisOptions } from 'ioredis';

jest.mock('ioredis', () => {
  const Real = jest.requireActual<typeof import('ioredis')>('ioredis').default;
  class TestRedis extends Real {
    constructor(options: RedisOptions = {}) {
      super({ ...options, db: 15 });
    }
  }
  return { __esModule: true, default: TestRedis };
});
