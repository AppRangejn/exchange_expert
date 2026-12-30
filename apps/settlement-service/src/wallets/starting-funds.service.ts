import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { CASH } from '../database/entities/wallet.entity';
import { move } from './move';

// what every user starts with: money to buy and something to sell
export const STARTING_FUNDS: [asset: string, quantity: string][] = [
  [CASH, '1000000'],
  ['AAPL', '1000'],
  ['TSLA', '1000'],
  ['BTC', '10'],
];

// The other side of the gift, so the ledger still sums to zero. A user id is a
// uuid, so this name belongs to nobody
export const BANK = '$BANK';

/**
 * Gives the starting funds once, when a user opens the wallet or before the
 * first trade is settled. Not at registration: that happens in the engine, and a
 * message from there could get lost.
 */
@Injectable()
export class StartingFundsService {
  constructor(private readonly dataSource: DataSource) {}

  async giveOnce(...userIds: string[]): Promise<void> {
    // nearly always everybody has them, then this one read is all
    const rows: { userId: string }[] = await this.dataSource.query(
      'select "userId" from starting_funds where "userId" = any($1)',
      [userIds],
    );
    const ready = new Set(rows.map((row) => row.userId));
    for (const userId of new Set(userIds)) {
      if (!ready.has(userId)) await this.give(userId);
    }
  }

  private give(userId: string): Promise<void> {
    return this.dataSource.transaction(async (manager) => {
      const id = randomUUID();
      // a parallel request for the same user waits here until we commit, and
      // then inserts nothing
      const inserted = await manager.query(
        `insert into starting_funds ("userId", id) values ($1, $2)
         on conflict ("userId") do nothing returning id`,
        [userId, id],
      );
      if (inserted.length === 0) return;
      for (const [asset, quantity] of STARTING_FUNDS) {
        await move(manager, id, BANK, asset, [quantity, '1'], -1);
        await move(manager, id, userId, asset, [quantity, '1'], 1);
      }
    });
  }
}
