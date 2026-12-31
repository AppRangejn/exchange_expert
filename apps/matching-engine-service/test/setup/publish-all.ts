import { DataSource, IsNull } from 'typeorm';
import { TradeRecord } from '../../src/database/entities/trade.entity';
import type { TradePublisherService } from '../../src/trades/trade-publisher.service';

const ATTEMPTS = 60;
const PAUSE_MS = 50;

// Only one publisher works at a time in the whole database: another test file or a
// running engine can be the one, and then publishBacklog() does nothing. A real
// engine tries again on its next tick, a test does it here
export async function publishAll(publisher: TradePublisherService, db: DataSource): Promise<void> {
  const trades = db.getRepository(TradeRecord);
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    if ((await trades.countBy({ publishedAt: IsNull() })) === 0) return;
    await publisher.publishBacklog();
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  }
  throw new Error('the trades were not published, is another publisher busy all the time?');
}
