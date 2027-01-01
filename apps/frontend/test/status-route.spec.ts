/** @jest-environment node */
import { GET } from '@/app/api/status/route';

it('many visitors at once cost one look at the services', async () => {
  const realFetch = global.fetch;
  const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
  const asked = jest.fn(async () => new Response('{"queue":null}'));
  global.fetch = asked as typeof fetch;

  const answers = await Promise.all(Array.from({ length: 50 }, () => GET()));
  expect(asked).toHaveBeenCalledTimes(3); // two engines and settlement
  expect((await answers[49].json()).settlement).toEqual({ queue: null });

  now.mockReturnValue(1_001_000);
  await GET();
  expect(asked).toHaveBeenCalledTimes(6);

  now.mockRestore();
  global.fetch = realFetch;
});
