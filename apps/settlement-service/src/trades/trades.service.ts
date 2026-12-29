import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { SettleTradeDto } from './dto/settle-trade.dto';
import { CASH } from '../database/entities/wallet.entity';

@Injectable()
export class TradesService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Moves money and instrument between two wallets, exactly once per trade.
   * Returns false if this trade was settled before.
   */
  settle(trade: SettleTradeDto): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      // if the id is already there nothing is inserted; a parallel copy of the
      // same event waits here until we commit
      const inserted = await manager.query(
        `insert into settled_trades
           ("tradeId", instrument, "buyerId", "sellerId", price, quantity, "executedAt")
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict ("tradeId") do nothing
         returning "tradeId"`,
        [
          trade.tradeId,
          trade.instrument,
          trade.buyerId,
          trade.sellerId,
          trade.price,
          trade.quantity,
          trade.executedAt,
        ],
      );
      if (inserted.length === 0) return false;

      // [user, asset, sign]: the buyer pays and receives, the seller the opposite
      const moves: [string, string, 1 | -1][] = [
        [trade.buyerId, CASH, -1],
        [trade.buyerId, trade.instrument, 1],
        [trade.sellerId, CASH, 1],
        [trade.sellerId, trade.instrument, -1],
      ];
      // same order in every transaction, so two trades cannot deadlock
      moves.sort((a, b) => `${a[0]}${a[1]}`.localeCompare(`${b[0]}${b[1]}`));
      for (const [userId, asset, sign] of moves) {
        await this.move(manager, trade, userId, asset, sign);
      }
      return true;
    });
  }

  // the database does the arithmetic: exact decimals, no float rounding
  private async move(
    manager: EntityManager,
    trade: SettleTradeDto,
    userId: string,
    asset: string,
    sign: 1 | -1,
  ): Promise<void> {
    // money is price * quantity, an instrument is just the quantity
    const value = asset === CASH ? [trade.quantity, trade.price] : [trade.quantity, '1'];
    await manager.query(
      `with entry as (
         insert into ledger_entries ("tradeId", "userId", asset, amount)
         values ($1, $2, $3, $4::numeric * $5::numeric * $6::int)
         returning amount
       )
       insert into wallets ("userId", asset, balance)
       select $2, $3, amount from entry
       on conflict ("userId", asset) do update set balance = wallets.balance + excluded.balance`,
      [trade.tradeId, userId, asset, ...value, sign],
    );
  }
}
