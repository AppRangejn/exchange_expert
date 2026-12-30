import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { SettleTradeDto } from './dto/settle-trade.dto';
import { CASH } from '../database/entities/wallet.entity';
import { move } from '../wallets/move';
import { StartingFundsService } from '../wallets/starting-funds.service';

@Injectable()
export class TradesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly startingFunds: StartingFundsService,
  ) {}

  /**
   * Moves money and instrument between two wallets, exactly once per trade.
   * Returns false if this trade was settled before.
   */
  async settle(trade: SettleTradeDto): Promise<boolean> {
    await this.startingFunds.giveOnce(trade.buyerId, trade.sellerId);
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
        // money is price * quantity, an instrument is just the quantity
        const price = asset === CASH ? trade.price : '1';
        await move(manager, trade.tradeId, userId, asset, [trade.quantity, price], sign);
      }
      return true;
    });
  }
}
