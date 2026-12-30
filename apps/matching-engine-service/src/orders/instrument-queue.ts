import { BusyException } from './busy.exception';

// less than the 5 s which one engine waits for another: the user must get "not
// saved, try again" and not "no answer"
const MAX_WAIT_MS = 4_000;
const MAX_WAITING = 200; // for one instrument
const MAX_PLACING = 1_000; // for all instruments, see "intake"

// The time limit of one request. It counts only the waiting: a task which has
// started is never given up, it may be saving an order
class Turn {
  private expired = false;
  private readonly timer: NodeJS.Timeout;
  // fails when the time is over, also while the task in front is stuck
  readonly tooLate: Promise<never>;

  constructor(maxWaitMs: number) {
    let refuse: (err: Error) => void;
    this.tooLate = new Promise((_, reject) => (refuse = reject));
    this.tooLate.catch(() => undefined); // nobody may be listening any more
    this.timer = setTimeout(() => {
      this.expired = true;
      refuse(new BusyException());
    }, maxWaitMs);
  }

  // the user was told "not saved", so the task must not run later
  check(): void {
    if (this.expired) throw new BusyException();
  }

  start(): void {
    this.check();
    this.stop();
  }

  stop(): void {
    clearTimeout(this.timer);
  }
}

// Tasks of one instrument run one by one, in the order the requests came.
// Different instruments do not wait for each other. A request is refused if too
// many are waiting already, or if its turn does not come in time
export class InstrumentQueue {
  // one queue per instrument, tasks run one by one
  private readonly queues = new Map<string, Promise<unknown>>();
  // how many tasks are in each queue, with the running and the expired ones:
  // an expired one also takes memory until its turn
  private readonly lengths = new Map<string, number>();

  // requests take their place in an instrument queue one after another
  private intake: Promise<unknown> = Promise.resolve();
  private placing = 0;

  constructor(
    private readonly maxWaiting = MAX_WAITING,
    private readonly maxWaitMs = MAX_WAIT_MS,
    private readonly maxPlacing = MAX_PLACING,
  ) {}

  runExclusive<T>(
    instrument: string,
    task: () => Promise<T>,
    turn = new Turn(this.maxWaitMs),
  ): Promise<T> {
    const length = this.lengths.get(instrument) ?? 0;
    if (length >= this.maxWaiting) {
      turn.stop();
      return Promise.reject(new BusyException());
    }
    this.lengths.set(instrument, length + 1);

    // last task in line (or nothing if queue is empty)
    const last = this.queues.get(instrument) ?? Promise.resolve();

    // our task starts after the last one
    const result = last
      .then(() => {
        turn.start();
        return task();
      })
      .finally(() => this.leave(instrument));

    // next task waits for us, even if we fail
    this.queues.set(instrument, result.catch(() => undefined));

    return Promise.race([result, turn.tooLate]);
  }

  // Puts the task into its instrument queue in the order the requests came.
  // A cancel has to read the db to learn the instrument: later requests wait
  // for that read (not for the work itself), so they cannot overtake it
  enqueue<T>(
    findInstrument: () => Promise<string> | string,
    task: (instrument: string) => Promise<T>,
  ): Promise<T> {
    if (this.placing >= this.maxPlacing) return Promise.reject(new BusyException());
    this.placing += 1;
    const turn = new Turn(this.maxWaitMs); // both kinds of waiting together

    const placed = this.intake
      .then(async () => {
        turn.check(); // too late: do not even read the db
        const instrument = await findInstrument();
        // wrapped, so the intake does not wait until the task is done
        return { done: this.runExclusive(instrument, () => task(instrument), turn) };
      })
      .finally(() => (this.placing -= 1));
    // a failed lookup must not stop the others
    this.intake = placed.catch(() => turn.stop());
    return Promise.race([placed.then(({ done }) => done), turn.tooLate]);
  }

  private leave(instrument: string): void {
    const length = (this.lengths.get(instrument) ?? 1) - 1;
    if (length > 0) {
      this.lengths.set(instrument, length);
    } else {
      this.lengths.delete(instrument);
      this.queues.delete(instrument);
    }
  }
}
