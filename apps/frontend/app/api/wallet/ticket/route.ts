import { NextRequest, NextResponse } from 'next/server';
import { engineFetch } from '@/lib/api';
import { withSession } from '@/lib/session';

// a one-time ticket for the websocket, the login token stays in the cookie
export async function POST(req: NextRequest) {
  return withSession(req, 'Увійдіть знову', async (authorization) => {
    const ticket = await engineFetch('/wallet/ticket', {
      method: 'POST',
      headers: { Authorization: authorization },
    });
    return NextResponse.json(ticket);
  });
}
