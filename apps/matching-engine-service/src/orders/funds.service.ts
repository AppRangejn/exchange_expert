import {
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { Order } from '../database/entities/order.entity';
import { WalletService } from '../wallet/wallet.service';

const CASH = '$CASH';
// the first half of the lock key, so it cannot meet the other advisory locks
const USER_LOCK = 7003;

// Settlement gives the starting funds when it sees a user for the first time
export class NoStartingFundsException extends ServiceUnavailableException {
  constructor() {
    super('Гаманець ще не готовий, спробуйте ще');
  }
}

/**
 * What the user $1 has of every asset, counted from what is saved:
 *
 *   available = wallet - reserved by waiting orders +/- trades not settled yet
 *
 * There is no separate number for reserved funds, so nothing can get out of
 * step: a cancelled order stops reserving by itself. It is one statement, so it
 * sees one moment: a trade is counted either as not settled or in the wallet.
 */
const FUNDS = `
  with unsettled as (
    select instrument, price * quantity as money, quantity, true as bought
    from trades t where "buyerId" = $1 and not settled
      and not exists (select 1 from settled_trades s where s."tradeId" = t.id)
    union all
    select instrument, price * quantity, quantity, false
    from trades t where "sellerId" = $1 and not settled
      and not exists (select 1 from settled_trades s where s."tradeId" = t.id)
  ), changes (asset, available, reserved) as (
    select asset, balance, 0 from wallets where "userId" = $1
    union all
    select '${CASH}', case when bought then -money else money end, 0 from unsettled
    union all
    select instrument, case when bought then quantity else -quantity end, 0 from unsettled
    union all
    select '${CASH}', -price * "remainingQuantity", price * "remainingQuantity" from orders
    where "ownerId" = $1 and side = 'buy' and status in ('open', 'partially_filled')
    union all
    select instrument, -"remainingQuantity", "remainingQuantity" from orders
    where "ownerId" = $1 and side = 'sell' and status in ('open', 'partially_filled')
  ), funds as (
    select asset, sum(available) as available, sum(reserved) as reserved from changes group by asset
  )`;

const LIST = `${FUNDS}
  select asset, trim_scale(available + reserved)::text as balance,
         trim_scale(available)::text as available, trim_scale(reserved)::text as reserved
  from funds order by asset`;

const CHECK = `${FUNDS}, one as (
    select coalesce((select available from funds where asset = $2), 0) as available
  )
  select exists (select 1 from starting_funds where "userId" = $1) as started,
         available >= $3::numeric * $4::numeric as enough,
         trim_scale(greatest(available, 0))::text as available
  from one`;

// amounts are texts: JavaScript numbers would round them
export interface Funds {
  asset: string; // "$CASH" is money
  balance: string; // available + reserved
  available: string;
  reserved: string; // by waiting orders
}

interface Answer {
  started: boolean;
  enough: boolean;
  available: string;
}

/**
 * Nobody can buy for more money or sell more than they have. Settlement keeps
 * the wallets, and its tables are in the same database.
 */
@Injectable()
export class FundsService {
  private readonly logger = new Logger(FundsService.name);

  constructor(
    private readonly wallet: WalletService,
    private readonly dataSource: DataSource,
  ) {}

  // for the wallet page, by the same rules as the check of an order
  list(userId: string): Promise<Funds[]> {
    return this.withStartingFunds(userId, async () => {
      const [{ started }] = await this.dataSource.query(
        'select exists (select 1 from starting_funds where "userId" = $1) as started',
        [userId],
      );
      if (!started) throw new NoStartingFundsException();
      return this.dataSource.query(LIST, [userId]);
    });
  }

  // Must run in the transaction which saves the order, before anything is saved
  async check(db: EntityManager, order: Order): Promise<void> {
    const isBuy = order.side === 'buy';
    const asset = isBuy ? CASH : order.instrument;
    let answer: Answer;
    try {
      // Orders for two instruments are saved in parallel, maybe by two engines.
      // Those of one user wait for each other here, until the commit
      await db.query('select pg_advisory_xact_lock($1, hashtext($2))', [USER_LOCK, order.ownerId]);
      // a buy order needs its own price, even if it will trade for less
      [answer] = await db.query(CHECK, [
        order.ownerId,
        asset,
        order.quantity,
        isBuy ? order.price : '1',
      ]);
    } catch (err) {
      // nothing is saved yet, so it is safe to try again
      this.logger.error(`Cannot check the funds: ${(err as Error).message}`);
      throw new ServiceUnavailableException('Біржа зараз недоступна, спробуйте ще');
    }
    if (!answer.started) throw new NoStartingFundsException();
    if (!answer.enough) {
      const what = isBuy ? 'коштів' : order.instrument;
      throw new ConflictException(`Недостатньо ${what}: доступно ${answer.available}`);
    }
  }

  // Runs the work, and once more if the user had no starting funds yet
  async withStartingFunds<T>(userId: string, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (err) {
      if (!(err instanceof NoStartingFundsException)) throw err;
      await this.wallet.open(userId);
      return work();
    }
  }
}
