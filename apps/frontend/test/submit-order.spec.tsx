import { act, renderHook } from '@testing-library/react';
import { useSubmitOrder } from '@/hooks/orders/use-submit-order';

const FORM = { instrument: 'AAPL', side: 'buy' as const, price: '10', quantity: '1' };
const realFetch = global.fetch;

describe('sending an order again', () => {
  afterEach(() => (global.fetch = realFetch));

  // sends the forms one after another, "answers" are statuses, 0 = no connection
  async function send(answers: number[], forms = answers.map(() => FORM)) {
    const ids: string[] = [];
    global.fetch = jest.fn(async (_url, init?: RequestInit) => {
      const status = answers[ids.length];
      ids.push(JSON.parse(String(init?.body)).clientOrderId);
      if (status === 0) throw new TypeError('Failed to fetch');
      const ok = status === 201;
      return { ok, status, json: async () => (ok ? [] : { error: `error ${status}` }) } as Response;
    }) as typeof fetch;
    const { result } = renderHook(() => useSubmitOrder());
    const texts: (string | undefined)[] = [];
    for (const form of forms) {
      await act(() => result.current.submit(form));
      texts.push(result.current.result?.text);
    }
    return { ids, texts };
  }

  it('keeps the id until there is a good answer', async () => {
    const { ids, texts } = await send([0, 504, 503, 201]);

    expect(ids[0]).toMatch(/^[0-9a-f]{32}$/);
    expect(new Set(ids).size).toBe(1);
    expect(texts[0]).toContain('друга не');
    expect(texts[1]).toBe(texts[0]);
    expect(texts[2]).toBe('error 503');
    expect(texts[3]).toBe('Заявку прийнято. Угод: 0');
  });

  it('takes a new id for a changed order and after an accepted one', async () => {
    const changed = { ...FORM, quantity: '2' };
    const { ids } = await send([504, 201, 201], [FORM, changed, changed]);

    expect(new Set(ids).size).toBe(3);
  });
});
