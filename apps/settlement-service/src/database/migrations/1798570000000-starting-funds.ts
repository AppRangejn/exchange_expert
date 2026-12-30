import { MigrationInterface, QueryRunner } from 'typeorm';

// Only the table. The funds themselves are given by StartingFundsService when a
// user is seen for the first time, also to users who registered before
export class StartingFunds1798570000000 implements MigrationInterface {
  async up(db: QueryRunner): Promise<void> {
    await db.query(`
      create table starting_funds (
        "userId" varchar not null,
        id uuid not null,
        "givenAt" timestamptz not null default now(),
        constraint "PK_07baddbd5efa253c29549873529" primary key ("userId")
      )
    `);
  }

  async down(db: QueryRunner): Promise<void> {
    // the money stays in the wallets, and the next "up" would give it again
    const [{ count }] = await db.query('select count(*)::int as count from starting_funds');
    if (count > 0) throw new Error('Not possible: users have got their starting funds');
    await db.query('drop table starting_funds');
  }
}
