import { isActive } from '@/lib/my-orders/is-active';
import type { Order } from '@/lib/my-orders/types';
import { short } from '@/lib/numbers';

const STATUS_NAMES: Record<Order['status'], string> = {
  open: 'чекає',
  partially_filled: 'виконана частково',
  filled: 'виконана',
  cancelled: 'скасована',
};

interface OrdersTableProps {
  title: string;
  rows: Order[];
  // orders whose cancel is on its way, their buttons are off
  cancelling: ReadonlySet<string>;
  onCancel: (id: string) => void;
}

export function OrdersTable({ title, rows, cancelling, onCancel }: OrdersTableProps) {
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
                  {short((Number(o.quantity) - Number(o.remainingQuantity)).toFixed(8))} з{' '}
                  {short(o.quantity)}
                </td>
                <td>{STATUS_NAMES[o.status]}</td>
                <td>
                  {isActive(o) && (
                    <button disabled={cancelling.has(o.id)} onClick={() => onCancel(o.id)}>
                      Скасувати
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
