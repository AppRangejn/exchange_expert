import { ask } from '@/lib/ask';

const realFetch = global.fetch;
const answer = (status: number, body: string) => {
  global.fetch = jest.fn(
    async () => ({ ok: status < 300, status, json: async () => JSON.parse(body) }) as Response,
  ) as typeof fetch;
};

describe('a request to our own /api', () => {
  afterEach(() => (global.fetch = realFetch));

  it('gives the status and the data, also of an error', async () => {
    answer(200, '[1]');
    expect(await ask('/api/orders')).toEqual({ ok: true, status: 200, data: [1] });
    answer(401, '{"error":"Увійдіть"}');
    expect(await ask('/api/orders')).toEqual({ ok: false, status: 401, data: { error: 'Увійдіть' } });
  });

  it('explains it to the user when the website is down', async () => {
    answer(503, 'Сайт зараз недоступний, спробуйте ще'); // plain text from nginx
    await expect(ask('/api/orders')).rejects.toThrow('Сайт зараз недоступний, спробуйте ще');

    global.fetch = jest.fn(async () => Promise.reject(new TypeError('Failed to fetch')));
    await expect(ask('/api/orders')).rejects.toThrow('Сайт зараз недоступний, спробуйте ще');
  });
});
