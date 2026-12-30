import { InstrumentQueue } from '../src/orders/instrument-queue';

const BUSY = { status: 503, message: 'Біржа перевантажена, спробуйте ще' };
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// a task which runs until it is told to finish, like a query to a frozen database
function stuck() {
  let finish = () => undefined as void;
  const done = new Promise<void>((resolve) => (finish = resolve));
  return { task: () => done, finish };
}

describe('limits of the order queue', () => {
  it('refuses at once when too many are waiting, other instruments work', async () => {
    const queue = new InstrumentQueue(3);
    const first = stuck();
    const ran: number[] = [];
    const accepted = [
      queue.enqueue(() => 'ABC', first.task),
      ...[2, 3].map((n) => queue.enqueue(() => 'ABC', async () => void ran.push(n))),
    ];
    await expect(queue.enqueue(() => 'ABC', async () => void ran.push(4))).rejects.toMatchObject(BUSY);
    await expect(queue.runExclusive('ABC', async () => void ran.push(5))).rejects.toMatchObject(BUSY);
    await expect(queue.enqueue(() => 'XYZ', async () => 'ok')).resolves.toBe('ok');

    first.finish();
    await Promise.all(accepted);
    expect(ran).toEqual([2, 3]);
    // there is room again
    await expect(queue.enqueue(() => 'ABC', async () => 'ok')).resolves.toBe('ok');
  });

  it('refuses a request which waited too long and never runs it later', async () => {
    const queue = new InstrumentQueue(10, 50);
    const first = stuck();
    const late = jest.fn(async () => undefined);
    const running = queue.enqueue(() => 'ABC', first.task);

    // the answer comes while the first one is still stuck
    await expect(queue.enqueue(() => 'ABC', late)).rejects.toMatchObject(BUSY);
    await expect(queue.runExclusive('ABC', late)).rejects.toMatchObject(BUSY);

    // a task which has started has no limit: it may be saving an order
    first.finish();
    await expect(running).resolves.toBeUndefined();
    await sleep(10);
    expect(late).not.toHaveBeenCalled();
    await expect(queue.enqueue(() => 'ABC', async () => 'ok')).resolves.toBe('ok');
  });

  it('a stuck cancel does not hold the others longer than the limit', async () => {
    const queue = new InstrumentQueue(10, 50, 3);
    const read = stuck(); // a cancel reads the database to learn its instrument
    const late = jest.fn(async () => undefined);
    const lateRead = jest.fn(() => 'ABC');
    const waiting = [
      queue.enqueue(() => read.task().then(() => 'ABC'), late),
      queue.enqueue(lateRead, late),
      queue.enqueue(() => 'XYZ', late),
    ];
    // no more places
    await expect(queue.enqueue(() => 'XYZ', late)).rejects.toMatchObject(BUSY);
    for (const request of waiting) await expect(request).rejects.toMatchObject(BUSY);

    read.finish();
    await sleep(10);
    expect(late).not.toHaveBeenCalled();
    expect(lateRead).not.toHaveBeenCalled();
    await expect(queue.enqueue(() => 'XYZ', async () => 'ok')).resolves.toBe('ok');
  });
});
