import { NextRequest, NextResponse } from 'next/server';
import { engineFetch } from '@/lib/server/engine-fetch';
import { withSession } from '@/lib/server/with-session';

export async function GET(req: NextRequest) {
  return withSession(req, 'Увійдіть, щоб побачити заявки', async (authorization) => {
    const orders = await engineFetch('/orders', { headers: { Authorization: authorization } });
    return NextResponse.json(orders);
  });
}

// proxy to the engine: takes the token from the cookie and adds it to the request
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  return withSession(req, 'Увійдіть, щоб подати заявку', async (authorization) => {
    const trades = await engineFetch('/orders', {
      method: 'POST',
      headers: { Authorization: authorization },
      body: JSON.stringify(body),
    });
    return NextResponse.json(trades, { status: 201 });
  });
}
