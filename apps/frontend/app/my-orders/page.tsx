'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

interface Order {
  id: string;
  instrument: string;
  side: 'buy' | 'sell';
  price: string;
  quantity: string;
  remainingQuantity: string;
  status: 'open' | 'partially_filled' | 'filled' | 'cancelled';
}

const STATUS_NAMES: Record<Order['status'], string> = {
  open: 'чекає',
  partially_filled: 'виконана частково',
  filled: 'виконана',
  cancelled: 'скасована',
};
const REFRESH_MS = 3000;

const isActive = (o: Order) => o.status === 'open' || o.status === 'partially_filled';

export default function MyOrdersPage() {
  const [orders, setOrders] = useState<Order[] | null>(null); // null = still loading
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [loggedOut, setLoggedOut] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/orders');
      setLoggedOut(res.status === 401);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setOrders(data);
      setLoadError(null);
    } catch (err) {
      setLoadError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
    // somebody else may fill an order at any moment
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  async function cancel(id: string) {
    setCancelError(null);
    try {
      const res = await fetch(`/api/orders/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error((await res.json()).error);
    } catch (err) {
      setCancelError((err as Error).message);
    }
    await load();
  }

  function table(title: string, rows: Order[]) {
    return (
      <section className="card">
        <h3>{title}</h3>
        {rows.length === 0 ? (
          <p className="muted">Порожньо</p>
        ) : (
          <table className="orders">
            <thead>
              <tr>
                <th>Інструмент</th>
                <th>Напрям</th>
                <th className="num">Ціна</th>
                <th className="num">Виконано</th>
                <th>Статус</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.id}>
                  <td>{o.instrument}</td>
                  <td className={o.side}>{o.side === 'buy' ? 'Купівля' : 'Продаж'}</td>
                  <td className="num" data-label="Ціна">
                    {o.price}
                  </td>
                  <td className="num" data-label="Виконано">
                    {Number((Number(o.quantity) - Number(o.remainingQuantity)).toFixed(8))} з{' '}
                    {Number(o.quantity)}
                  </td>
                  <td>{STATUS_NAMES[o.status]}</td>
                  <td>
                    {isActive(o) && <button onClick={() => cancel(o.id)}>Скасувати</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    );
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
              {table('Активні', orders.filter(isActive))}
              {table(
                'Історія',
                orders.filter((o) => !isActive(o)),
              )}
            </>
          )}
        </>
      )}
    </main>
  );
}
