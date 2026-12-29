'use client';

import Link from 'next/link';
import { OrdersTable } from '@/components/my-orders/orders-table';
import { useMyOrders } from '@/hooks/my-orders/use-my-orders';
import { isActive } from '@/lib/my-orders/is-active';

export default function MyOrdersPage() {
  const { orders, loadError, cancelError, loggedOut, cancelling, cancel } = useMyOrders();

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
