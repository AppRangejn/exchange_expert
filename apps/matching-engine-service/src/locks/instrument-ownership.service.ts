import {
  GatewayTimeoutException,
  HttpException,
  Injectable,
  Logger,
  OnModuleDestroy,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { InstrumentOwner } from '../database/entities/instrument-owner.entity';
import { Order } from '../database/entities/order.entity';
import { TradeRecord } from '../database/entities/trade.entity';
import { NotOwnerException } from './not-owner.exception';
import { RedisLockService } from './redis-lock.service';
import { SwitchingException } from './switching.exception';
import { positiveInt } from '../config/env';

export type Takeover = (epoch: number) => Promise<void>;

interface Ownership {
  epoch: number;
  stop: () => void;
}

/**
 * "Only one instance works with an instrument".
 * Redis says who the owner is; the epoch in Postgres makes sure that an old
 * owner, which does not know yet that it lost the key, cannot write anything.
 */
@Injectable()
export class InstrumentOwnershipService implements OnModuleDestroy {
  private readonly logger = new Logger(InstrumentOwnershipService.name);
  private readonly owned = new Map<string, Ownership>();
  // takeovers which are not finished yet, a shutdown waits for them
  private readonly taking = new Set<Promise<void>>();
  private stopping = false;
  private readonly ttlMs = positiveInt('OWNER_TTL_MS', 10_000);
  // address other instances use to reach us + a part unique for this process
  private readonly id = `${
    process.env.INSTANCE_URL ?? `http://localhost:${process.env.PORT ?? 3001}`
  }|${randomUUID()}`;

  constructor(
    private readonly lock: RedisLockService,
    private readonly dataSource: DataSource,
  ) {}

  // Returns if the instrument is ours, throws NotOwnerException if it is not.
  // Must not run twice at once for one instrument (the caller queues it).
  async claim(instrument: string, onTakeover: Takeover): Promise<void> {
    // a key taken now would stay after we exit, and block others for the TTL
    if (this.stopping) throw new SwitchingException();
    if (this.owned.has(instrument)) return;

    const takeover = this.takeOver(instrument, onTakeover);
    this.taking.add(takeover);
    try {
      await takeover;
    } finally {
      this.taking.delete(takeover);
    }
  }

  private async takeOver(instrument: string, onTakeover: Takeover): Promise<void> {
    const key = this.key(instrument);
    if (!(await this.lock.acquire(key, this.id, this.ttlMs))) {
      const holder = await this.lock.get(key);
      if (!holder) throw new SwitchingException();
      throw new NotOwnerException(holder.split('|')[0]);
    }

    let lost = false;
    const stop = this.lock.keepAlive(key, this.id, this.ttlMs, () => {
      lost = true;
      this.owned.delete(instrument);
      this.logger.warn(`Lost ownership of ${instrument}`);
    });
    try {
      const epoch = await this.nextEpoch(instrument);
      await onTakeover(epoch);
      if (lost) throw new SwitchingException();
      if (this.stopping) throw new SwitchingException(); // the catch gives the key back
      this.owned.set(instrument, { epoch, stop });
      this.logger.log(`Took ownership of ${instrument}, epoch ${epoch}`);
    } catch (err) {
      stop();
      await this.lock.release(key, this.id);
      throw err;
    }
  }

  // Runs the write in a transaction, only if nobody took over after us.
  // numberTrades reserves numbers for new trades and returns the first one
  async write<T>(
    instrument: string,
    work: (
      orders: Repository<Order>,
      trades: Repository<TradeRecord>,
      numberTrades: (count: number) => Promise<number>,
      manager: EntityManager,
    ) => Promise<T>,
  ): Promise<T> {
    const mine = this.owned.get(instrument);
    if (!mine) throw new SwitchingException();

    try {
      return await this.dataSource.transaction(async (manager) => {
        // the row lock makes a new owner wait until we commit
        const row = await manager.getRepository(InstrumentOwner).findOne({
          where: { instrument },
          lock: { mode: 'pessimistic_write' },
        });
        if (row?.epoch !== mine.epoch) {
          throw new SwitchingException();
        }
        // The row is locked until the commit, so nobody else can take the same
        // numbers. If the transaction fails, they are free again: no gaps
        const numberTrades = async (count: number) => {
          const first = row.lastTrade + 1;
          row.lastTrade += count;
          await manager
            .getRepository(InstrumentOwner)
            .update({ instrument }, { lastTrade: row.lastTrade });
          return first;
        };
        return work(
          manager.getRepository(Order),
          manager.getRepository(TradeRecord),
          numberTrades,
          manager,
        );
      });
    } catch (err) {
      // the work itself refused (not enough money): nothing was saved, we are
      // still the owner and the book in memory is right
      if (err instanceof HttpException && !(err instanceof SwitchingException)) throw err;

      // we do not know what reached the db: give the instrument up,
      // the next claim loads the book from the db again
      mine.stop();
      this.owned.delete(instrument);
      await this.lock.release(this.key(instrument), this.id).catch(() => undefined);
      if (err instanceof SwitchingException) throw err; // nothing was saved

      // the db could save everything and lose the connection before the answer:
      // "error" would make the user send the same order twice
      this.logger.error(`Write for ${instrument} is not confirmed: ${(err as Error).message}`);
      throw new GatewayTimeoutException('Сервер не відповів, перевірте свої заявки');
    }
  }

  ownedInstruments(): string[] {
    return [...this.owned.keys()].sort();
  }

  // on normal shutdown give the keys back, so nobody waits for the TTL
  async onModuleDestroy() {
    this.stopping = true;
    await Promise.allSettled([...this.taking]);
    for (const [instrument, { stop }] of this.owned) {
      stop();
      await this.lock.release(this.key(instrument), this.id).catch(() => undefined);
    }
    this.owned.clear();
  }

  private key(instrument: string) {
    return `owner:${instrument}`;
  }

  private nextEpoch(instrument: string): Promise<number> {
    return this.dataSource.transaction(async (manager) => {
      const owners = manager.getRepository(InstrumentOwner);
      await owners.createQueryBuilder().insert().values({ instrument, epoch: 0 }).orIgnore().execute();
      const row = await owners.findOneOrFail({
        where: { instrument },
        lock: { mode: 'pessimistic_write' },
      });
      row.epoch += 1;
      await owners.save(row);
      return row.epoch;
    });
  }
}
