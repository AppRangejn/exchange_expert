import { MoreThan, Repository } from 'typeorm';
import { TradeRecord } from '../database/entities/trade.entity';
import { PublicTrade } from '../order-book/order-book.types';

// the website shows this many
const RECENT_TRADES = 20;

/**
 * The list of last trades which people watch, and the trades which never
 * reached them. An owner can die after saving a trade and before announcing it,
 * and an announcement can get lost in Redis. The database has every trade, and
 * their numbers have no gaps, so what is missing is easy to find.
 */
export class TradeTape {
  // for each instrument: all trades up to this number were sent to the watchers
  private readonly sentUpTo = new Map<string, number>();
  private readonly loading = new Set<string>();

  constructor(private readonly trades: Repository<TradeRecord>) {}

  // the history for somebody who has just come
  async recent(instrument: string): Promise<PublicTrade[]> {
    const recent = await this.load(instrument, 0);
    // the first watcher: from here on nothing may be missed
    if (!this.sentUpTo.has(instrument)) this.sentUpTo.set(instrument, recent[0]?.seq ?? 0);
    return recent;
  }

  // Somebody did not get the history, the database did not answer. missed() will
  // find the last trades again, for everybody: the page ignores repeats
  sendAgain(instrument: string): void {
    this.sentUpTo.set(instrument, 0);
  }

  // a trade was announced and sent. After a gap the number stays where it was,
  // so missed() will find what is in between
  sent(instrument: string, seq: number): void {
    if (seq === (this.sentUpTo.get(instrument) ?? NaN) + 1) this.sentUpTo.set(instrument, seq);
  }

  // Trades which were not sent, newest first. Can contain one which was: after a
  // gap, or if its announcement is still on the way. The page ignores repeats
  async missed(instrument: string): Promise<PublicTrade[]> {
    const from = this.sentUpTo.get(instrument);
    // with the database down the last question may still wait for its answer
    if (from === undefined || this.loading.has(instrument)) return [];
    this.loading.add(instrument);
    try {
      const missed = await this.load(instrument, from);
      const newest = missed[0]?.seq ?? 0;
      const now = this.sentUpTo.get(instrument) ?? 0;
      // more could have been sent while we were reading. Less = sendAgain() was
      // called: this answer starts too late for it, the next one will not
      if (now >= from) this.sentUpTo.set(instrument, Math.max(newest, now));
      return missed;
    } finally {
      this.loading.delete(instrument);
    }
  }

  // nobody watches the others any more, do not keep them in memory
  keepOnly(watched: Set<string>): void {
    for (const instrument of this.sentUpTo.keys()) {
      if (!watched.has(instrument)) this.sentUpTo.delete(instrument);
    }
  }

  // Any instance can read them, no ownership needed.
  // Only these columns: who bought and sold stays private
  private load(instrument: string, after: number): Promise<PublicTrade[]> {
    return this.trades.find({
      select: {
        id: true,
        instrument: true,
        seq: true,
        price: true,
        quantity: true,
        executedAt: true,
      },
      where: { instrument, seq: MoreThan(after) },
      order: { seq: 'DESC' },
      take: RECENT_TRADES,
    });
  }
}
