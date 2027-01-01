/** @jest-environment node */
import { EngineError } from '@/lib/server/engine-fetch';
import { errorResponse } from '@/lib/server/error-response';

describe('the answer to the browser after an error', () => {
  let log: jest.SpyInstance;
  beforeEach(() => (log = jest.spyOn(console, 'error').mockImplementation(() => undefined)));
  afterEach(() => log.mockRestore());

  it('keeps the status, the text and the waiting time of the engine', async () => {
    const res = errorResponse(new EngineError(429, 'Забагато спроб', '60'));

    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
    expect(await res.json()).toEqual({ error: 'Забагато спроб' });
    expect(log).not.toHaveBeenCalled();
  });

  it.each([new TypeError('secret detail'), 'secret detail'])(
    'hides a bug of the site and writes it to the log: %s',
    async (bug) => {
      const res = errorResponse(bug);

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: 'Внутрішня помилка сайту' });
      expect(log).toHaveBeenCalledTimes(1);
      expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
        level: 'error',
        service: 'frontend',
        message: 'secret detail',
        stack: expect.stringContaining('error-response'),
      });
    },
  );
});
