import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { RECONCILIATION_MS } from '../database/database-limits';
import { CASH } from '../database/entities/wallet.entity';

interface Totals {
  trades: number;
  tradedValue: string; // sum of price * quantity
  cashMoved: string; // money taken from buyers, according to the ledger
}

export interface Reconciliation extends Totals {
  ok: boolean;
  unbalancedAssets: string[]; // ledger does not sum to zero
  wrongWallets: number; // balance differs from the ledger history
  missingTrades: number; // made by the engine, but never settled
  unmatchedTrades: number; // settled, but the engine has no such trade
}

// a younger trade may still be on its way through the queue
const SETTLE_WITHIN_MS = 60_000;

/**
 * Checks that trades and money agree. The check is heavy and needs no login, so
 * only one runs at a time, or settlement and the wallets wait for the database.
 */
@Injectable()
export class ReconciliationService {
  private running: { period: string; result: Promise<Reconciliation> } | null = null;

  constructor(private readonly dataSource: DataSource) {}

  // No dates = the whole history. The same period asked again while it is being
  // checked gets the same result, another one is refused
  async check(from?: Date, to?: Date): Promise<Reconciliation> {
    const period = `${from?.getTime()}|${to?.getTime()}`;
    if (this.running) {
      if (this.running.period === period) return this.running.result;
      throw new ServiceUnavailableException('Another check is running, try again');
    }
    const result = this.compare(from ?? new Date(0), to ?? new Date()).finally(
      () => (this.running = null),
    );
    this.running = { period, result };
    return result;
  }

  private compare(from: Date, to: Date): Promise<Reconciliation> {
    // one snapshot for all queries, trades settled meanwhile do not disturb them
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      // more than usual, and only for this transaction
      await manager.query(`set local statement_timeout = ${RECONCILIATION_MS}`);
      await this.checkEngineStarted(manager);
      const totals = await this.totals(manager, from, to);
      const unbalancedAssets = await this.unbalancedAssets(manager);
      const wrongWallets = await this.wrongWallets(manager);
      const missingTrades = await this.missingTrades(manager, from, to);
      const unmatchedTrades = await this.unmatchedTrades(manager, from, to);
      return {
        ok:
          totals.tradedValue === totals.cashMoved &&
          unbalancedAssets.length === 0 &&
          wrongWallets === 0 &&
          missingTrades === 0 &&
          unmatchedTrades === 0,
        ...totals,
        unbalancedAssets,
        wrongWallets,
        missingTrades,
        unmatchedTrades,
      };
    });
  }

  // On the very first start settlement can be ready before the engine has made its
  // tables, and there is nothing to compare with yet
  private async checkEngineStarted(manager: EntityManager): Promise<void> {
    const [{ ready }] = await manager.query(`select to_regclass('trades') is not null as ready`);
    if (!ready) throw new ServiceUnavailableException('The engine is still starting, try again');
  }

  private async totals(manager: EntityManager, from: Date, to: Date): Promise<Totals> {
    const [totals] = await manager.query(
      `select count(*)::int as trades,
              coalesce(sum(price * quantity), 0)::numeric(38,10)::text as "tradedValue",
              coalesce(sum((select -sum(amount) from ledger_entries l
                            where l."tradeId" = t."tradeId" and l.asset = $3 and l.amount < 0)),
                       0)::numeric(38,10)::text as "cashMoved"
       from settled_trades t where "executedAt" >= $1 and "executedAt" < $2`,
      [from, to, CASH],
    );
    return totals;
  }

  private async unbalancedAssets(manager: EntityManager): Promise<string[]> {
    const rows: { asset: string }[] = await manager.query(
      'select asset from ledger_entries group by asset having sum(amount) <> 0',
    );
    return rows.map((row) => row.asset);
  }

  private async wrongWallets(manager: EntityManager): Promise<number> {
    const [{ count }] = await manager.query(
      `select count(*)::int as count
       from wallets w
       full join (select "userId", asset, sum(amount) as total
                  from ledger_entries group by "userId", asset) l
         using ("userId", asset)
       where w.balance is distinct from l.total`,
    );
    return count;
  }

  // the checks above see only what settlement wrote itself, a lost trade is
  // visible only in the table of the engine (both use one database)
  private async missingTrades(manager: EntityManager, from: Date, to: Date): Promise<number> {
    const [{ count }] = await manager.query(
      `select count(*)::int as count
       from trades t
       where t."executedAt" >= $1 and t."executedAt" < least($2::timestamptz, $3::timestamptz)
         and not exists (select 1 from settled_trades s where s."tradeId" = t.id)`,
      [from, to, new Date(Date.now() - SETTLE_WITHIN_MS)],
    );
    return count;
  }

  // the other way round: money moved for a trade which the engine does not have,
  // or has with other numbers or other people. No waiting time here: the engine
  // saves a trade before it sends it to the queue
  private async unmatchedTrades(manager: EntityManager, from: Date, to: Date): Promise<number> {
    const [{ count }] = await manager.query(
      `select count(*)::int as count
       from settled_trades s
       where s."executedAt" >= $1 and s."executedAt" < $2
         and not exists (
           select 1 from trades t
           where t.id = s."tradeId" and t.instrument = s.instrument
             and t."buyerId" = s."buyerId" and t."sellerId" = s."sellerId"
             and t.price = s.price and t.quantity = s.quantity)`,
      [from, to],
    );
    return count;
  }
}
