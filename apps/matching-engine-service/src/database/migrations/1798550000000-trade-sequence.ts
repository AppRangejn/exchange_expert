import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Gives every trade a number inside its instrument: 1, 2, 3... Time is not
 * enough: one order makes many trades in the same millisecond, and the clocks
 * of two engines can differ.
 */
export class TradeSequence1798550000000 implements MigrationInterface {
  async up(db: QueryRunner): Promise<void> {
    await db.query('alter table trades add column seq int');
    // Older trades with the same time get some fixed order: the real one was
    // never saved. They are settled already, so no balance depends on it
    await db.query(`
      update trades t set seq = n.seq
      from (select id, row_number() over (partition by instrument order by "executedAt", id) as seq
            from trades) n
      where n.id = t.id
    `);
    await db.query('alter table trades alter column seq set not null');
    // also finds the latest trades of an instrument, so the index by time can go
    await db.query(
      'alter table trades add constraint "UQ_trades_instrument_seq" unique (instrument, seq)',
    );
    await db.query('drop index "IDX_5bbdc182ebf9d72fd17a61335f"');

    await db.query('alter table instrument_owners add column "lastTrade" int not null default 0');
    await db.query(`
      insert into instrument_owners (instrument, epoch, "lastTrade")
      select instrument, 0, max(seq) from trades group by instrument
      on conflict (instrument) do update set "lastTrade" = excluded."lastTrade"
    `);
  }

  async down(db: QueryRunner): Promise<void> {
    await db.query('alter table instrument_owners drop column "lastTrade"');
    await db.query(
      'create index "IDX_5bbdc182ebf9d72fd17a61335f" on trades (instrument, "executedAt")',
    );
    await db.query('alter table trades drop column seq'); // its constraint goes with it
  }
}
