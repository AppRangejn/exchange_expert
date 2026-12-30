import { EntityManager } from 'typeorm';

/**
 * One line in the ledger and the same change of the wallet. The amount is
 * quantity * price * sign, counted by the database: exact decimals, no float
 * rounding. "sourceId" says why: the id of a trade or of the starting funds.
 */
export async function move(
  manager: EntityManager,
  sourceId: string,
  userId: string,
  asset: string,
  [quantity, price]: [quantity: string, price: string],
  sign: 1 | -1,
): Promise<void> {
  await manager.query(
    `with entry as (
       insert into ledger_entries ("tradeId", "userId", asset, amount)
       values ($1, $2, $3, $4::numeric * $5::numeric * $6::int)
       returning amount
     )
     insert into wallets ("userId", asset, balance)
     select $2, $3, amount from entry
     on conflict ("userId", asset) do update set balance = wallets.balance + excluded.balance`,
    [sourceId, userId, asset, quantity, price, sign],
  );
}
