import { NextRequest, NextResponse } from 'next/server';
import { EngineError, engineFetch } from '@/lib/api';
import { SESSION_COOKIE } from '@/lib/session';

export async function GET(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) {
    return NextResponse.json({ error: 'Увійдіть, щоб побачити заявки' }, { status: 401 });
  }
  try {
    const orders = await engineFetch('/orders', {
      headers: { Authorization: `Bearer ${token}` },
    });
    return NextResponse.json(orders);
  } catch (err) {
    const status = err instanceof EngineError ? err.status : 500;
    return NextResponse.json({ error: (err as Error).message }, { status });
  }
}

// proxy to the engine: takes the token from the cookie and adds it to the request
export async function POST(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) {
    return NextResponse.json({ error: 'Увійдіть, щоб подати заявку' }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  try {
    const trades = await engineFetch('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    return NextResponse.json(trades, { status: 201 });
  } catch (err) {
    const status = err instanceof EngineError ? err.status : 500;
    return NextResponse.json({ error: (err as Error).message }, { status });
  }
}
