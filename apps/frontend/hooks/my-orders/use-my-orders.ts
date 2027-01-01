import { useCallback, useRef, useState } from 'react';
import { usePolling } from '@/hooks/use-polling';
import { ask } from '@/lib/ask';
import type { Order } from '@/lib/my-orders/types';

// the orders of the logged in user, asked again every few seconds, and the
// way to cancel one
export function useMyOrders() {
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
      const { ok, status, data } = await ask<Order[]>('/api/orders');
      if (late()) return;
      shown.current = number;
      setLoggedOut(status === 401);
      if (!ok) throw new Error(data.error);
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
      const { ok, data } = await ask(`/api/orders/${id}`, { method: 'DELETE' });
      if (!ok) throw new Error(data.error);
    } catch (err) {
      setCancelError((err as Error).message);
    }
    await load();
    // only now: before the new list the button would be active again
    setCancelling((ids) => new Set([...ids].filter((other) => other !== id)));
  }

  return { orders, loadError, cancelError, loggedOut, cancelling, cancel };
}
