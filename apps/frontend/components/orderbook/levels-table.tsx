import { short } from '@/lib/numbers';
import type { Level } from '@/lib/orderbook/types';

interface LevelsTableProps {
  title: string;
  rows: Level[];
  side: 'buy' | 'sell';
}

// one side of the book: price levels with their total quantity
export function LevelsTable({ title, rows, side }: LevelsTableProps) {
  return (
    <div className="card">
      <h3 className={side}>{title}</h3>
      {rows.length === 0 ? (
        <p className="muted">Порожньо</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th className="num">Ціна</th>
              <th className="num">Кількість</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((l) => (
              <tr key={l.price}>
                <td className={`num ${side}`}>{l.price}</td>
                <td className="num">{short(l.quantity)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
