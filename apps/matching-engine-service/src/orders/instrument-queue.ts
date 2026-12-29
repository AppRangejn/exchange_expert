// Tasks of one instrument run one by one, in the order the requests came.
// Different instruments do not wait for each other
export class InstrumentQueue {
  // one queue per instrument, tasks run one by one
  private readonly queues = new Map<string, Promise<unknown>>();

  // requests take their place in an instrument queue one after another
  private intake: Promise<unknown> = Promise.resolve();

  runExclusive<T>(instrument: string, task: () => Promise<T>): Promise<T> {
    // last task in line (or nothing if queue is empty)
    const last = this.queues.get(instrument) ?? Promise.resolve();

    // our task starts after the last one
    const result = last.then(task);

    // next task waits for us, even if we fail
    this.queues.set(instrument, result.catch(() => undefined));

    return result;
  }

  // Puts the task into its instrument queue in the order the requests came.
  // A cancel has to read the db to learn the instrument: later requests wait
  // for that read (not for the work itself), so they cannot overtake it
  enqueue<T>(
    findInstrument: () => Promise<string> | string,
    task: (instrument: string) => Promise<T>,
  ): Promise<T> {
    const placed = this.intake.then(async () => {
      const instrument = await findInstrument();
      // wrapped, so the intake does not wait until the task is done
      return { done: this.runExclusive(instrument, () => task(instrument)) };
    });
    // a failed lookup must not stop the others
    this.intake = placed.catch(() => undefined);
    return placed.then(({ done }) => done);
  }
}
