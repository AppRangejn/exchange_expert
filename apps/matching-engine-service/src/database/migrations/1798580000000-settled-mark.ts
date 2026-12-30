import { MigrationInterface, QueryRunner } from 'typeorm';

// The mark "settled" on trades. Old trades get it from SettledMarkerService.
// The indexes hold only trades without it, so they stay small
export class SettledMark1798580000000 implements MigrationInterface {
  async up(db: QueryRunner): Promise<void> {
    await db.query('alter table trades add column settled boolean not null default false');
    await db.query(
      'create index "IDX_trades_unsettled_buyer" on trades ("buyerId") where not settled',
    );
    await db.query(
      'create index "IDX_trades_unsettled_seller" on trades ("sellerId") where not settled',
    );
  }

  async down(db: QueryRunner): Promise<void> {
    await db.query('alter table trades drop column settled'); // its indexes go with it
  }
}
