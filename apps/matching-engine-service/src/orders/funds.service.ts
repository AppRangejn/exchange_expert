import {
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EntityManager } from 'typeorm';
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
 * What the user can still spend of one asset ($2), counted from what is saved:
 *
 *   wallet - reserved by waiting orders +/- trades which are not settled yet
 *
 * There is no separate number for reserved funds, so nothing can get out of
 * step: a cancelled order stops reserving by itself. It is one statement, so it
 * sees one moment: a trade is counted either as not settled or in the wallet.
 */
const AVAILABLE = `
  with unsettled as (
    select case when $2 = '${CASH}' then -price * quantity else quantity end as amount
    from trades t
    where "buyerId" = $1 and not settled and $2 in ('${CASH}', instrument)
      and not exists (select 1 from settled_trades s where s."tradeId" = t.id)
    union all
    select case when $2 = '${CASH}' then price * quantity else -quantity end
    from trades t
    where "sellerId" = $1 and not settled and $2 in ('${CASH}', instrument)
      and not exists (select 1 from settled_trades s where s."tradeId" = t.id)
  ), reserved as (
    select case when side = 'buy' then price * "remainingQuantity" else "remainingQuantity" end as amount
    from orders
    where "ownerId" = $1 and status in ('open', 'partially_filled')
      and $2 = case when side = 'buy' then '${CASH}' else instrument end
  ), total as (
    select coalesce((select balance from wallets where "userId" = $1 and asset = $2), 0)
         - coalesce((select sum(amount) from reserved), 0)
         + coalesce((select sum(amount) from unsettled), 0) as available
  )
  select exists (select 1 from starting_funds where "userId" = $1) as started,
         available >= $3::numeric * $4::numeric as enough,
         trim_scale(greatest(available, 0))::text as available
  from total`;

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

  constructor(private readonly wallet: WalletService) {}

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
      [answer] = await db.query(AVAILABLE, [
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
      await this.wallet.balances(userId); // settlement gives them on the first look
      return work();
    }
  }
}
