'use client';

import Link from 'next/link';
import { useCallback, useRef, useState } from 'react';
import { OrdersTable } from '@/components/my-orders/orders-table';
import { usePolling } from '@/hooks/use-polling';
import { isActive } from '@/lib/my-orders/is-active';
import type { Order } from '@/lib/my-orders/types';

export default function MyOrdersPage() {
  const [orders, setOrders] = useState<Order[] | null>(null); // null = still loading
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [loggedOut, setLoggedOut] = useState(false);
  // orders whose cancel is on its way, their buttons are off
  const [cancelling, setCancelling] = useState<ReadonlySet<string>>(new Set());

  // answers may come back in another order than they were asked: a slow one,
  // taken before a cancel, would bring the cancelled order back
  const asked = useRef(0);
  const shown = useRef(0);

  const load = useCallback(async () => {
    const number = ++asked.current;
    // true for an answer older than the one on the screen
    const late = () => number < shown.current;
    try {
      const res = await fetch('/api/orders');
      const data = await res.json();
      if (late()) return;
      shown.current = number;
      setLoggedOut(res.status === 401);
      if (!res.ok) throw new Error(data.error);
      setOrders(data);
      setLoadError(null);
    } catch (err) {
      if (late()) return;
      shown.current = number;
      setLoadError((err as Error).message);
    }
  }, []);

  // somebody else may fill an order at any moment
  usePolling(load);

  async function cancel(id: string) {
    setCancelError(null);
    setCancelling((ids) => new Set(ids).add(id));
    try {
      const res = await fetch(`/api/orders/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error((await res.json()).error);
    } catch (err) {
      setCancelError((err as Error).message);
    }
    await load();
    // only now: before the new list the button would be active again
    setCancelling((ids) => new Set([...ids].filter((other) => other !== id)));
  }

  return (
    <main>
      <h1>Мої заявки</h1>
      {loggedOut ? (
        <p>
          <Link href="/login">Увійдіть</Link>, щоб побачити свої заявки
        </p>
      ) : (
        <>
          {loadError && <p className="message error">Не вдалося оновити: {loadError}</p>}
          {cancelError && <p className="message error">Не вдалося скасувати: {cancelError}</p>}
          {orders === null ? (
            !loadError && <p>Завантаження…</p>
          ) : (
            <>
              <OrdersTable
                title="Активні"
                rows={orders.filter(isActive)}
                cancelling={cancelling}
                onCancel={cancel}
              />
              <OrdersTable
                title="Історія"
                rows={orders.filter((o) => !isActive(o))}
                cancelling={cancelling}
                onCancel={cancel}
              />
            </>
          )}
        </>
      )}
    </main>
  );
}
