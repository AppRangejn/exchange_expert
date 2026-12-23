import { EventEmitter } from 'events';
import { Request, Response } from 'express';
import { JsonLogger } from '../src/logging/json-logger';
import { currentTraceId, runWithTrace, traceRequests } from '../src/logging/trace';

// sends a fake request through the middleware and returns the id it got
function idFor(header?: string): string {
  const res = Object.assign(new EventEmitter(), { setHeader: jest.fn() });
  let seen = '';
  traceRequests(
    { header: () => header } as unknown as Request,
    res as unknown as Response,
    () => {
      seen = currentTraceId() as string;
    },
  );
  return seen;
}

describe('trace id', () => {
  it('keeps a good id from the caller and replaces a bad one', () => {
    expect(idFor('abc-12345')).toBe('abc-12345');
    expect(idFor('bad id\n{"level":"error"}')).toMatch(/^[0-9a-f-]{36}$/);
    expect(idFor()).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('survives waiting and does not mix parallel requests', async () => {
    const read = async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return currentTraceId();
    };

    const ids = await Promise.all([runWithTrace('first', read), runWithTrace('second', read)]);

    expect(ids).toEqual(['first', 'second']);
  });

  it('is written into every log line', () => {
    const lines: string[] = [];
    const logger = new JsonLogger('engine', (line) => lines.push(line));

    runWithTrace('abc-12345', () => logger.log({ message: 'order accepted' }, 'Orders'));

    expect(JSON.parse(lines[0])).toMatchObject({
      service: 'engine',
      context: 'Orders',
      message: 'order accepted',
      traceId: 'abc-12345',
    });
  });
});
