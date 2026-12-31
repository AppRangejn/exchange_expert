import { BookAnnouncer } from '../src/live-book/book-announcer';

describe('announcing a book', () => {
  let sent: string[];
  let announcer: BookAnnouncer;

  beforeEach(() => {
    jest.useFakeTimers();
    sent = [];
    announcer = new BookAnnouncer((instrument) => sent.push(instrument), 50);
  });
  afterEach(() => jest.useRealTimers());

  it('sends the first change at once and the next ones together', () => {
    for (let i = 0; i < 100; i += 1) announcer.changed('AAPL');
    expect(sent).toEqual(['AAPL']);

    jest.advanceTimersByTime(50);
    expect(sent).toEqual(['AAPL', 'AAPL']);
    jest.advanceTimersByTime(1000);
    expect(sent).toHaveLength(2); // nothing new, nothing is sent
  });

  it('does not let one instrument hold back another', () => {
    announcer.changed('AAPL');
    announcer.changed('BTC');
    expect(sent).toEqual(['AAPL', 'BTC']);
  });

  it('sends a waiting change at once when asked, and only then', () => {
    announcer.changed('AAPL');
    announcer.flush('AAPL');
    expect(sent).toHaveLength(1);

    announcer.changed('AAPL');
    announcer.flush('AAPL');
    expect(sent).toHaveLength(2);
    jest.advanceTimersByTime(1000);
    expect(sent).toHaveLength(2);
  });

  it('sends what is left on shutdown and leaves no timer', () => {
    announcer.changed('AAPL');
    announcer.changed('AAPL');
    announcer.stop();

    expect(sent).toHaveLength(2);
    expect(jest.getTimerCount()).toBe(0);
  });
});
