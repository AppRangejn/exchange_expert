import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A row for every login instead of one place in the user, where a login on a
 * phone replaced the one on a computer. Users who are logged in stay logged in.
 */
export class Sessions1798560000000 implements MigrationInterface {
  async up(db: QueryRunner): Promise<void> {
    await db.query(`
      create table sessions (
        id uuid not null,
        "userId" uuid not null,
        "refreshTokenHash" varchar not null,
        "createdAt" timestamptz not null,
        "expiresAt" timestamptz not null,
        constraint "PK_sessions" primary key (id),
        constraint "UQ_sessions_refresh_token" unique ("refreshTokenHash"),
        constraint "FK_sessions_user" foreign key ("userId") references users (id) on delete cascade
      )
    `);
    await db.query('create index "IDX_sessions_user" on sessions ("userId")');
    // when these logins began was not saved. The token has its own end inside,
    // so a longer time here does not make it live longer
    await db.query(`
      insert into sessions (id, "userId", "refreshTokenHash", "createdAt", "expiresAt")
      select gen_random_uuid(), id, "refreshTokenHash", now(), now() + interval '7 days'
      from users where "refreshTokenHash" is not null
    `);
    await db.query('alter table users drop column "refreshTokenHash"');
  }

  async down(db: QueryRunner): Promise<void> {
    await db.query('alter table users add column "refreshTokenHash" varchar');
    // only one place for each user: the session used last gets it
    await db.query(`
      update users u set "refreshTokenHash" = s."refreshTokenHash"
      from (select distinct on ("userId") "userId", "refreshTokenHash"
            from sessions order by "userId", "expiresAt" desc) s
      where s."userId" = u.id
    `);
    await db.query('drop table sessions');
  }
}
