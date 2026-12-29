import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The tables as they were before migrations, when TypeORM made them itself.
 * "if not exists": in an older database they are here already, with data, and
 * nothing happens to them. The names of keys and indexes are the ones TypeORM
 * gives, so both kinds of database are the same.
 */
export class InitialTables1798540000000 implements MigrationInterface {
  async up(db: QueryRunner): Promise<void> {
    // shared by the whole database, so not in the schema of one user of it
    await db.query('create extension if not exists "uuid-ossp" schema public');
    await db.query(`
      create table if not exists wallets (
        "userId" varchar not null,
        asset varchar not null,
        balance numeric(38,10) not null default '0',
        constraint "PK_5d0c1953a4fff9191a6eda461c1" primary key ("userId", asset)
      )
    `);
    await db.query(`
      create table if not exists ledger_entries (
        id uuid not null default uuid_generate_v4(),
        "tradeId" uuid not null,
        "userId" varchar not null,
        asset varchar not null,
        amount numeric(38,10) not null,
        constraint "PK_6efcb84411d3f08b08450ae75d5" primary key (id),
        constraint "UQ_484d89d503b32df604b36eec214" unique ("tradeId", "userId", asset)
      )
    `);
    await db.query(`
      create table if not exists settled_trades (
        "tradeId" uuid not null,
        instrument varchar not null,
        "buyerId" varchar not null,
        "sellerId" varchar not null,
        price numeric(18,2) not null,
        quantity numeric(18,8) not null,
        "executedAt" timestamptz not null,
        "settledAt" timestamptz not null default now(),
        constraint "PK_cd4d9e7ad4669cf6b67d77999b9" primary key ("tradeId")
      )
    `);
    await db.query(`
      create index if not exists "IDX_6c70d1c965d029dcd2af34025d" on ledger_entries ("userId");
      create index if not exists "IDX_2b1e7ae6e36431e3f8630341ea" on settled_trades ("executedAt")
    `);
  }

  async down(): Promise<void> {
    throw new Error('Not possible: it would delete all tables with their data');
  }
}
