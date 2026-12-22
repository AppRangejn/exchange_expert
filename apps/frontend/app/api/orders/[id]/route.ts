import { NextRequest, NextResponse } from 'next/server';
import { EngineError, engineFetch } from '@/lib/api';
import { SESSION_COOKIE } from '@/lib/session';

// the id becomes part of the engine URL, so only a real UUID is let through
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// cancel an order; the engine checks that it belongs to the token owner
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) {
    return NextResponse.json({ error: 'Увійдіть знову' }, { status: 401 });
  }
  if (!UUID.test(params.id)) {
    return NextResponse.json({ error: 'Невірний номер заявки' }, { status: 400 });
  }
  try {
    await engineFetch(`/orders/${params.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    const status = err instanceof EngineError ? err.status : 500;
    return NextResponse.json({ error: (err as Error).message }, { status });
  }
}
