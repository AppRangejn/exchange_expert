const PAUSE_MS = 50;

interface Pause {
  timer: NodeJS.Timeout;
  changed: boolean; // the book changed since it was sent
}

/**
 * Sends the book of an instrument at most once in 50 ms. Every watcher gets every
 * update, so with hundreds of orders a second the updates took more time than the
 * orders. The first change goes out at once, the ones after it together, when
 * the pause is over.
 */
export class BookAnnouncer {
  private readonly pauses = new Map<string, Pause>();

  // "send" publishes the book as it is at that moment
  constructor(
    private readonly send: (instrument: string) => void,
    private readonly pauseMs = PAUSE_MS,
  ) {}

  changed(instrument: string): void {
    const pause = this.pauses.get(instrument);
    if (pause) pause.changed = true;
    else this.sendNow(instrument);
  }

  // Before somebody gets the full book. Its number must not be ahead of the last
  // one which was sent: the next change would not fit it, and the page would ask
  // for the full book again and again
  flush(instrument: string): void {
    if (this.pauses.get(instrument)?.changed) this.sendNow(instrument);
  }

  // on shutdown: nothing may stay unsent, and no timer may stay behind
  stop(): void {
    for (const instrument of [...this.pauses.keys()]) {
      this.flush(instrument);
      clearTimeout(this.pauses.get(instrument)?.timer);
    }
    this.pauses.clear();
  }

  private sendNow(instrument: string): void {
    clearTimeout(this.pauses.get(instrument)?.timer);
    const timer = setTimeout(() => {
      const changed = this.pauses.get(instrument)?.changed;
      this.pauses.delete(instrument);
      if (changed) this.sendNow(instrument);
    }, this.pauseMs);
    this.pauses.set(instrument, { timer, changed: false });
    this.send(instrument);
  }
}
