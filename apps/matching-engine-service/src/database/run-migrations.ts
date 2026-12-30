import { Logger } from '@nestjs/common';
import { DataSource, DataSourceOptions } from 'typeorm';
import { DATABASE_LIMITS } from './database-limits';

// any number, but the same in the engine and in settlement: they share one
// database. The publisher of trades uses 7001
const MIGRATION_LOCK_ID = 7002;

/**
 * Connects to the database and brings its tables up to date before the service
 * starts. Several instances can start at once: one runs the migrations, the
 * others wait for it and find nothing left to do.
 */
export async function connectAndMigrate(options?: DataSourceOptions): Promise<DataSource> {
  if (!options) throw new Error('No database settings');
  await migrate(withoutLimits(options));
  return new DataSource(options).initialize();
}

// A change of a big table can take long, and so can waiting for the other
// instance. Everything else in "extra" stays: the tests set their own schema there
function withoutLimits(options: DataSourceOptions): DataSourceOptions {
  const extra = Object.entries(options.extra ?? {}).filter(([name]) => !(name in DATABASE_LIMITS));
  return { ...options, extra: Object.fromEntries(extra) };
}

async function migrate(options: DataSourceOptions): Promise<void> {
  const dataSource = await new DataSource(options).initialize();
  try {
    // the lock belongs to one connection, so it is kept until the end
    const holder = dataSource.createQueryRunner();
    await holder.query('select pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    // every migration in its own transaction: a failed one leaves nothing behind
    const done = await dataSource.runMigrations({ transaction: 'each' });
    await holder.query('select pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]);
    await holder.release();
    for (const { name } of done) new Logger('Migrations').log(`Done: ${name}`);
  } finally {
    // closing the connections also gives the lock back
    await dataSource.destroy();
  }
}
