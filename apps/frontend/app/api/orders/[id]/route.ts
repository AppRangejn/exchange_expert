import { NextRequest, NextResponse } from 'next/server';
import { engineFetch } from '@/lib/server/engine-fetch';
import { withSession } from '@/lib/server/with-session';

// the id becomes part of the engine URL, so only a real UUID is let through
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// cancel an order; the engine checks that it belongs to the token owner
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) {
    return NextResponse.json({ error: 'Невірний номер заявки' }, { status: 400 });
  }
  return withSession(req, 'Увійдіть знову', async (authorization) => {
    await engineFetch(`/orders/${id}`, {
      method: 'DELETE',
      headers: { Authorization: authorization },
    });
    return NextResponse.json({ ok: true });
  });
}
