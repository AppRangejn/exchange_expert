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
      create table if not exists users (
        id uuid not null default uuid_generate_v4(),
        email varchar not null,
        "passwordHash" varchar not null,
        "refreshTokenHash" varchar,
        constraint "PK_a3ffb1c0c8416b9fc6f907b7433" primary key (id),
        constraint "UQ_97672ac88f789774dd47f7c8be3" unique (email)
      )
    `);
    await db.query(`
      create table if not exists orders (
        id uuid not null default uuid_generate_v4(),
        "ownerId" varchar not null,
        instrument varchar not null,
        side varchar not null,
        price numeric(18,2) not null,
        quantity numeric(18,8) not null,
        "remainingQuantity" numeric(18,8) not null,
        status varchar not null default 'open',
        "createdAt" timestamptz not null,
        constraint "PK_710e2d4957aa5878dfe94e4ac2f" primary key (id)
      )
    `);
    await db.query(`
      create table if not exists instrument_owners (
        instrument varchar not null,
        epoch int not null,
        constraint "PK_0f99ce4634ce5139d0c3ff5a1ab" primary key (instrument)
      )
    `);
    await db.query(`
      create table if not exists trades (
        id uuid not null,
        instrument varchar not null,
        "buyOrderId" varchar not null,
        "sellOrderId" varchar not null,
        "buyerId" varchar not null,
        "sellerId" varchar not null,
        price numeric(18,2) not null,
        quantity numeric(18,8) not null,
        "executedAt" timestamptz not null,
        "traceId" varchar,
        "publishedAt" timestamptz,
        constraint "PK_c6d7c36a837411ba5194dc58595" primary key (id)
      )
    `);
    await db.query(`
      create index if not exists "IDX_d12aa8baeb97945415d71e2ecb" on orders (instrument, status);
      create index if not exists "IDX_a0bafa04c5fdcf7d62e4f8d047" on orders ("ownerId", status);
      create index if not exists "IDX_a40c2d2a737cf7155ebb74078d" on orders ("ownerId", "createdAt");
      create index if not exists "IDX_5bbdc182ebf9d72fd17a61335f" on trades (instrument, "executedAt");
      create index if not exists "IDX_2ba17414ae417f5de552dbda7e" on trades ("buyerId");
      create index if not exists "IDX_1a2e1728062a599dccd597232e" on trades ("sellerId");
      create index if not exists "IDX_148e16470a9e00e2989a23f2df" on trades ("executedAt");
      create index if not exists "IDX_d9a46955ec6c6ab10337b1f89e" on trades ("publishedAt")
    `);
  }

  async down(): Promise<void> {
    throw new Error('Not possible: it would delete all tables with their data');
  }
}
