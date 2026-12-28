import { short } from '@/lib/numbers';
import type { Trade } from '@/lib/orderbook/types';

// the latest trades, null = still loading
export function TradesTable({ trades }: { trades: Trade[] | null }) {
  return (
    <div className="card">
      <h3>Останні угоди</h3>
      {trades === null ? (
        <p className="muted">Завантаження угод…</p>
      ) : trades.length === 0 ? (
        <p className="muted">Угод ще не було</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Час</th>
              <th className="num">Ціна</th>
              <th className="num">Кількість</th>
            </tr>
          </thead>
          <tbody>
            {trades.map((t) => (
              <tr key={t.id}>
                <td>{new Date(t.executedAt).toLocaleTimeString('uk-UA')}</td>
                <td className="num">{t.price}</td>
                <td className="num">{short(t.quantity)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
