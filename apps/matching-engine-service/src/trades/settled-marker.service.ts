import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';

const EVERY_MS = 1000;
const BATCH_SIZE = 1000;

/**
 * Marks trades which settlement has finished. The check of funds looks only at
 * trades without the mark, so it does not read the whole history of a user. A
 * late mark does no harm: the check also looks into settled_trades.
 */
@Injectable()
export class SettledMarkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SettledMarkerService.name);
  private timer?: NodeJS.Timeout;
  private running: Promise<unknown> | null = null;
  private stopping = false;

  constructor(private readonly dataSource: DataSource) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      if (this.running) return; // the previous round is still working
      this.running = this.markAll()
        .catch((err: Error) => this.logger.warn(`Cannot mark settled trades: ${err.message}`))
        .finally(() => (this.running = null));
    }, EVERY_MS);
  }

  async onModuleDestroy() {
    this.stopping = true;
    clearInterval(this.timer);
    await this.running;
  }

  async markAll(): Promise<void> {
    while (!this.stopping && (await this.markBatch()) === BATCH_SIZE);
  }

  // both engines do it: "skip locked" gives them different rows
  private async markBatch(): Promise<number> {
    const [, count] = await this.dataSource.query(
      `update trades set settled = true where id in (
         select t.id from trades t join settled_trades s on s."tradeId" = t.id
         where not t.settled limit $1 for update of t skip locked)`,
      [BATCH_SIZE],
    );
    return count as number;
  }
}
