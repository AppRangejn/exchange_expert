import { NextRequest, NextResponse } from 'next/server';
import { engineFetch } from '@/lib/server/engine-fetch';
import { withSession } from '@/lib/server/with-session';

export async function GET(req: NextRequest) {
  return withSession(req, 'Увійдіть, щоб побачити гаманець', async (authorization) => {
    const balances = await engineFetch('/wallet', { headers: { Authorization: authorization } });
    return NextResponse.json(balances);
  });
}
